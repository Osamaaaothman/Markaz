import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, type PrismaClient } from "@erp/db";

// The API injects the same client into controllers, core services and audit. During a single
// assistant write they must all see the *same* transaction, including core services that
// normally open their own interactive transaction. Requests outside that async chain keep
// the original client. Never swap or monkey-patch a shared delegate for the duration of a call.
const scopes = new WeakMap<PrismaClient, AsyncLocalStorage<Prisma.TransactionClient>>();
type NestedWork = ((tx: Prisma.TransactionClient) => Promise<unknown>) | readonly Prisma.PrismaPromise<unknown>[];
const delegates = new Set([
  ...Object.values(Prisma.ModelName).map((name) => name[0]!.toLowerCase() + name.slice(1)),
  "$executeRaw", "$executeRawUnsafe", "$queryRaw", "$queryRawUnsafe", "$queryRawTyped",
]);

export function scopedPrisma<T extends PrismaClient>(client: T): T {
  if (scopes.has(client)) return client;
  const scope = new AsyncLocalStorage<Prisma.TransactionClient>();
  const proxy = new Proxy(client, {
    get(target, key, receiver) {
      const tx = scope.getStore();
      if (tx && key === "$transaction") {
        return async (work: NestedWork, options?: { isolationLevel?: string }) => {
          // A nested call cannot change isolation or open an independent connection.
          if (options?.isolationLevel) throw new Error("Nested transaction isolation is unsupported");
          return typeof work === "function" ? work(tx) : Promise.all(work);
        };
      }
      if (tx && typeof key === "string" && delegates.has(key)) {
        const value: unknown = Reflect.get(tx, key, tx);
        // Raw query methods read the transaction through their receiver.
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(tx) : value;
      }
      return Reflect.get(target, key, receiver);
    },
  });
  scopes.set(proxy, scope);
  return proxy;
}

// Deliberately fail closed if a caller forgot to wrap the injected client. Otherwise a
// service holding the original client could commit while the assistant rolls its card back.
export function atomicWrite<T>(db: PrismaClient, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const scope = scopes.get(db);
  if (!scope || scope.getStore()) throw new Error("Expected one scoped API transaction");
  return db.$transaction((tx) => scope.run(tx, work, tx), { timeout: 30_000 });
}
