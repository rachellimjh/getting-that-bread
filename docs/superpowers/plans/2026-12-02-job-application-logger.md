# Job Application Logger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Google Apps Script bound to the owner's job-tracking sheet that reads application confirmation emails from Gmail once a day and adds one row per application, with the job description found on the web.

**Architecture:** Plain JavaScript files in `src/` that run unchanged in Apps Script and in Node. Decision logic is pure and takes its services (`http`, clients, sheet rows) as arguments, so Node tests use fakes. Only `src/main.js` touches Google services. Jev judges two things (is this a confirmation, which result is the posting). DeepSeek reads company and title, searches, fetches the page and picks the description's line range, which code copies verbatim.

**Tech Stack:** JavaScript (Apps Script V8 runtime), Node 22 `node:test` for tests, `clasp` for upload, Gmail API advanced service, DeepSeek API, TypeSafe Jev HTTP API.

**Spec:** `docs/superpowers/specs/2026-12-01-job-application-logger-design.md`

## Global Constraints

- Plain JavaScript, no build step, no npm runtime dependencies.
- Top level of every `src/` file: `function` declarations and `var` only (no top-level `const`, `let` or `class`), because Apps Script shares one global scope across files.
- Module pattern: each `src/` file ends with `if (typeof module !== 'undefined') { module.exports = { ... }; }` and starts with `if (typeof require !== 'undefined') { var { name } = require('./other.js'); }` for anything it uses from another file.
- OAuth scopes exactly: `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/spreadsheets.currentonly`, `https://www.googleapis.com/auth/script.external_request`.
- Models: DeepSeek `deepseek-flash` (`thinking` disabled), Jev `jev-1.14.0`.
- Job Description at most 5,000 characters. Search query at most 128 characters. Email body sent to models at most 4,000 characters.
- Thresholds: confirmation probability 0.8 or higher is a confident yes, below 0.3 a confident no. Posting match confidence 0.8 or higher.
- Status is `Applied`. Dates are real date values shown as `d/m/yyyy`.
- Text from emails and pages is stored as plain text, never as a formula.
- Never change existing rows or touch other tabs. Never write to Salary, Resume points used or Comments.
- No API keys, script or sheet IDs, or real emails anywhere in the repo. Test emails and pages are made up.
- **Git:** the implementer never runs `git commit` or `git push`. Each task ends with a stop so the user can commit.
- HTTP error mapping (TypeSafe documents none; this is an assumption to confirm in Task 14): status 0 (network failure), 408, 429 and 5xx are retryable; 401, 402, 403 and other 4xx are fatal.

## Review Focus

1. An email with only an HTML body (no plain-text part) still yields readable text. Tested in Task 4.
2. Company, title or description starting with `=`, `+`, `-` or `@` is stored as text. Tested in Tasks 2 and 5.
3. A long job title makes the search query exceed 128 characters; it must be cut, not rejected. Tested in Task 8.
4. The model returns invalid JSON, blank content, or line numbers outside the page. Treated as "missing", never a crash. Tested in Task 7.
5. Two emails confirm the same application in one run; the second must not add a row. Tested in Task 12.

---

## Shared shapes

- `Email` = `{ id: string, date: Date, from: string, subject: string, body: string, link: string }`
- `Job` = `{ company: string|null, title: string|null }`
- `Result` = `{ title: string, url: string, summary: string }`
- `Settings` = `{ deepseekKey: string, typesafeKey: string, tabName: string, startDate: Date, preview: boolean }`
- `Http` = `(url: string, opts: { method: string, headers: object, body: string }) => { status: number, text: string }`
- `Fields` = `{ date: Date, url: string, position: string, company: string, description: string, status: string, needsCheck: string, emailLink: string }`
- `Outcome` = `{ action: 'add'|'skip', reason: string, fields: Fields|null, job: Job }`
- `ExistingRow` = `{ row: number, company: string, title: string }`
- Errors: `fail(kind, message)` returns an `Error` with `.kind` equal to `'retryable'` or `'fatal'`.

