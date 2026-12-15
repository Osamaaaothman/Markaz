// The only way adapters talk HTTP: global fetch with timeout, safe retry, rate limit, circuit breaker
// and redacted logging. Base URLs come from adapter code, never from user input (SSRF).
import { IntegrationError, type IntegrationErrorCode, type IntegrationLogger } from "@erp/integrations-contract";
import type { CircuitBreaker, TokenBucket } from "./limiter.js";
import { redactUrl } from "./redact.js";

export interface HttpRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  // Makes a POST/PATCH safe to retry. The adapter must also send it to the vendor.
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface HttpClientOptions {
  readonly logger: IntegrationLogger;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxAttempts?: number;
  readonly limiter?: TokenBucket;
  readonly breaker?: CircuitBreaker;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

const MAX_BACKOFF_MS = 30_000;
// A Retry-After longer than this is left to the job queue rather than held in a call.
const MAX_RETRY_AFTER_MS = 60_000;

function codeFor(status: number): IntegrationErrorCode {
  if (status === 401 || status === 403) return "AUTH_FAILED";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "VENDOR_DOWN";
  return "INVALID_REQUEST";
}

function retryAfterMs(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export class HttpClient {
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: HttpClientOptions) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  // Resolves on 2xx; throws IntegrationError otherwise.
  async send(request: HttpRequest): Promise<HttpResponse> {
    const retrySafe = request.method === "GET" || request.method === "PUT" || request.method === "DELETE" || request.idempotencyKey !== undefined;
    const maxAttempts = retrySafe ? (this.options.maxAttempts ?? 3) : 1;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.once(request, attempt);
      } catch (error) {
        if (!(error instanceof IntegrationError) || !error.retryable || attempt >= maxAttempts) throw error;
        const asked = error.options.retryAfterMs;
        if (asked !== undefined && asked > MAX_RETRY_AFTER_MS) throw error;
        // Full jitter; never sooner than the vendor asked.
        const backoff = (this.options.random ?? Math.random)() * Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt);
        await this.sleep(Math.max(asked ?? 0, backoff));
      }
    }
  }

  private async once(request: HttpRequest, attempt: number): Promise<HttpResponse> {
    const { breaker, limiter, logger } = this.options;
    if (breaker?.state === "OPEN") throw new IntegrationError("VENDOR_DOWN", "circuit open");
    const wait = limiter?.reserve() ?? 0;
    if (wait > 0) await this.sleep(wait);

    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 10_000);
    const log = { method: request.method, url: redactUrl(request.url), attempt };
    let response: Response;
    let body: string;
    try {
      response = await (this.options.fetch ?? fetch)(request.url, {
        method: request.method,
        redirect: "error",
        signal: request.signal ? AbortSignal.any([timeout, request.signal]) : timeout,
        ...(request.headers ? { headers: { ...request.headers } } : {}),
        ...(request.body !== undefined ? { body: request.body } : {}),
      });
      body = await response.text();
    } catch {
      breaker?.failed();
      logger.warn(log, "integration.http_failed");
      throw new IntegrationError(timeout.aborted ? "TIMEOUT" : "VENDOR_DOWN", "request did not complete");
    }

    const headers = Object.fromEntries(response.headers.entries());
    logger.info({ ...log, status: response.status }, "integration.http");
    if (response.status >= 500) breaker?.failed();
    else breaker?.succeeded();
    if (response.ok) return { status: response.status, headers, body };

    const after = retryAfterMs(headers["retry-after"], Date.now());
    throw new IntegrationError(codeFor(response.status), `vendor answered ${response.status}`, after !== undefined ? { retryAfterMs: after } : {});
  }
}
