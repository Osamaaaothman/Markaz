# AI assistant (API)

Plan and reasoning: [docs/Planning/ai-assistant-plan.md](../../../../docs/Planning/ai-assistant-plan.md).
Decisions: `docs/01-OPEN-DECISIONS.md` → "AI assistant". Lessons: `docs/Planning/guides/ai-lesson-*.md`.

## Layers

| Layer | Where | Knows about |
|---|---|---|
| Engine | `packages/ai` | LangChain / LangGraph, tool contracts, modes, approvals. No database, no Nest. |
| Tools | `tools/erp-tools.ts`, `report-tools.ts`, `sales-tools.ts`, `document-tools.ts`, `purchasing-tools.ts` | Master data and writes; report services; quotation creation; read-only lists of every document type (journal entries, quotations, orders, delivery notes, supplier invoices, payments, cash expenses, stock movements, warehouses, goods receipts, purchase requests, fixed assets, payroll, salary advances) plus the trial balance; supplier invoices entered from an attached document (high risk: always approved). Framework-free. |
| Actions | `tools/action-tools.ts` | 29 write actions (quotation cancel/reject/convert, sales order, delivery note, sales invoice, credit/debit notes, receipts and supplier payments and their reversal, purchase request/order/approval/cancel/receipt, supplier debit note, item/warehouse/party edits, stock issue, manual journal entry and reversal, salary advance, payroll run, fixed asset create/capitalize, depreciation run). Each calls the SAME controller method the web page calls (resolved through `ModuleRef`), with the same DTO validation, permission and error mapping; the tool only turns codes/numbers into ids and builds the approval card. Every money/stock/ledger action is high risk (always approved). `scripts/ai-actions-live.cjs` runs all of them against the local demo company. |
| Orchestration | `ai-chat.service.ts` | Permissions, history, persistence, usage. Calls the engine. |
| HTTP | `ai.controller.ts`, `mcp/ai-mcp.controller.ts` | SSE streaming, settings, MCP. |

## Assistant behavior

Chat uses the built-in engine. External MCP clients supply their own model and call the ERP tools
directly. The chat prompt, model routing, cache and final text checks apply only to built-in chat.

| # | Behavior | Implementation and limits |
|---|---|---|
| 1 | System prompt | `packages/ai/src/graph/prompts.ts` combines mode, language, company, date, page, roles and recent context. Instructions guide the model. Server code enforces permissions. |
| 2 | Access | The API filters tools by mode and user permissions and checks access again at execution. Tools run as the signed-in user within the company. Ask exposes only reads. |
| 3 | Input validation | Chat and the MCP transport use `packages/ai/src/tools/normalize.ts` to correct unambiguous decimal, date, integer and boolean formats on permitted tools. Zod validates the fields and domain services enforce business rules. |
| 4 | Approvals | Review proposes every write. Chat Auto needs the company setting and `ai_assistant:auto`. MCP `read` cannot write, `review` proposes, and `write` also needs auto permission. Both paths require in-app approval for high risk, unresolved dependencies or preview warnings. |
| 5 | Current data | Recognized overview questions call `dashboard_overview` directly on every turn. Other live queries rely on the model choosing a permitted read tool. |
| 6 | Tool loading | Core tools and relevant sections load first. The model requests other sections with `load_tools`. Each extra round uses part of the default eight-step budget. |
| 7 | Recovery from provider errors | A 25-second stall, busy provider, missing model or unsupported file can trigger a same-provider fallback before text generation starts. No switch after partial output. |
| 8 | Workflow memory | `workflow.ts` preserves steps, dependencies, decisions and edits independently of text compaction. The model gets a bounded view of this state. |
| 9 | Missing fields | Employee intake collects six required values together, retains corrections and prepares a review card. It examines up to 100 recent user messages. Other tasks use prompt instructions and tool-specific checks, so later questions remain possible. |
| 10 | Untrusted content | Tool data is wrapped in `untrusted_data`. The prompt treats uploads as data. This reduces instruction confusion but cannot guarantee immunity to prompt injection. |
| 11 | Telemetry | `ai.turn` records the route and cache outcome. Model turns include selected and actual model, fallback, elapsed time, tokens and answer checks. Tool timelines capture duration and errors. The optional monthly limit uses reported tokens. Check provider billing for actual cost. |
| 12 | Economy routing | `routing.ts` recognizes short first-turn Ask requests for customers, suppliers, warehouses or recent sales invoices. Eligible reads use a smaller model on the same provider. Follow-ups, files and workflows bypass this route. |
| 13 | FAQ cache | Only fixed bilingual help and greetings qualify. Keys include version, company, user, permitted tools, mode, UI language, reply language and topic. Each process keeps up to 256 entries for ten minutes with LRU eviction. No model replies or ERP values are cached. |
| 14 | Quality evaluation | Scripted tests exercise the engine. The opt-in suite below checks Arabic conversation outcomes against a real provider and local PostgreSQL. Coverage is limited to the listed scenarios. |
| 15 | Final answer checks | `answer-check.ts` checks generated text before display for unsupported success or permission claims, technical format requests and selected numeric claims against fresh tool output. These rules can miss other wording or a correct number attached to the wrong record. |