## File map

| File | Responsibility |
|---|---|
| `package.json`, `.gitignore` | `npm test` script; ignore `node_modules/`, `.clasp.json` |
| `src/appsscript.json` | Manifest: V8, scopes, Gmail advanced service |
| `src/text.js` | Pure text helpers |
| `src/settings.js` | Read settings, thresholds |
| `src/emails.js` | Parse Gmail messages, build the search query |
| `src/sheet.js` | Header mapping, row building, duplicate check |
| `src/log.js` | Log tab rows, processed-ID set |
| `src/http.js` | `fail`, `classifyStatus`, `postJson` |
| `src/deepseek.js` | DeepSeek client |
| `src/jev.js` | Jev client |
| `src/pipeline.js` | `processEmail`, `runBatch` |
| `src/main.js` | Apps Script entry points and adapters (not unit tested) |
| `test/*.test.js`, `test/helpers.js` | One test file per `src/` file |

---

### Task 1: Scaffold and the module pattern

**Files:**
- Create: `package.json`, `.gitignore`, `src/text.js`, `test/text.test.js`

**Interfaces:**
- Produces: `normalizeName(name: string): string` (lowercase, every character that is not a letter or digit removed, Unicode-aware).

- [ ] **Step 1: Write `test/text.test.js`** using `node:test` and `node:assert/strict`: `normalizeName('  Govtech ')` equals `normalizeName('GovTech')`; `normalizeName('Hewlett-Packard Enterprise')` equals `'hewlettpackardenterprise'`; `normalizeName('')` equals `''`.
- [ ] **Step 2:** `package.json` with `"scripts": {"test": "node --test"}` and no dependencies; `.gitignore` listing `node_modules/` and `.clasp.json`. Run `npm test`. Expected: fails, `normalizeName` not found.
- [ ] **Step 3:** Implement `normalizeName` in `src/text.js` using the module pattern from Global Constraints.
- [ ] **Step 4:** Run `npm test`. Expected: 3 passing.
- [ ] **Step 5: Stop.** Tell the user what changed and suggest the commit message `Scaffold project and text helper`. Do not commit.

### Task 2: Text helpers

**Files:** Modify `src/text.js`, `test/text.test.js`

**Interfaces:**
- Produces: `capText(text: string, max: number): string`; `safeCellText(value: string): string`; `numberLines(lines: string[]): string` (each line prefixed `1: `, `2: `, …, joined by `\n`); `selectLines(lines: string[], start: number, end: number): string` (1-based inclusive, joined by `\n`).

- [ ] **Step 1: Add tests:** `capText` leaves short text alone and returns exactly `max` characters for longer text; `safeCellText('=SUM(A1)')`, `'+1'`, `'-2'`, `'@x'` each start with `'` (apostrophe) and `safeCellText('Acme')` is unchanged; `numberLines(['a','b'])` equals `'1: a\n2: b'`; `selectLines(['a','b','c'], 2, 3)` equals `'b\nc'`.
- [ ] **Step 2:** Run `npm test`. Expected: new tests fail.
- [ ] **Step 3:** Implement the four functions.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add text helpers`.

### Task 3: Settings

**Files:** Create `src/settings.js`, `test/settings.test.js`

**Interfaces:**
- Produces: `readSettings(props: object): Settings` where `props` is a plain object of Script Property strings with keys `DEEPSEEK_API_KEY`, `TYPESAFE_API_KEY`, `TAB_NAME`, `START_DATE` (`YYYY-MM-DD`), `PREVIEW` (`'true'` means preview, anything else or missing means false); `thresholds(): { confirmYes: 0.8, confirmNo: 0.3, matchConfidence: 0.8, matchExists: 0.7 }`.

- [ ] **Step 1: Write tests:** full props produce the expected `Settings` with `startDate` a `Date` for that day; each missing required key (the first four) throws an error whose message names the key; `PREVIEW: 'true'` gives `preview: true`, missing gives `false`; an invalid `START_DATE` throws naming `START_DATE`; `thresholds()` returns the four values above.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement both functions in `src/settings.js`. `matchExists` (0.7) is the plan's addition, see Task 9.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add settings reader`.

