# Langfuse Tracing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every email the daily run handles becomes one Langfuse trace, with a nested observation for each model, search and page-fetch call.

**Architecture:** A new pure `src/trace.js` keeps a stack of open observations (the code is synchronous) and, on `flush()`, turns finished ones into one OTLP/HTTP JSON request to Langfuse. The DeepSeek and Jev clients take an optional tracer and wrap each call in `observe`; `main.js` wraps each email in a root `process-email` observation and flushes after it. With no Langfuse keys, a no-op tracer is used and nothing changes.

**Tech Stack:** JavaScript (Apps Script V8), Node 22 `node:test`, `clasp`, Langfuse Cloud OTLP endpoint, `@langfuse/cli` 1.6.0 (for checking only). No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-langfuse-tracing-design.md`

## Global Constraints

- Everything in the Global Constraints of `2026-12-02-job-application-logger.md` still applies: top level of `src/` uses `function` and `var` only, the `if (typeof require !== 'undefined')` / `module.exports` pattern, no real emails or keys in the repo, no new top-level function name that another `src/` file already declares.
- Endpoint: `<baseUrl>/api/public/otel/v1/traces`, `POST`, `Content-Type: application/json`, headers `Authorization: Bearer <secret key>`, `langfuse-project-id: <project id>`, `x-langfuse-ingestion-version: 4`. Verified live on 2026-12-16 (status 200).
- Project ID lookup: `GET <baseUrl>/api/public/projects` with `Authorization: Basic base64(publicKey:secretKey)`; the ID is `data[0].id`. Verified live.
- Script Properties: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` (default `https://cloud.langfuse.com`, trailing `/` removed), optional `LANGFUSE_PROJECT_ID`, optional `LANGFUSE_CONTENT` (`false` turns content off; anything else, or unset, is on).
- Observation names (exact): `process-email`, `classify-email`, `extract-job`, `match-row`, `find-posting`, `search-postings`, `pick-posting`, `fetch-posting-page`, `pick-description-lines`.
- Trace name `process-email`; environment `production`, or `preview` when `PREVIEW` is true; session ID `run-<ISO start time of the run>`; trace metadata keys `email_kind` and `outcome`.
- Each input or output attribute is cut to 20,000 characters.
- Tracing never stops a run and never puts a key or a reply body in an error or warning.
- **Git:** the implementer never commits or pushes. Each task ends with a stop and a suggested message, so the user can commit. No `clasp push` before Task 4.
- Test command: `npm test`. It must be fully green at the end of every task.

## Review Focus

1. Langfuse is down, slow or answers 401 during a run. The run finishes normally and the sheet is written; one warning per failed flush. Tested in Task 1 (flush returns false on status 0 and 401) and Task 3 (flush failure does not throw from the `process` wrapper).
2. A model call throws a retryable error. The observation and the root both end with level `ERROR` and the error message, the trace is still sent, and the error still reaches `runBatch` unchanged. Tested in Task 1 and Task 3.
3. DeepSeek's blank-reply retry. Two `extract-job` generations, each with its own usage. Tested in Task 2.
4. A very long page or email. No attribute value is longer than 20,000 characters. Tested in Task 1.
5. Keys set but the project lookup fails (wrong region in `LANGFUSE_BASE_URL`). Tracing is off for that run with one warning; the run goes on. Tested in Task 1 (`lookupProjectId` returns null on 401 and on `{ data: [] }`); `makeRunTracer` in `main.js` (no unit tests, like the rest of that file) turns null into `noopTracer()`.

---

## Shared shapes

- `Tracer` = `{ enabled: boolean, observe(name, type, input, fn, describe?) => result of fn, setTraceMetadata(object) => void, flush() => boolean }`
  - `type` is a Langfuse observation type: `'span' | 'generation' | 'retriever'`.
  - `describe(result)` returns `{ output?, model?, modelParameters?, usage?, level?, statusMessage? }`; any field may be left out.
  - If `fn` throws, the observation gets level `ERROR`, status message `error.message`, OTLP status `{ code: 2, message }`, and the error is rethrown unchanged.
  - A top-level `observe` (empty stack) starts a new trace. `setTraceMetadata` merges into the current trace's metadata.
