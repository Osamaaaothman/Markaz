import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { atomicWrite, scopedPrisma } from "./scoped-transaction.js";

(process.env.DATABASE_URL ? describe : describe.skip)("API atomic write boundary", () => {
  const api = scopedPrisma(new PrismaClient());
  const other = new PrismaClient();
  const companyId = newId();

  beforeAll(async () => {
    await api.company.create({ data: { id: companyId, name: "Transaction test", nameAr: "تجربة", defaultCurrency: "SAR" } });
  });

  afterAll(async () => {
    await api.company.delete({ where: { id: companyId } });
    await Promise.all([api.$disconnect(), other.$disconnect()]);
  });

  it("keeps nested service writes, audit reads and raw queries on the same connection and rolls back together", async () => {
    await expect(atomicWrite(api, async (tx) => {
      const [{ pid } = { pid: 0 }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await api.$transaction(async (nested) => {
        await nested.company.update({ where: { id: companyId }, data: { name: "uncommitted" } });
      });
      expect(await api.$queryRaw`SELECT pg_backend_pid() AS pid`).toEqual([{ pid }]);
      expect((await api.company.findUniqueOrThrow({ where: { id: companyId } })).name).toBe("uncommitted");
      expect((await other.company.findUniqueOrThrow({ where: { id: companyId } })).name).toBe("Transaction test");
      throw new Error("simulated receipt failure");
    })).rejects.toThrow("simulated receipt failure");
    expect((await api.company.findUniqueOrThrow({ where: { id: companyId } })).name).toBe("Transaction test");
  });

  it("does not leak a transaction into a concurrent request using the same injected client", async () => {
    let observe!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => { observe = resolve; });
    const wait = new Promise<void>((resolve) => { resume = resolve; });
    const run = atomicWrite(api, async () => {
      await api.company.update({ where: { id: companyId }, data: { name: "committed" } });
      observe();
      await wait;
    });
    await Promise.race([ready, run]);
    try {
      expect((await api.company.findUniqueOrThrow({ where: { id: companyId } })).name).toBe("Transaction test");
    } finally {
      resume();
      await run;
    }
    expect((await other.company.findUniqueOrThrow({ where: { id: companyId } })).name).toBe("committed");
  });

  it("fails closed when the service was not registered for atomic work", () => {
    expect(() => atomicWrite(other, () => Promise.resolve())).toThrow("Expected one scoped API transaction");
  });
});
