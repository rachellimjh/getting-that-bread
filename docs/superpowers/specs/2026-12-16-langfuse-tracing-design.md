# Design: Langfuse tracing

Status: approved by the user on 2026-12-16 (approach A, free tier). Items marked **(call)** were settled by the builder from the Langfuse docs and the `langfuse` skill's instrumentation guide.

## Why

To show the project includes real observability: every email the script handles can be opened in Langfuse as a trace, with each model call, its prompt, reply, tokens and timing. The `_log` tab stays as it is; tracing is an addition, not a replacement.

## Goals

1. One Langfuse trace per email handled, showing every model and web call made for it, nested by step.
2. Model calls show model name, input, output and token usage, so Langfuse can show cost.
3. Free: fits the Langfuse Cloud Hobby plan (50k units a month; one email is about 5 to 12 units).
4. Never breaks a run: if Langfuse is down or the keys are wrong, the run carries on, logs one warning and stops tracing for the rest of that run (added after review: a hanging Langfuse would otherwise slow every email).
5. Off when the keys are not set: the script then behaves exactly as before.

Not included: scores or evaluations, Langfuse prompt management, dashboards. These can come later.

## Constraints

- Runs in Google Apps Script: no npm, no Node, only synchronous `UrlFetchApp`. The Langfuse SDKs cannot run here.
- Langfuse's legacy ingestion API was turned off for traces on 2026-11-16. The supported path is OpenTelemetry: OTLP over HTTP with JSON encoding, to `<LANGFUSE_BASE_URL>/api/public/otel/v1/traces`, with `Authorization: Bearer <secret key>`, `langfuse-project-id: <project id>` and `x-langfuse-ingestion-version: 4` (real-time ingestion).
- The user's Script Properties use Langfuse's standard names: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`. There is no project ID among them.
- Every file in `src/` shares one global scope in Apps Script (see `test/appsscript-globals.test.js`).

## Approaches

| Option | Trade-off |
|---|---|
| **A. Langfuse, hand-built OTLP JSON (chosen)** | Recognisable tool, LLM-specific views (cost, prompts). Tied to Langfuse attribute names. |
| B. Plain OpenTelemetry to any backend | Vendor-neutral, but without Langfuse's attributes the LLM views are empty. A is B plus those attributes, so B adds nothing here. |
| C. Metrics tab and Looker Studio | Nothing leaves the account, but it is a spreadsheet, not observability. |

## Trace shape

One trace per email. Names are verb-first and stable; nothing dynamic goes in a name **(call)**.

```
process-email                (span, root)  in: from, subject, date, body   out: action, reason, company, title, url
├─ classify-email            (generation, jev-1.14.0)        in: email state + questions   out: answers
├─ extract-job | match-row   (generation, deepseek-flash)    in: system + user messages    out: parsed JSON
└─ find-posting              (span)                          in: company, title            out: url, flags
   ├─ search-postings        (retriever)                     in: query                     out: titles and URLs
   ├─ pick-posting           (generation, jev-1.14.0)        in: job + results             out: answers
   ├─ fetch-posting-page     (retriever)                     in: url                       out: readable?, line count
   └─ pick-description-lines (generation, deepseek-flash)    in: numbered page lines        out: start, end
