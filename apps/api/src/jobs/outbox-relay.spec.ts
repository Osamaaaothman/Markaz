import { retryRelayQuery } from "./outbox-relay.js";

describe("database retries for scheduled polls", () => {
  it("retries a closed connection with a bound and stops after recovery", async () => {
    let calls = 0;
    const value = await retryRelayQuery(() => {
      if (++calls === 1)
        return Promise.reject(Object.assign(new Error("closed"), { code: "P1017" }));
      return Promise.resolve(42);
    });
    expect(value).toBe(42);
    expect(calls).toBe(2);
  });

  it.each(["P1000", "P2002", "P2025"])("does not retry permanent errors (%s)", async (code) => {
    let calls = 0;
    const failure = Object.assign(new Error("permanent"), { errorCode: code });
    await expect(
      retryRelayQuery(() => {
        calls++;
        return Promise.reject(failure);
      }),
    ).rejects.toBe(failure);
    expect(calls).toBe(1);
  });

  it("returns an outage to the operator after four attempts", async () => {
    let calls = 0;
    const failure = Object.assign(new Error("not reachable"), { code: "P1001" });
    await expect(
      retryRelayQuery(() => {
        calls++;
        return Promise.reject(failure);
      }),
    ).rejects.toBe(failure);
    expect(calls).toBe(4);
  }, 10_000);
});