### Task 4: Email parsing and Gmail search query

**Files:** Create `src/emails.js`, `test/emails.test.js`

**Interfaces:**
- Consumes: `capText` from `src/text.js`.
- Produces: `parseMessage(msg: object, decodeBase64Url: (s: string) => string): Email` where `msg` is a Gmail API `users.messages.get` resource with `format: 'full'` (`id`, `internalDate` as a millisecond string, `payload.headers[]` of `{name, value}`, nested `payload.parts[]`, `body.data` base64url); `buildSearchQuery(startDate: Date, terms: string[]): string`; `SEARCH_TERMS()` returning the default phrase list (at least: `thank you for applying`, `thanks for applying`, `your application`, `application received`, `application submitted`).

- [ ] **Step 1: Write tests** with made-up message resources and a Node `Buffer`-based decoder: a plain-text message yields the right `from`, `subject`, `date` (from `internalDate`), `id` and `link` of `https://mail.google.com/mail/u/0/#all/<id>`; a multipart message prefers the `text/plain` part; **an HTML-only message yields text with tags removed and entities like `&amp;` decoded**; a body longer than 4,000 characters is cut to 4,000; `buildSearchQuery(new Date('2026-09-01'), ['a b','c'])` contains `after:2026/09/01` and `("a b" OR "c")`.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement. HTML stripping: remove `<script>`/`<style>` blocks, replace tags with spaces, decode common entities, collapse whitespace.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add email parsing and search query`.

### Task 5: Sheet rows and duplicate check

**Files:** Create `src/sheet.js`, `test/sheet.test.js`

**Interfaces:**
- Consumes: `normalizeName`, `safeCellText`, `capText` from `src/text.js`.
- Produces: `REQUIRED_HEADERS()` = `['Date Applied','URL','Position','Company','Job Description','Status','Needs Check','Email Link']`; `NEW_HEADERS()` = `['Needs Check','Email Link']`; `mapHeaders(headerRow: string[]): { [header: string]: number }` (trimmed, case-insensitive, throws naming the missing header); `missingNewHeaders(headerRow: string[]): string[]`; `buildRow(map: object, fields: Fields): any[]` (array as long as the highest mapped index plus one, unwritten cells `''`); `findDuplicate(rows: ExistingRow[], company: string|null, title: string|null): { kind: 'exact'|'possible', row: number }|null`.

- [ ] **Step 1: Write tests:** `mapHeaders` handles `' company '` and the real header order from the design; throws with `Needs Check` in the message when absent; `missingNewHeaders` returns both when absent and `[]` when present; `buildRow` puts values in the mapped columns, leaves Salary, Resume points used and Comments cells `''`, caps the description at 5,000, **and stores a company of `=HYPERLINK("x")` starting with an apostrophe**; `findDuplicate`: same company and title ignoring case, spacing and punctuation gives `exact` with that row; same company, different title gives `possible`; exact wins over possible when both exist; a `null` company or title returns `null`; different company returns `null`.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add sheet row logic and duplicate check`.

### Task 6: Log rows

**Files:** Create `src/log.js`, `test/log.test.js`

**Interfaces:**
- Produces: `LOG_HEADERS()` = `['Message ID','Email Date','Subject','Company','Title','URL','Outcome','Reason','Preview']`; `buildLogRow(entry: { id, date: Date, subject, company, title, url, outcome: 'added'|'skipped'|'retry', reason }, preview: boolean): any[]` (Preview cell is `'preview'` or `''`; text goes through `safeCellText`); `processedIds(logRows: any[][]): Set<string>` (IDs whose Outcome is `added` or `skipped` and whose Preview cell is not `'preview'`).