## Card and credential safeguards

- A database lease serializes active turns across replicas. An approval locks the proposed card and
  checks its revision. A database trigger freezes decided cards. The conversation stays
  `AWAITING_APPROVAL` while any card still waits.
- A new message leaves waiting cards open. Interactive prompts list pending cards. A correction can
  use `withdraw_proposal` and a replacement card. Check the stored card status for the outcome.
- The user can edit every field of a waiting card. The form is the tool's own input schema (JSON Schema);
  the corrected values go through the same schema and `preview()` as a proposal before the card updates.
  Only the names of changed fields are audited (`ai_change.edited`), never their values.
- Business writes carry correlation ID `ai:<conversationId>` into the audit log. A separate
  `executionKey` includes the card ID, so two distinct approvals can have identical inputs.
- Provider keys are AES-256-GCM sealed with `AI_CREDENTIALS_ENCRYPTION_KEY`, write-only in the API,
  never logged. Provider errors leave the server only as coarse codes.

## Recovery and persistence

Send a unique `clientMessageId` per user submission. Reuse it when retrying the same submission
after a lost response. Acknowledgment follows storage of the user message. The API checkpoints
proposals as they are produced and stores workflow steps separately from compacted model history.
Use the saved card state and document link to establish what happened. Reusing a message ID
with a different payload, page context, attachment, or mode returns `CHANGE_STALE`.

The web assistant starts blank on ordinary entry. Opening an existing conversation is explicit.
The side panel and full-page view share an ongoing turn. Text sent without a server acknowledgment
is available for manual retry on same-tab reload through session storage (24-hour restore window,
user-scoped, cleared at logout). Drafts, local edits and unacknowledged uploads stay in memory.
Closing the tab can lose them. No browser recovery path automatically approves a card.

The model can declare an ordered outline with `plan_workflow`. Planning never executes tools.
A delivery-and-return request also has an Arabic/English fallback outline. The delivery preview
includes separate invoice checks. A saved delivery can still be invoiced from the normal form.
Recheck recognizes a single non-void invoice for the same customer, delivery and matching order
lines and quantities. A partial, split or ambiguous match requires manual review. A return requires
the original posted invoice and confirmation of physical return for inventory items.

Apply `20261214180000_ai_recovery` using the normal deployment migrations before starting the new
API. Its additions have backward-compatible defaults and leave existing records untouched.

| Event | How to recover |
|---|---|
| Stream disconnects | Reload the conversation. The server may still be running. Wait for the active turn or its lease to expire. |
| Turn stops before the model can finish | If `resumable` is true, call `resume`. A prior automatic turn resumes in review mode. |
| Approval response is missing or `REVIEW_INTERRUPTED` appears | Reload before retrying. An `EXECUTED` card already contains the receipt. A `PROPOSED` card still needs review. |
| Stale card or changed sales totals | Reload the latest revision. Use `recheck` to refresh available checks and review the updated values before deciding. |
| Correctable business error | Edit the failed card. The corrected proposal gets a new key and keeps the previous attempt in history. Dependent drafts follow the new key. The correction needs its own approval. |
| Rejected action | Its dependent proposals are skipped. Committed work and unrelated cards remain available. |
| Archived conversation | List with `?archived=true`. Restore with PATCH and `{"archived":false}`. Legacy DELETE also archives the conversation. |

Each approved card has its own PostgreSQL transaction. The business changes, audit rows, immutable
receipt, and decision history commit together before an outcome is streamed. An error in a later
card leaves earlier commits intact. The API uses [a scoped Prisma client](../prisma/scoped-transaction.ts)
to include nested controller and service writes. New tools must use that same injected client.
Detached work, external services, and file storage are outside this transaction. A remote call cannot
be undone with a database rollback. Record external work through a transactional outbox where needed
and reconcile its status separately. A staged file can remain in storage after a failed database write.

The lease lasts 90 seconds and renews during a turn. Stop signals go to the API process handling
the stop request. A different replica may report `stopped: false` while work is still running.
Stopping the model does not undo committed changes or guarantee cancellation of an in-flight write.

For a single MCP tool call, send an optional HTTP `Idempotency-Key` of up to 256 characters.
Reuse it only for retries of the same operation on the same token. A matching replay returns the
existing action or its terminal status. Reusing the key for different inputs returns `CHANGE_STALE`.
The header does not apply to batched requests. Without a key, each new write call is a separate
request. Use `markaz_action_status` with the saved action ID to check the outcome. Token conversations
keep their numbering across archive and restore.

## Endpoints

