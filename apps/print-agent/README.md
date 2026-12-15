# Print agent

Runs on the till computer. Prints receipts (80/58 mm ESC/POS raster) and opens the cash drawer.
Without it the web app falls back to the browser's print dialog.

```
PRINT_AGENT_ORIGIN=https://erp.example.com   # the exact address the cashier's browser shows
PRINT_AGENT_PRINTER=tcp://192.168.1.50:9100  # or a shared printer path: \\localhost\POS80
PRINT_AGENT_PORT=9321                        # optional
npm run build -w @erp/print-agent && node apps/print-agent/dist/index.js
```

Then, in POS management → Settings on that computer, set the agent address to `http://127.0.0.1:9321`.

It listens on 127.0.0.1 only, accepts requests only from the configured origin, and takes only raster
jobs; the printer address is never taken from a request.

## Known gaps

- **Not verified on real hardware** (printer, cut command, drawer pulse).
- No Windows service / installer; start it with the machine yourself.
