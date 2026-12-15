import { HttpClient, type HttpClientOptions } from "./http-client.js";
import { CircuitBreaker, TokenBucket } from "./limiter.js";
import { redact, redactUrl } from "./redact.js";

function client(statuses: number[], extra: Partial<HttpClientOptions> = {}, headers: Record<string, string> = {}) {
  const calls: string[] = [];
  const slept: number[] = [];
  const logged: string[] = [];
  const log = (data: Record<string, unknown>, message: string) => void logged.push(JSON.stringify({ data, message }));
  const http = new HttpClient({
    logger: { info: log, warn: log },
    fetch: (url) => {
      calls.push(url instanceof URL ? url.href : typeof url === "string" ? url : url.url);
      return Promise.resolve(new Response("{}", { status: statuses.shift() ?? 200, headers }));
    },
    sleep: (ms) => Promise.resolve(void slept.push(ms)),
    random: () => 0,
    ...extra,
  });
  return { http, calls, slept, logged };
}

describe("HttpClient", () => {
  it("never retries a POST without an idempotency key", async () => {
    const { http, calls } = client([503, 200]);
    await expect(http.send({ method: "POST", url: "https://v.invalid/a" })).rejects.toMatchObject({ code: "VENDOR_DOWN" });
    expect(calls).toHaveLength(1);
  });

  it("retries a POST that carries an idempotency key", async () => {
    const { http, calls } = client([503, 200]);
    await expect(http.send({ method: "POST", url: "https://v.invalid/a", idempotencyKey: "k" })).resolves.toMatchObject({ status: 200 });
    expect(calls).toHaveLength(2);
  });

  it("waits at least what Retry-After asks", async () => {
    const { http, slept } = client([429, 200], {}, { "retry-after": "2" });
    await http.send({ method: "GET", url: "https://v.invalid/a" });
    expect(slept[0]).toBeGreaterThanOrEqual(2000);
  });

  it("does not retry client errors", async () => {
    const { http, calls } = client([401]);
    await expect(http.send({ method: "GET", url: "https://v.invalid/a" })).rejects.toMatchObject({ code: "AUTH_FAILED" });
    expect(calls).toHaveLength(1);
  });

  it("opens the breaker after five server failures and stops calling", async () => {
    const breaker = new CircuitBreaker(5, 60_000);
    const { http, calls } = client([503, 503, 503, 503, 503, 200], { breaker, maxAttempts: 1 });
    for (let i = 0; i < 5; i += 1) await expect(http.send({ method: "GET", url: "https://v.invalid/a" })).rejects.toBeDefined();
    expect(breaker.state).toBe("OPEN");
    await expect(http.send({ method: "GET", url: "https://v.invalid/a" })).rejects.toMatchObject({ code: "VENDOR_DOWN" });
    expect(calls).toHaveLength(5);
  });

  it("never logs a secret", async () => {
    const { http, logged } = client([500, 200]);
    await http.send({ method: "GET", url: "https://user:pw@v.invalid/a?api_key=sk_live_SUPERSECRET&q=1", headers: { Authorization: "Bearer topsecret" } });
    expect(logged.join("")).not.toMatch(/SUPERSECRET|topsecret|user:pw/);
  });
});

describe("redaction and limiter", () => {
  it("masks nested secrets and phone numbers", () => {
    const out = JSON.stringify(redact({ headers: { "X-Manager-Token": "abc" }, note: "call +966500000000", apiKey: "k" }));
    expect(out).not.toMatch(/abc|966500000000|"k"/);
    expect(redactUrl("https://v.invalid/x?api_key=zzz")).not.toContain("zzz");
  });

  it("delays once the per-minute budget is used", () => {
    const bucket = new TokenBucket(2, () => 0);
    expect(bucket.reserve()).toBe(0);
    expect(bucket.reserve()).toBe(0);
    expect(bucket.reserve()).toBe(30_000);
  });
});
