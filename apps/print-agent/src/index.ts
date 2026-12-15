// Local print agent for the till (docs/00-PRODUCT-BRIEF.md §8, ADR-0002). See ../README.md.
import { createAgent, printerSender } from "./server.js";

const origin = process.env["PRINT_AGENT_ORIGIN"];
const printer = process.env["PRINT_AGENT_PRINTER"];
const port = Number(process.env["PRINT_AGENT_PORT"] ?? "9321");

if (!origin || !printer) {
  process.stderr.write("Set PRINT_AGENT_ORIGIN (the web app's address) and PRINT_AGENT_PRINTER.\n");
  process.exit(1);
}

createAgent({ origin: origin.replace(/\/$/, ""), send: printerSender(printer) }).listen(port, "127.0.0.1", () => {
  process.stdout.write(`print agent on http://127.0.0.1:${port}\n`);
});