```

- Each HTTP attempt to a model is its own generation: DeepSeek's blank-reply retry shows as a second `extract-job` **(call)**, as the best-practices page asks for one generation per model call.
- Jev returns probabilities, not text, but it is a model call, so it is a `generation` with its model name and no token usage **(call)**.
- Search and page fetch only read, so they are `retriever` **(call)**. The page text is not repeated in `fetch-posting-page`; it is already the input of `pick-description-lines`.
- An error ends its observation with level `ERROR` and the message (never the key or reply body, as today). The root records it too, so failed and retried emails are visible.

### Trace-level attributes, on every span (Langfuse needs them on each span to filter)

| Attribute | Value |
|---|---|
| `langfuse.trace.name` | `process-email` |
| `langfuse.environment` | `production`, or `preview` for preview runs, so test traces stay apart **(call)** |
| `langfuse.session.id` | `run-<start time ISO>`: groups one day's run in the Sessions view **(call)** |
| `langfuse.trace.metadata.email_id` | the Gmail Message ID, the first column of `_log` (added in the trace audit) |
| `langfuse.trace.metadata.email_kind` | Jev's kind: confirmation, interview, rejection, offer, other |
| `langfuse.trace.metadata.outcome` | added, updated, skipped; retry when the email hit a temporary error (`_log` still says whether it was retried or given up); error when the error stops the run |

### Token usage

DeepSeek replies with `usage`. Langfuse wants buckets that do not overlap **(call)**:
`input` = `prompt_cache_miss_tokens` (or `prompt_tokens` if the split is missing), `input_cached_tokens` = `prompt_cache_hit_tokens`, `output` = `completion_tokens`.

Cost: Langfuse has no price for `deepseek-flash`. After the first traces arrive, a custom model definition is added in the Langfuse project (with DeepSeek's current prices), so Langfuse works out the cost and prices stay out of the code **(call)**.

## How it is built

- **`src/trace.js`** (new, no Google calls, unit tested): `makeTracer({ http, settings, now, newId, runId, environment })`.
  - `observe(name, type, input, fn, describeOutput, extra)` runs `fn` inside an observation and returns its result. The code is synchronous, so a simple stack gives the nesting.
  - `flush()` turns the finished observations into one OTLP JSON request and sends it, then clears. It never throws; on a failure it returns false and `main.js` logs a warning.
  - With tracing off, `makeTracer` returns a no-op with the same functions.
- **`src/deepseek.js` and `src/jev.js`** take an optional tracer (defaults to the no-op) and wrap each model call, search and fetch with `observe`. Existing tests pass unchanged.
- **`src/pipeline.js`** wraps `findPosting` in a `find-posting` span via `deps.tracer` (no-op if absent).
- **`src/main.js`** builds the tracer, wraps each `process(...)` in the root `process-email` observation, sets the outcome metadata, and calls `flush()` after each email (in `finally`, so a failed email is still sent).
- **`src/settings.js`** reads `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` (default `https://cloud.langfuse.com`), optional `LANGFUSE_PROJECT_ID` and `LANGFUSE_CONTENT`. Tracing is on only when both keys are set.
- **Project ID:** if `LANGFUSE_PROJECT_ID` is not set, the tracer looks it up once per run with `GET /api/public/projects` (Basic auth with the public and secret key) **(call)**, so the user needs no new property. If the lookup fails, tracing is off for that run with a warning.
- **`LANGFUSE_CONTENT=false`** drops every input and output (emails, prompts, replies) and keeps names, timings, tokens, levels and outcome metadata.
- **Limits:** each input or output attribute is cut to 20,000 characters **(call)**.
- **IDs:** trace IDs are 32 hex characters, span IDs 16, from `Utilities.getUuid()` in Apps Script and `crypto.randomUUID()` in tests. Times are sent as nanosecond strings, because milliseconds times a million overflow a JS number's exact range.

## Privacy

With content on, the first 4,000 characters of each email, and the company and position of sheet rows sent to `match-row`, are stored in the user's Langfuse project (EU region by default). Keys travel only in request headers, which are never recorded. The README says this next to the existing note on what goes to DeepSeek and TypeSafe.

## Checking it works

1. `npm test`, with new tests for `trace.js` (OTLP shape, nesting, errors, content off, cut-off, flush failure) and the wrapped clients.
2. Following the skill: the user runs `run` once with `PREVIEW=true`; the traces are fetched with `npx @langfuse/cli` (keys in a git-ignored `.env`), audited against https://langfuse.com/docs/observability/best-practices fetched fresh, and gaps fixed before calling it done.
3. README gets a trace screenshot taken by the user.

## Left to the builder

Exact function signatures, test layout, wording of warnings and README text.