- [ ] **Step 1: Write tests:** `buildLogRow` column order matches `LOG_HEADERS`; preview flag sets the Preview cell; `processedIds` includes real added and skipped, excludes `retry` and preview rows.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add log tab rows`.

### Task 7: HTTP helper and DeepSeek chat calls

**Files:** Create `src/http.js`, `src/deepseek.js`, `test/helpers.js`, `test/http.test.js`, `test/deepseek.test.js`

**Interfaces:**
- Consumes: `numberLines`, `capText` from `src/text.js`.
- Produces in `src/http.js`: `fail(kind, message): Error`; `classifyStatus(status: number): 'ok'|'retryable'|'fatal'`; `postJson(http: Http, url: string, key: string, body: object, okStatuses?: number[]): object|null` (sends `Authorization: Bearer <key>` and `Content-Type: application/json`; returns parsed JSON; returns `null` when the status is in `okStatuses`; throws `fail(classifyStatus(status), ...)` for other non-2xx; throws `fail('retryable', ...)` for a 2xx body that is not JSON).
- Produces in `test/helpers.js`: `fakeHttp(responses: {status, text}[]): { http: Http, calls: {url, opts}[] }` returning queued responses in order.
- Produces in `src/deepseek.js`: `makeDeepSeek(http: Http, key: string): { extractJob(email: Email): Job, pickDescriptionLines(lines: string[]): { start: number, end: number }|null, search(query: string): Result[], fetchPage(url: string): string|null }` (this task builds the first two).

- [ ] **Step 1: Write `test/http.test.js`:** `classifyStatus` returns `ok` for 200, `retryable` for 0, 408, 429, 500, 503, `fatal` for 400, 401, 402, 403, 422; `postJson` sends the Bearer header and JSON body; throws with `.kind === 'fatal'` on 402 and `'retryable'` on 429; returns `null` for a status listed in `okStatuses`; non-JSON 200 body throws `retryable`.
- [ ] **Step 2: Write `test/deepseek.test.js`** (chat part): `extractJob` posts to `https://api.deepseek.com/chat/completions` with `model: 'deepseek-flash'`, `response_format: {type: 'json_object'}`, `thinking: {type: 'disabled'}`, the word `json` in the prompt, and the email's subject and body; it returns `{company, title}` from `choices[0].message.content`; **invalid JSON, blank content (after one retry call) and an empty company string each give `{company: null, title: null}` or the missing field as `null`, without throwing**; `pickDescriptionLines(['a','b','c'])` sends numbered lines, returns `{start: 2, end: 3}` for content `{"start":2,"end":3}`; **returns `null` for `{"start":0,"end":3}`, `{"start":3,"end":2}`, `{"start":1,"end":99}` and non-JSON**; given 5,000 lines it sends at most 600.
- [ ] **Step 3:** Run `npm test`. Expected: fails.
- [ ] **Step 4:** Implement `src/http.js`, then `extractJob` and `pickDescriptionLines`. Prompts instruct the model to answer only with JSON, to return `null` for anything not clearly stated, and for lines to return the first and last line of the job description (responsibilities and requirements), excluding navigation and footers.
- [ ] **Step 5:** Run `npm test`. Expected: pass.
- [ ] **Step 6: Stop** for the user's commit. Suggested message: `Add HTTP helper and DeepSeek chat calls`.

### Task 8: DeepSeek search and fetch

**Files:** Modify `src/deepseek.js`, `test/deepseek.test.js`

**Interfaces:**
- Consumes: `postJson` from `src/http.js`, `capText` from `src/text.js`.
- Produces: `search(query)` posts `{query, count: 10}` to `https://api.deepseek.com/v1/tools/search` and maps `results[]` to `Result[]` (`title`, `url`, `summary`); `fetchPage(url)` posts `{url}` to `https://api.deepseek.com/v1/tools/fetch` and returns `content`, or `null` for status 403 or 404.