- `LangfuseSettings` = `{ publicKey, secretKey, baseUrl, projectId: string|null, content: boolean }`, or `null` when either key is missing.

### Task 1: `src/trace.js` and Langfuse settings

**Files:**
- Create: `src/trace.js`, `test/trace.test.js`
- Modify: `src/settings.js` (`readSettings`), `test/settings.test.js`, `test/appsscript-globals.test.js` (add `trace.js` to the file list and `makeTracer` to the names)

**Interfaces:**
- Produces:
  - `readSettings(props).langfuse: LangfuseSettings | null`
  - `noopTracer() => Tracer` (`enabled: false`; `observe` just calls `fn`; `flush` returns true without a request)
  - `makeTracer({ http, settings: LangfuseSettings & { projectId: string }, environment, sessionId, now, newId }) => Tracer`, where `now() => ms` and `newId() => 32 lowercase hex chars` (span IDs use its last 16; see the ledger ruling)
  - `lookupProjectId(http, settings, base64) => string | null` (never throws; null on any non-200, bad JSON or no `data[0].id`)
  - `buildOtlpBody(spans, traceInfo, content) => object` (the JSON body; exported for tests)

- [ ] **Step 1: Write the failing tests** in `test/settings.test.js`:
  - `langfuse is null unless both keys are set` (none, only public, only secret → `null`).
  - `langfuse reads keys, base URL default and options`: with both keys → `{ publicKey, secretKey, baseUrl: 'https://cloud.langfuse.com', projectId: null, content: true }`; `LANGFUSE_BASE_URL: 'https://us.cloud.langfuse.com/'` → `'https://us.cloud.langfuse.com'`; `LANGFUSE_PROJECT_ID: 'p1'` → `'p1'`; `LANGFUSE_CONTENT: 'false'` → `content: false`.

  and in `test/trace.test.js` (use `fakeHttp`/`jsonResponse`, `now` from a counter starting at `1765900000000` stepping by 10, `newId` from a counter producing `'0000…0001'`-style 32-hex strings):
  - `sends one OTLP request with nested spans on flush`: `observe('process-email','span',{subject:'S'}, () => observe('extract-job','generation',{m:1}, () => 'r', () => ({ output: {company:'Acme'}, model: 'deepseek-flash', usage: { input: 10, output: 2 } })))`; `flush()` → true; exactly one call to `https://cloud.langfuse.com/api/public/otel/v1/traces` with the three headers from Global Constraints; body has 2 spans with the same `traceId` (32 hex); the child's `parentSpanId` is the root's `spanId`; root has no `parentSpanId`; times are strings ending in `000000`.
  - `sets the Langfuse attributes`: on the child, `langfuse.observation.type` = `generation`, `langfuse.observation.model.name` = `deepseek-flash`, `langfuse.observation.usage_details` = `'{"input":10,"output":2}'`, `langfuse.observation.input` = `'{"m":1}'`; on every span `langfuse.trace.name` = `process-email`, `langfuse.environment`, `langfuse.session.id`, and `langfuse.trace.metadata.outcome` = `'added'` after `setTraceMetadata({ outcome: 'added' })` is called during the trace.
  - `records an error and rethrows it`: `fn` throws an `Error('boom')` with `kind = 'retryable'`; `observe` throws that same object; after flush the span has `langfuse.observation.level` = `ERROR`, `langfuse.observation.status_message` = `boom`, `status.code` = 2.
  - `content off drops inputs and outputs`: with `content: false`, no attribute key ends in `.input` or `.output`, and model name and usage remain.
  - `cuts long values`: an input of 50,000 characters becomes an attribute of 20,000 characters.
  - `flush returns false and does not throw on status 0 or 401`, and clears the buffer either way (a second `flush()` makes no request).
  - `flush with nothing recorded makes no request`.
  - `noopTracer runs fn and sends nothing`.
  - `lookupProjectId returns data[0].id` with `Authorization: Basic <base64('pk:sk')>`; returns null for 401 and for `{ data: [] }`.

