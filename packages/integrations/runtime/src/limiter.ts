// Per-connection protection, in memory (one worker process per deployment).

export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = perMinute;
    this.updatedAt = now();
  }

  // Takes one token and returns how long the caller must wait before sending.
  reserve(): number {
    const current = this.now();
    this.tokens = Math.min(this.perMinute, this.tokens + ((current - this.updatedAt) * this.perMinute) / 60_000);
    this.updatedAt = current;
    this.tokens -= 1;
    return this.tokens >= 0 ? 0 : Math.ceil((-this.tokens * 60_000) / this.perMinute);
  }
}

export type BreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly threshold = 5,
    private readonly cooldownMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): BreakerState {
    if (this.openedAt === null) return "CLOSED";
    return this.now() - this.openedAt >= this.cooldownMs ? "HALF_OPEN" : "OPEN";
  }

  succeeded(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  failed(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }
}