- [ ] **Step 1: Add tests:** `search` sends the right URL and body and maps the response; **a 200-character query is sent as exactly 128 characters**; an empty `results` returns `[]`; `fetchPage` returns the content; returns `null` on 404 and 403; throws `fatal` on 402.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement both functions using `postJson`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add DeepSeek search and fetch`.

### Task 9: Jev client

**Files:** Create `src/jev.js`, `test/jev.test.js`

**Interfaces:**
- Consumes: `postJson` from `src/http.js`.
- Produces: `makeJev(http: Http, key: string): { isConfirmation(email: Email): number, pickPosting(job: Job, results: Result[]): { index: number|null, confidence: number, exists: number } }`.

Decision: the Jev docs warn that a "none of these" option inside a Choice may work poorly and suggest a companion yes/no question. `pickPosting` therefore asks both in one request: a Choice `match` (options `r0`…`rN-1` and `none`) and a Noul `exists` ("is at least one result the posting for this job?"). The caller accepts a match only when both agree (Task 10). This is an addition to the spec; tell the user.

- [ ] **Step 1: Write tests:** `isConfirmation` posts to `https://api.typesafe.ai/v1/systemone` with Bearer auth, `model: 'jev-1.14.0'`, a `confirmed` question of `type: 'noul'`, and state containing the email's from, subject and body; it returns `answers.confirmed.noul`; `pickPosting` sends questions `match` (type `choice`, `criteria` keys `r0`, `r1`, `none`) and `exists` (type `noul`), and returns `index: 1` for choice `r1`, `index: null` for `none`, with `confidence` from the choice and `exists` from the noul; with an empty results list it makes no call and returns `{index: null, confidence: 0, exists: 0}`; a 401 throws `fatal`.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement. Question instructions are plain sentences describing the judgment; criteria for each `rN` include that result's title, URL and summary.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add Jev client`.

### Task 10: Process one email: main path and skips

**Files:** Create `src/pipeline.js`, `test/pipeline.test.js`

**Interfaces:**
- Consumes: `findDuplicate` (Task 5), `thresholds` (Task 3), `selectLines`, `capText` (Task 2), and a `deps` object `{ jev, deepseek, existingRows: ExistingRow[] }` where `jev` and `deepseek` are the objects from `makeJev` and `makeDeepSeek` (tests pass fakes with the same method names).
- Produces: `processEmail(email: Email, deps): Outcome`.

Flow: confirmation probability (below `confirmNo` is a skip); extract job; duplicate check (exact is a skip); search with `company + ' ' + title`; pick posting; fetch page; pick lines; build `fields` with `status: 'Applied'`, `date: email.date`, `emailLink: email.link`, `needsCheck: flags.join('; ')`.

- [ ] **Step 1: Write tests with fake deps:** happy path returns `action: 'add'`, the posting URL, the description copied verbatim from the chosen line range, empty `needsCheck`; confirmation probability 0.1 returns `skip` and makes no further calls; an exact duplicate returns `skip` with the existing row number in `reason` and makes no search call.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement the happy path and the two skips.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add email processing main path`.

### Task 11: Process one email: flagged rows and errors

**Files:** Modify `src/pipeline.js`, `test/pipeline.test.js`

**Interfaces:** `processEmail` as in Task 10.

- [ ] **Step 1: Add tests (each asserts `action`, the exact flag text in `needsCheck`, and which fakes were not called):** confirmation 0.5 adds a row flagged `unsure this is an application confirmation`; missing title adds a row flagged `title missing` with no search call (same for `company missing`); a possible duplicate adds a row flagged `possible duplicate of row N`; `pickPosting` with `index: null`, or confidence below 0.8, or `exists` below 0.7 adds a row with empty URL and description flagged `no confident matching posting`; `fetchPage` returning `null` keeps the URL, empty description, flag `page could not be read`; `pickDescriptionLines` returning `null` keeps the URL, empty description, flag `description not found`; several flags are joined with `; `; a fake that throws `fail('retryable', ...)` or `fail('fatal', ...)` propagates unchanged.
- [ ] **Step 2:** Run `npm test`. Expected: new tests fail.
- [ ] **Step 3:** Implement the flag logic.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Flag uncertain results when processing emails`.

### Task 12: Batch runner

**Files:** Modify `src/pipeline.js`, `test/pipeline.test.js`