- [ ] **Step 2: Run `npm test` and check the new tests fail** (`makeTracer is not a function`, `langfuse` undefined).

- [ ] **Step 3: Implement** `readSettings` additions and `src/trace.js`. Attribute values are OTLP `{ stringValue }`; JSON-valued attributes (`input`, `output`, `model.parameters`, `usage_details`) are `JSON.stringify`-ed, then cut with `capText` from `text.js`. A string input is still JSON-stringified. Resource attribute `service.name` = `getting-that-bread`; scope name `getting-that-bread`; span `kind` 1. Trace-level attributes and the trace's metadata are stamped on every span at flush time, so metadata set late still reaches all spans. Nanosecond times are built as `` `${ms}000000` ``.

- [ ] **Step 4: Run `npm test`** — all green.

- [ ] **Step 5: Stop.** Suggested message: `feat: add a Langfuse tracer that sends OpenTelemetry spans`

### Task 2: Trace the DeepSeek and Jev calls

**Files:**
- Modify: `src/deepseek.js` (`makeDeepSeek`, `chatJson`), `src/jev.js` (`makeJev`, `ask`, `classify`), `test/deepseek.test.js`, `test/jev.test.js`

**Interfaces:**
- Consumes: `Tracer`, `noopTracer()` (Task 1).
- Produces: `makeDeepSeek(http, key, tracer?)`, `makeJev(http, key, tracer?)`; with no tracer they behave exactly as today. `deepseekUsage(usage) => { input, input_cached_tokens?, output } | undefined` exported from `deepseek.js`.

- [ ] **Step 1: Write the failing tests.** Add a small recording fake tracer to `test/helpers.js`: `recordingTracer()` → `{ tracer, events }`, where `observe` pushes `{ name, type, input, described }` (with `described` = `describe(result)` or `{ error: message }`) and calls `fn`, and `setTraceMetadata` pushes `{ metadata }`.
  - `extractJob records one extract-job generation`: type `generation`, `described.model` = `deepseek-flash`, `described.modelParameters` includes `max_tokens: 300`, `input` is the two role-labelled messages sent, `described.output` is the parsed object.
  - `a blank reply then a good one records two extract-job generations`.
  - `matchRow, pickDescriptionLines are named match-row, pick-description-lines`.
  - `search records a search-postings retriever with the query and titles/urls`, and `fetchPage records fetch-posting-page` with `input: { url }` and output `{ readable: true, lines: <count> }` (or `{ readable: false }` for an unreadable status). The page text itself is not in the output.
  - `deepseekUsage maps cache hit/miss into separate buckets`: `{ prompt_tokens: 100, prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40, completion_tokens: 5 }` → `{ input: 40, input_cached_tokens: 60, output: 5 }`; without the split → `{ input: 100, output: 5 }`; `undefined` → `undefined`.
  - `classify records classify-email` (generation, model `jev-1.14.0`, input `{ state, questions }`, output the answers) and calls `setTraceMetadata({ email_kind: <kind> })`.
  - `pickPosting records pick-posting`, and with no results makes no observation (there is no call).
  - Existing tests keep passing unchanged.

- [ ] **Step 2: Run `npm test`** — new tests fail.

- [ ] **Step 3: Implement.** `chatJson(name, system, user)`: each attempt is one `observe(name, 'generation', messages, () => postJson(...), reply => ({ model: 'deepseek-flash', modelParameters, usage: deepseekUsage(reply.usage), output: <parsed content, or the raw content string if not JSON, or null if blank> }))`. Jev's `ask(name, state, questions)` wraps `postJson` the same way with model `JEV_MODEL` and no usage.

- [ ] **Step 4: Run `npm test`** — all green.

- [ ] **Step 5: Stop.** Suggested message: `feat: trace DeepSeek and Jev calls`

### Task 3: Root trace per email, run wiring and docs