| Method | Path | Permission |
|---|---|---|
| POST | `/v1/ai/messages` (SSE) | `ai_assistant:use` (+ `interact` for review/auto) |
| POST | `/v1/ai/messages/file` (SSE, multipart `payload` + `file`: PDF/PNG/JPEG/WebP ≤ 10 MB) | same as `/v1/ai/messages` |
| POST | `/v1/ai/conversations/:id/decisions` (SSE) | `ai_assistant:interact` |
| POST | `/v1/ai/conversations/:id/items/:key/decision` (single card) | `ai_assistant:interact` |
| POST | `/v1/ai/conversations/:id/resume` (SSE) | `ai_assistant:use` (+ `interact` for review) |
| POST | `/v1/ai/conversations/:id/recheck` | `ai_assistant:interact` |
| POST | `/v1/ai/conversations/:id/stop` | `ai_assistant:use` |
| GET | `/v1/ai/conversations/:id/items/:key/form`, PUT `/v1/ai/conversations/:id/items/:key` (edit a pending or recoverable card) | `ai_assistant:interact` + the tool's own permission |
| GET/PATCH/DELETE | `/v1/ai/conversations[/:id]` | `ai_assistant:use` (own conversations only) |
| GET | `/v1/ai/me` | `ai_assistant:use` |
| GET/PUT | `/v1/ai/settings`, POST `/v1/ai/settings/test` | `ai_settings:manage` |
| POST | `/v1/ai/mcp` (MCP Streamable HTTP) | `ai_assistant:use` plus tool permissions. Writes require a personal token with review or write scope and the relevant assistant permissions. |

## Adding a tool

1. Add it to `tools/erp-tools.ts` with `defineReadTool` / `defineWriteTool`: a zod input, the real
   permission of the matching endpoint, an English description written for the model, and for writes a
   `preview` that does not write and a `risk`.
2. Add `ai.tool.<name>` (and preview / column keys) to both locale files.
3. A write that posts to the ledger, moves money, sends something out or cannot be undone is
   `risk: "high"`.

## Context and compaction

The UI retains the conversation. Each model turn uses at most 40 recent internal messages starting
at a user message, including tool calls and results. Earlier turns' tool results are shortened to
600 characters. These limits apply even before compaction, so a fact visible in chat can fall out
of model context. Above roughly 24,000 estimated tokens (configurable via `AI_COMPACT_AT_TOKENS`),
the API tries to summarize older messages into `ai_conversations.summary`. Subsequent prompts
include this summary and a recent window after `summary_through_seq`. A failed summary does not
block the next turn.

## Configuration

`AI_CREDENTIALS_ENCRYPTION_KEY` (required to save a key from the settings page). Optional server default
until an admin saves one: `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY` / `GEMINI_API_KEY`.

Selected Gemini Pro/Flash models route simple reads to `gemini-3.1-flash-lite`, and `gpt-4o`
routes to `gpt-4o-mini`. An existing Lite model keeps its normal route. Override with
`AI_ECONOMY_MODEL_<PROVIDER>` using `GOOGLE`, `OPENAI`, `OPENAI_COMPATIBLE`, `ANTHROPIC` or
`OLLAMA`. Use a tool-capable model available to the company's key, or `none` to disable economy
routing. The original model is the first backup for economy requests. `AI_FALLBACK_MODELS`
controls additional comma-separated backup names. Use `none` to disable those backups.

## Opt-in live evaluation

The suite uses real Google tokens and synthetic data. Use a migrated, disposable PostgreSQL
database named `markaz_ai_test` on `localhost`, `127.0.0.1` or `[::1]`. Set `DATABASE_URL` for
that database, `AI_PROVIDER=google`, `AI_MODEL` and `GEMINI_API_KEY` in the test process.
Set `MARKAZ_AI_LIVE_EVAL=1` only for this run. Run the suite from the repository root.

```sh
node node_modules/jest/bin/jest.js --config apps/api/jest.config.cjs --runInBand --runTestsByPath apps/api/src/ai/live-eval.integration.spec.ts
```

The four cases check dashboard freshness after a stock change, a multi-turn customer correction,
conflicting registration and VAT numbers, and local employee intake. They check for premature
save claims and unapproved writes. Each run creates a separate synthetic company and leaves it in
the disposable database. The suite skips by default and disables provider backups during the run.

## Known Gaps

- **Actions are checked live, not in CI.** `scripts/ai-actions-live.cjs` posts real documents into the local demo company; CI has no fully set-up company to run it on. Purchase-order approval was only seen failing correctly (the demo company has no approval rule), and payroll / depreciation runs were only previewed, never posted, in that check.

- **Attached files go to the AI provider.** The model reads the document's bytes, so the file leaves the server. On a free provider tier it may be used for training — tell customers before they enable it.
- **Staged files are never cleaned up.** A file attached in chat but never turned into an invoice stays in the file store (not listed anywhere). A sweep job is not built yet.
- **Only the latest file is sent to the model.** Older files in the same conversation become a one-line note, to keep each turn's cost bounded.
- **Supplier invoices from a document support PO_LINE and EXPENSE lines only.** ASSET lines (fixed assets) still need the invoice form.

- No sales-invoice *draft* from a sentence (plan feature 4): the web draft payload format is not a
  stable contract yet.
- No RAG over the user guides (plan feature 11), anomaly detection or proactive dashboard insights
  (features 9, 13), or saved macros (feature 12).
- Dictation uses the browser's Web Speech API (Chrome/Edge); other browsers hide the mic button.
- Backup models (AI_FALLBACK_MODELS) share the main provider and key; a different provider as
  backup is not supported yet.
