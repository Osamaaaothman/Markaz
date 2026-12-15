// Record and replay vendor exchanges for adapter tests. Secrets are stripped before saving.
import { redact, redactUrl } from "./redact.js";

export interface Fixture {
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly body: string;
}

const urlOf = (input: Parameters<typeof fetch>[0]): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

export function recordingFetch(real: typeof fetch, sink: Fixture[]): typeof fetch {
  return async (input, init) => {
    const response = await real(input, init);
    const text = await response.clone().text();
    let body: string;
    try {
      body = JSON.stringify(redact(JSON.parse(text)));
    } catch {
      body = String(redact(text));
    }
    sink.push({ method: init?.method ?? "GET", url: redactUrl(urlOf(input)), status: response.status, body });
    return response;
  };
}

export function replayingFetch(fixtures: readonly Fixture[]): typeof fetch {
  const queue = [...fixtures];
  return (input, init) => {
    const url = redactUrl(urlOf(input));
    const method = init?.method ?? "GET";
    const index = queue.findIndex((fixture) => fixture.method === method && fixture.url === url);
    const [fixture] = index < 0 ? [] : queue.splice(index, 1);
    if (!fixture) throw new Error(`no fixture for ${method} ${url}`);
    return Promise.resolve(new Response(fixture.body, { status: fixture.status }));
  };
}