**Files:**
- Modify: `src/pipeline.js` (`findPosting`), `src/main.js` (`run`, new `makeRunTracer`), `test/pipeline.test.js`, `README.md`
- Create: `traceEmail` in `src/trace.js`, tests in `test/trace.test.js`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `traceEmail(tracer, email, processFn) => Outcome`: runs `processFn()` inside `observe('process-email', 'span', { from, subject, date: ISO string, body }, …)` with output `{ action, reason, company, title, url }`; sets metadata `outcome` to `added`/`updated`/`skipped` from `action`, or `retry` if it throws; always calls `tracer.flush()` in `finally`, logs one warning via an injected `warn` when it returns false, and rethrows the original error.
  - `makeRunTracer(settings, http) => Tracer` in `main.js`: `noopTracer()` when `settings.langfuse` is null; otherwise uses `settings.langfuse.projectId` or `lookupProjectId(http, settings.langfuse, (s) => Utilities.base64Encode(s))`; if that is null, `console.warn` once and return `noopTracer()`. `newId` = `Utilities.getUuid().replace(/-/g, '')`; `environment` = `settings.preview ? 'preview' : 'production'`; `sessionId` = `run-<new Date().toISOString()>`.

- [ ] **Step 1: Write the failing tests.**
  - `test/pipeline.test.js`: `findPosting runs inside a find-posting span` (with `deps.tracer = recordingTracer().tracer`: a `find-posting` span of type `span` with input `{ company, title }` and output `{ url, flags }`). Existing tests without `deps.tracer` still pass.
  - `test/trace.test.js`: `traceEmail sends the root with the outcome`; `traceEmail on a retryable error marks outcome retry, flushes, and rethrows the same error`; `traceEmail warns once and returns the outcome when flush fails` (http answers status 0).

- [ ] **Step 2: Run `npm test`** — new tests fail.

- [ ] **Step 3: Implement** `traceEmail`, the `find-posting` span (`(deps.tracer || noopTracer())`), and in `run()`: build the tracer after `makeHttp()`, pass it to `makeJev`/`makeDeepSeek` and into `services`, and set `process: (email, rows) => traceEmail(tracer, email, () => processEmail(email, Object.assign({ existingRows: rows }, services)), (m) => console.warn(m))`.

- [ ] **Step 4: Update `README.md`** (the user's standing rule: docs change with the code):
  - Tech stack badge for Langfuse.
  - Set up, step 4 table: the three `LANGFUSE_*` properties (optional), plus `LANGFUSE_PROJECT_ID` and `LANGFUSE_CONTENT`; a free Langfuse Cloud account at cloud.langfuse.com.
  - New section "Observability": what one trace contains (the tree from the spec), `preview` vs `production` environments, sessions per run, and a placeholder line for the user's screenshot.
  - "Good to know": with Langfuse on, email text and the Company/Position of rows also go to Langfuse; `LANGFUSE_CONTENT=false` keeps only timings, tokens and outcomes.
  - Development: `.env` (git-ignored) with the same three keys is used only for checking traces with `npx @langfuse/cli`.

- [ ] **Step 5: Run `npm test`** — all green.

- [ ] **Step 6: Stop.** Suggested message: `feat: send one Langfuse trace per email`

### Task 4: Live run and trace audit (with the user)

**Files:** none planned; fixes found here go in the file they concern, with a test.

- [ ] **Step 1:** Ask the user before running `clasp push` (it changes the script the daily trigger runs). After their yes, `clasp push`.
- [ ] **Step 2:** Ask the user to set `PREVIEW` to `true` and run `run` once from the editor.
- [ ] **Step 3:** Fetch the traces: `npx @langfuse/cli@1.6.0 api observations list --environment preview --limit 50 --json` (keys from `.env`). Expected: one `process-email` root per email, children as in the spec tree, generations with model and usage.
- [ ] **Step 4:** Fetch https://langfuse.com/docs/observability/best-practices fresh and audit each observation against it. Fix every gap (test first), re-push with the user's OK, re-run, re-fetch, until clean.
- [ ] **Step 5:** Cost: look up DeepSeek's current `deepseek-flash` prices, and with the user's OK add a custom model definition in their Langfuse project (match pattern `(?i)^deepseek-flash$`, prices per input, cached input and output token). Re-fetch a generation and confirm a cost appears.
- [ ] **Step 6:** Ask the user to take the README screenshot and set `PREVIEW` back as they want it. Report the audit and link a trace.