**Interfaces:**
- Consumes: `processEmail`-shaped function passed in as `process`.
- Produces: `runBatch(args: { emails: Email[], processed: Set<string>, existingRows: ExistingRow[], nextRow: number, process: (email: Email, existingRows: ExistingRow[]) => Outcome, writeRow: (fields: Fields) => void, writeLog: (entry: object, preview: boolean) => void, now: () => number, deadline: number, preview: boolean }): { added: number, skipped: number, retried: number, stoppedEarly: boolean }`. After each add (including in preview) it appends `{ row: nextRow++, company, title }` to `existingRows`. `entry` has the fields `buildLogRow` expects.

- [ ] **Step 1: Write tests with fakes:** emails already in `processed` are not processed; adds call `writeRow` and `writeLog` with outcome `added`; skips call only `writeLog` with `skipped`; in preview `writeRow` is never called but `writeLog` is, with `preview: true`; a `retryable` error logs `retry` and continues with the next email; a `fatal` error is rethrown; when `now()` passes `deadline` the loop stops with `stoppedEarly: true` before starting the next email; **two emails for the same company and title in one run: the first adds, the second is skipped as an exact duplicate** (use the real `processEmail` with fake services); the same holds in preview.
- [ ] **Step 2:** Run `npm test`. Expected: fails.
- [ ] **Step 3:** Implement `runBatch`.
- [ ] **Step 4:** Run `npm test`. Expected: all tests across files pass.
- [ ] **Step 5: Stop** for the user's commit. Suggested message: `Add batch runner`.

### Task 13: Apps Script glue and first live check

**Files:** Create `src/appsscript.json`, `src/main.js`. No unit tests: this file only connects the tested parts to Google.

**Interfaces:**
- Consumes: everything above.
- Produces: global functions `setup()` and `run()`.

