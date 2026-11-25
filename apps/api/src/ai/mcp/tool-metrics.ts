import { Logger } from "@nestjs/common";
import { performance } from "node:perf_hooks";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const logger = new Logger("MarkazMcp");

export function observeTool<A, R extends CallToolResult>(
  name: string,
  requestId: string,
  handler: (args: A) => Promise<R>,
): (args: A) => Promise<R> {
  return async (args) => {
    const started = performance.now();
    let outcome = "failed";
    let attachmentBytes = 0;
    try {
      const result = await handler(args);
      const data = result.structuredContent?.untrusted_data as
        { replayed?: boolean; code?: string } | undefined;
      const error = result.structuredContent?.error as { code?: string } | undefined;
      const candidate = error?.code ?? data?.code;
      const code = typeof candidate === "string" ? candidate : undefined;
      outcome =
        code?.startsWith("AMBIGUOUS") || code === "PARTY_SIDE_REQUIRED"
          ? "ambiguous"
          : result.isError
            ? "rejected"
            : data?.replayed
              ? "replayed"
              : result.structuredContent?.status === "PROPOSED"
                ? "awaiting_approval"
                : "completed";
      for (const part of result.content)
        if (part.type === "resource" && "blob" in part.resource) {
          const blob = part.resource.blob;
          attachmentBytes +=
            Math.floor((blob.length * 3) / 4) -
            (blob.endsWith("==") ? 2 : blob.endsWith("=") ? 1 : 0);
        }
      return result;
    } finally {
      logger.log({
        event: "mcp.tool.completed",
        tool: name,
        requestId,
        outcome,
        attachmentBytes,
        durationMs: Math.round(performance.now() - started),
      });
    }
  };
}
