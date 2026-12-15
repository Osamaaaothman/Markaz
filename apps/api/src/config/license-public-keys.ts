// Activation Service public keys, by key id (docs/adr/0006). Compiled in on purpose: a deployment must not be
// able to swap in its own key through configuration. Empty until Osama generates the signing key pair
// (tasks/00-addon-platform/BLOCKERS.md) — until then no production licence is accepted.
const EMBEDDED_PUBLIC_KEYS: Readonly<Record<string, string>> = {};

export function licensePublicKeys(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  // Development and tests may add one key from the environment, never production.
  const dev = env.NODE_ENV !== "production" ? env.LICENSE_DEV_PUBLIC_KEY : undefined;
  return dev ? { ...EMBEDDED_PUBLIC_KEYS, dev: Buffer.from(dev, "base64").toString("utf8") } : EMBEDDED_PUBLIC_KEYS;
}