- [ ] **Step 1: Write `src/appsscript.json`:** `runtimeVersion: "V8"`, `timeZone: "Asia/Singapore"` (assumed from the sheet's content; confirm with the user), `exceptionLogging: "STACKDRIVER"`, the three `oauthScopes` from Global Constraints, and `dependencies.enabledAdvancedServices` with `{ userSymbol: 'Gmail', serviceId: 'gmail', version: 'v1' }`.
- [ ] **Step 2: Write `src/main.js`:**
  - `setup()`: reads settings; finds the tab by `TAB_NAME` in the active spreadsheet; appends any `missingNewHeaders` after the last header; creates the hidden `_log` tab with `LOG_HEADERS()` if missing; logs what it did.
  - `run()`: reads settings; maps headers; reads `Company` and `Position` for all rows into `ExistingRow[]`; reads the log's processed IDs; lists Gmail messages with `Gmail.Users.Messages.list('me', { q: buildSearchQuery(settings.startDate, SEARCH_TERMS()), maxResults: 100 })`, fetches each with `format: 'full'`, parses with `parseMessage` (decoder: `Utilities.newBlob(Utilities.base64DecodeWebSafe(s)).getDataAsString()`), sorts oldest first; calls `runBatch` with `deadline = start + 5 * 60 * 1000`; `writeRow` appends at `getLastRow() + 1` and sets the date cell's number format to `d/m/yyyy`; `writeLog` appends to `_log`.
  - HTTP adapter wraps `UrlFetchApp.fetch(url, { method, headers, payload: body, muteHttpExceptions: true })` and returns `{ status, text }`, returning `{ status: 0, text: '' }` if it throws.
- [ ] **Step 3: Run `npm test`.** Expected: all pass (`main.js` is not loaded by tests).
- [ ] **Step 4: Stop** for the user's commit. Suggested message: `Add Apps Script entry points`.
- [ ] **Step 5 (user, guided):** `npm install -g @google/clasp`; enable the Apps Script API at https://script.google.com/home/usersettings; `clasp login`; from the repo root `clasp create --type sheets --parentId <sheet id> --title "Job application logger" --rootDir src` (this writes `.clasp.json`, which is gitignored); `clasp push`. In the Apps Script project settings add the five Script Properties from Task 3 with `PREVIEW` set to `true` and `START_DATE` set to a date the user picks.
- [ ] **Step 6 (user, guided): run `setup`** in the editor. Expected: the permission screen lists only reading Gmail, this spreadsheet and connecting to external services (plus the unverified-app warning, which is expected); afterwards the sheet has `Needs Check` and `Email Link` headers and a hidden `_log` tab. If the permission screen asks for more than that, or the Gmail service fails with only the read-only scope, **stop and tell the user** before changing scopes.
- [ ] **Step 7: Stop** and report the result of steps 5 and 6.

### Task 14: Preview on real emails and tuning

**Files:** Modify only what the results show needs changing (`src/emails.js` search terms, `src/settings.js` thresholds, prompts).

- [ ] **Step 1 (user, guided):** with `PREVIEW` on, run `run` in the editor. Then read the `_log` tab together with the user, in about 10 real applications: were all found, are company and title right, is the matched posting right, are flags sensible, did anything outside applications get through.
- [ ] **Step 2 (user, guided):** confirm the HTTP error assumption in Global Constraints by noting the status Jev and DeepSeek return when a key is wrong (a deliberately wrong key in a preview run is enough); fix `classifyStatus` if either differs.
- [ ] **Step 3:** For each problem, make one small change plus a test where the change is testable, `npm test`, then **Stop** for the user's commit with a message naming the fix. Repeat until the user says the preview results are acceptable. If DeepSeek misses many real postings, tell the user and offer Firecrawl as a separate decision; do not add it unasked.

### Task 15: Go live and README

**Files:** Replace `README.md` (currently a one-line UTF-16 file; read it, then overwrite).

- [ ] **Step 1 (user, guided):** set `PREVIEW` to `false`, run `run` once by hand, and check the new rows, the date format, Needs Check and Email Link, and that existing rows are untouched.
- [ ] **Step 2 (user, guided):** in the Apps Script editor, add a trigger by hand: function `run`, time-driven, day timer. Next day, confirm a run happened and the sheet is still right. If the scheduled run cannot reach the sheet because of the narrow spreadsheet scope, **stop and ask the user** whether to switch to the full spreadsheets scope.
- [ ] **Step 3: Write `README.md`:** what it does; what you need (a Google account, a sheet with the headers in the design, DeepSeek and TypeSafe keys); setup steps from Task 13 steps 5 and 6, plus a copy-and-paste alternative to `clasp` (create each `src/*.js` file in the editor, paste `appsscript.json` via Project Settings > Show manifest); the settings and what they mean; preview mode; the permissions and why; privacy (what is sent to DeepSeek and TypeSafe); never commit keys.
- [ ] **Step 4: Stop** for the user's commit. Suggested message: `Add README with setup instructions`.

## Self-review

- **Spec coverage:** goals 1 to 3 (Tasks 10 to 12, 15); flow and behaviour table (Tasks 10, 11); sheet columns, new columns and setup (Tasks 5, 13); log and preview (Tasks 6, 12, 14); settings and start date (Task 3); permissions (Task 13); testing and preview on real emails (Tasks 1 to 12, 14); README for others (Task 15). Mixed-format old dates are never read or changed.
- **Additions to the spec:** the companion `exists` question and its 0.7 threshold (Task 9); `description not found` flag (Task 11); 600-line cap and 4,000-character body cap (Tasks 4, 7); `Asia/Singapore` time zone (Task 13).
- **Names checked across tasks:** `normalizeName`, `capText`, `safeCellText`, `numberLines`, `selectLines`, `readSettings`, `thresholds`, `parseMessage`, `buildSearchQuery`, `SEARCH_TERMS`, `mapHeaders`, `missingNewHeaders`, `buildRow`, `findDuplicate`, `LOG_HEADERS`, `buildLogRow`, `processedIds`, `fail`, `classifyStatus`, `postJson`, `makeDeepSeek`, `makeJev`, `processEmail`, `runBatch`.
