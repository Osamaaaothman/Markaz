import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { DRAWER_KICK, encode, parseJob } from "./escpos.js";

// docs/09-SECURITY-RULES.md §4: loopback only, one allowed web origin, and only raster print jobs — the
// printer's address comes from this machine's configuration, never from a request.
export interface AgentConfig {
  readonly origin: string;
  readonly send: (bytes: Buffer) => Promise<void>;
}

const MAX_BODY = 1_000_000;

// "tcp://192.168.1.50:9100" for a network printer, or a shared/local printer path such as \\localhost\POS80.
export function printerSender(target: string): (bytes: Buffer) => Promise<void> {
  const network = /^tcp:\/\/([^:/]+):(\d+)$/.exec(target);
  if (!network) return (bytes) => writeFile(target, bytes);
  const [, host = "", port = "9100"] = network;
  return (bytes) =>
    new Promise((resolve, reject) => {
      const socket = connect({ host, port: Number(port) }, () => socket.end(bytes));
      socket.setTimeout(5000, () => socket.destroy(new Error("Printer timed out")));
      socket.on("error", reject);
      socket.on("close", (failed) => {
        if (!failed) resolve();
      });
    });
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("Body too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

async function handle(config: AgentConfig, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = (status: number): void => {
    response.writeHead(status).end();
  };
  // A foreign page, or a DNS name rebound to 127.0.0.1, is refused before anything is read.
  if (request.headers.origin !== config.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? "")) return reply(403);
  response.setHeader("Access-Control-Allow-Origin", config.origin);
  if (request.method === "OPTIONS") {
    response.setHeader("Access-Control-Allow-Methods", "POST");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    return reply(204);
  }
  if (request.method !== "POST" || request.headers["content-type"] !== "application/json") return reply(405);
  if (request.url === "/drawer") {
    await config.send(DRAWER_KICK);
    return reply(204);
  }
  if (request.url !== "/print") return reply(404);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readBody(request));
  } catch {
    return reply(400);
  }
  const job = parseJob(parsed);
  if (!job) return reply(400);
  await config.send(encode(job));
  return reply(204);
}

export function createAgent(config: AgentConfig): Server {
  return createServer((request, response) => {
    handle(config, request, response).catch((error: unknown) => {
      process.stderr.write(`print failed: ${error instanceof Error ? error.message : "unknown"}\n`);
      if (!response.headersSent) response.writeHead(502).end();
    });
  });
}
