# Status Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The daily run also reads interview, rejection and offer emails and updates the Status of the matching row, or adds a row if there is none.

**Architecture:** The yes/no Jev call becomes one call with two questions (about an application? which kind?). Confirmations take today's path. Interviews, rejections and offers go to one DeepSeek call that matches the email to sheet rows, then pure rules in a new `src/status.js` decide what changes. `_log` remains the cache of finished emails.

**Tech Stack:** JavaScript (Apps Script V8), Node 22 `node:test`, `clasp`, DeepSeek API, TypeSafe Jev HTTP API. Nothing new.

**Spec:** `docs/superpowers/specs/2026-12-14-status-updates-design.md`

## Global Constraints

- Everything in the Global Constraints of `2026-12-02-job-application-logger.md` still applies (top level of `src/` uses `function` and `var` only, the `require`/`module` pattern, plain-text cells, no real emails or keys in the repo), except the rule against changing existing rows.
- An update writes only `Status`, `Needs Check` and `Latest Email`. `Needs Check` is added to, never replaced.
- Status words, exactly: `Applied`, `Pending Interview`, `Rejected`, `Offer`. The last two are final.
- Thresholds do not change: `confirmNo` 0.3 and `confirmYes` 0.8, also used for "about an application" and for kind confidence.
- One Jev call per email to classify it. At most one DeepSeek chat call to match it to a row.
- **Git:** the implementer never commits or pushes. Each task ends with a stop and a suggested message, so the user can commit.
- Do not run `clasp push` before Task 8. The tasks only work together.
- Test command: `npm test`. It must be fully green at the end of every task.

## Review Focus

1. The sheet row has a blank Position (a confirmation that named no role) and the rejection names one. Update that row and flag it, do not add a second. Tested in Task 1.
2. DeepSeek returns row numbers that were not sent, numbers as text, or no JSON. Bad numbers are dropped, never written to. Tested in Task 4.
3. The confirmation and the rejection for one application are handled in the same run. One row, ending as `Rejected`. Tested in Task 6.
4. The owner typed a status as `rejected ` or `REJECTED`. It still counts as final. Tested in Task 1.
5. The owner sorts the sheet during a run. Nothing is written to the wrong row; the email is retried. Tested in Tasks 2 and 6.

---

## Shared shapes

- `ExistingRow` = `{ row: number, company: string, title: string, status: string }` (`status` is new)
- `Kind` = `'confirmation' | 'interview' | 'rejection' | 'offer' | 'other'`
- `Match` = `{ company: string|null, title: string|null, sameCompany: number[], sameRole: number|null }`
- `Fields` gains `latestEmail: string`. `date` may be `''`.
- `Outcome` gains a third form: `{ action: 'update', target: ExistingRow, status: string|null, note: string, reason: string, fields: null, job: Job }`. `status: null` means only the note changes.

## File map

| File | Change |
|---|---|
| `src/status.js` (new) | Pure rules: kind to status, when a status may change, which row an email is about |
| `src/sheet.js` | `Latest Email` column, note joining, row check |
| `src/jev.js` | `classify` replaces `isConfirmation` |
| `src/deepseek.js` | `matchRow` |
| `src/pipeline.js` | Update path in `processEmail`, `update` outcome in `runBatch` |
| `src/log.js` | `updated` counts as handled, one-time recheck |
| `src/emails.js`, `src/main.js` | Phrases, reading statuses and links, writing updates |
| `README.md`, `docs/pipeline.excalidraw` | Describe the new behaviour |

---

### Task 1: Status rules and row choice

**Files:** Create `src/status.js`, `test/status.test.js`. Modify `test/appsscript-globals.test.js` (add `status.js` to the file list and `chooseRow` to the function list).

**Interfaces:**
- Consumes: `normalizeName` (text.js), `findDuplicate` (sheet.js).
- Produces: `statusForKind(kind): string|null`; `isFinalStatus(status): boolean`; `canReplaceStatus(current, wanted): boolean`; `chooseRow(match: Match, rows: ExistingRow[]): { target: ExistingRow|null, flag: string }`.

- [ ] **Step 1: Write the failing tests**
  - `statusForKind`: interview gives `Pending Interview`, rejection `Rejected`, offer `Offer`, confirmation and other `null`.
  - `isFinalStatus`: true for `Rejected`, `Offer`, `rejected `, `REJECTED`; false for `Applied`, `''`, `Pending Interview`.
  - `canReplaceStatus`, as a table:

    | current | wanted | result |
    |---|---|---|
    | `Applied` or `''` | any of the other three | true |
    | `Pending Interview` | `Rejected`, `Offer` | true |
    | `Pending Interview` | `Pending Interview` | false |
    | `Rejected` or `Offer` | anything | false |
    | `Interviewed, pending results` | `Pending Interview` | false |
    | `Interviewed, pending results` | `Rejected`, `Offer` | true |

  - `chooseRow`, with made-up rows:

    | Case | target | flag |
    |---|---|---|
    | `sameRole` is set | that row | `''` |
    | `sameRole` null but company and title equal a row's (by `findDuplicate` exact) | that row | `''` |
    | No company rows | null | `no earlier application found` |
    | No title, one company row | that row | `''` |
    | No title, rows 3 `Pending Interview`, 4 `Applied`, 5 `Rejected` | row 4 | `role not named, guessed this row` |
    | No title, several rows, all final | the lowest (highest row number) | `role not named, guessed this row` |
    | Title named, no match, an open company row has a blank title | the lowest such row | `role not in the sheet, guessed this row` |
    | Title named, no match, no blank titles | null | `possible duplicate of row N`, N being the first company row |

  - Company rows are `match.sameCompany` plus any row whose `normalizeName(company)` equals the match's, so a model miss on an identical name is still caught.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL, `Cannot find module '../src/status.js'`.
- [ ] **Step 3:** Implement the four functions.
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail.
- [ ] **Step 5:** Stop. Suggested message: `feat: add status and row matching rules`

### Task 2: Sheet column, notes and row check

**Files:** Modify `src/sheet.js`, `test/sheet.test.js`.

**Interfaces:**
- Produces: `REQUIRED_HEADERS()` ending `..., 'Needs Check', 'Email Link', 'Latest Email'`; `buildRow` writes `fields.latestEmail`; `addNote(existing: string, note: string): string`; `rowStillMatches(values: any[], map: object, target: ExistingRow): boolean`.

- [ ] **Step 1: Write the failing tests** (and extend the existing header tests and fixtures with `Latest Email`)
  - `missingHeaders` on the owner's current 11 headers gives `['Latest Email']`.
  - `buildRow` puts `latestEmail` in its column, leaves the cell `''` when it is missing, and leaves Date Applied `''` when `date` is `''`.
  - `addNote('', 'a')` is `'a'`; `addNote('a', 'b')` is `'a; b'`; `addNote('a; b', 'b')` is `'a; b'`; `addNote('a', '')` is `'a'`.
  - `rowStillMatches` is true for the same company and position ignoring case and spacing, false if either differs (two BCG rows swapped must give false).
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Compare names with `normalizeName`.
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail.
- [ ] **Step 5:** Stop. Suggested message: `feat: add Latest Email column and note helpers`

### Task 3: Jev classifies an email in one call

**Files:** Modify `src/jev.js`, `test/jev.test.js`.

**Interfaces:**
- Produces: `classify(email): { about: number, kind: Kind, confidence: number }` on the object from `makeJev`. `isConfirmation` stays until Task 5 removes its last use.

- [ ] **Step 1: Write the failing tests**
  - Exactly one HTTP call, with state `{ from, subject, body }` and question keys `['about', 'kind']`; `about.type` is `noul`, `kind.type` is `choice`, and the criteria keys are the five kinds in the order under Shared shapes.
  - A reply of `about` 0.95 and `kind` `rejection` at 0.9 returns `{ about: 0.95, kind: 'rejection', confidence: 0.9 }`.
  - A missing answer, or a kind outside the five, throws with `.kind === 'retryable'`. Status 401 throws `fatal`.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL, `classify is not a function`.
- [ ] **Step 3:** Implement. The wording must say:
  - `about`: is the email about a specific job application this person made, at any stage, or an interview, assessment or offer for a job? No for job alerts, recommendations, newsletters, marketing, and applications that are not for a job (bank, visa, school).
  - `confirmation`: an application was submitted or received. `interview`: invites to an interview, online assessment, HireVue or next round. `rejection`: the person is not going further. `offer`: the job is offered. `other`: anything else, including "still under review", surveys and reminders with no new stage.
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail.
- [ ] **Step 5:** Stop. Suggested message: `feat: classify application emails with one Jev call`

### Task 4: DeepSeek matches an email to sheet rows

**Files:** Modify `src/deepseek.js`, `test/deepseek.test.js`.

**Interfaces:**
- Produces: `matchRow(email, rows: ExistingRow[]): Match` on the object from `makeDeepSeek`.

- [ ] **Step 1: Write the failing tests**
  - One call. The prompt contains the email subject and body, and each row's number, company and title. It does not contain statuses. Rows with a blank company are not sent.
  - `{"company":"Government Technology Agency","title":"TAP","sameCompany":[5],"sameRole":5}` with a `Govtech` row 5 returns that match.
  - Rows 3 and 4 sent, reply `sameCompany: [3, 99, "4"]`, `sameRole: 99` returns `sameCompany: [3]`, `sameRole: null`.
  - `sameRole` that is not in `sameCompany`, or given with a null title, becomes `null`.
  - Text that is not JSON returns `{ company: null, title: null, sameCompany: [], sameRole: null }`.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL, `matchRow is not a function`.
- [ ] **Step 3:** Implement with the existing `chatJson` and `textOrNull`. The prompt asks for the employer and exact job title (null if not clearly stated), every row with the same employer even under another name or abbreviation, and the one row for the role named (null if the email names no role or none fits).
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail.
- [ ] **Step 5:** Stop. Suggested message: `feat: match update emails to sheet rows`

### Task 5: The update path in processEmail

**Files:** Modify `src/pipeline.js`, `src/jev.js` (delete `isConfirmation` and its question), `test/pipeline.test.js`, `test/jev.test.js`.

**Interfaces:**
- Consumes: everything produced by Tasks 1, 3 and 4.
- Produces: `processEmail(email, deps): Outcome`, including the `update` form.

- [ ] **Step 1: Write the failing tests.** Change the fakes from `isConfirmation` to `classify`, defaulting to `{ about: 0.95, kind: 'confirmation', confidence: 0.95 }`, and add a `matchRow` fake.
  - `about` 0.1: skip, reason starts `not about an application`, no further calls.
  - Kind `other`: skip, reason starts `no status change`, no further calls.
  - A confirmation behaves as today. `about` or `confidence` below 0.8 gives the flag `unsure this is an application confirmation`.
  - Rejection, role matched on row 4 (`Applied`): `action: 'update'`, `target.row` 4, `status: 'Rejected'`, `note: ''`, reason `row 4: Applied -> Rejected`. Neither `extractJob` nor `search` runs.
  - Guessed row: note is `role not named, guessed this row (was Applied)`.
  - Unsure: `about` 0.5 adds `unsure this is about an application`; `confidence` 0.6 adds `unsure this is a rejection` (or `an interview`, `an offer`). Flags are joined with `; ` and the old status comes once, at the end.
  - Row already has that status: skip, reason `row 4 is already Rejected`.
  - Target is final and the email says something else: update with `status: null`, note `interview email arrived but status is Rejected`. Exception: a rejection that named no role is a skip.
  - `Interviewed, pending results` and an interview email: skip, reason `row 4 keeps its status`.
  - No target, interview: posting is looked up, then an `add` with `date: ''`, `status: 'Pending Interview'`, `emailLink: ''`, `latestEmail: email.link` and the flag from `chooseRow`.
  - No target, rejection: the same with `Rejected`, no `search` call, empty URL and description.
  - No target and a missing company or title: also flagged `company missing` or `title missing`, no `search`.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Move the search-to-description steps into `findPosting(job, deps, flags): { url, description }`, shared by both paths, and put the new path in `processUpdate(email, verdict, deps): Outcome`.
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail. `grep -rn isConfirmation src test` prints nothing.
- [ ] **Step 5:** Stop. Suggested message: `feat: decide status updates from interview, rejection and offer emails`

### Task 6: Apply updates in a run, and the cache

**Files:** Modify `src/pipeline.js`, `src/log.js`, `test/pipeline.test.js`, `test/log.test.js`.

**Interfaces:**
- Consumes: the `update` outcome.
- Produces: `runBatch` takes a new argument `updateRow(target: ExistingRow, change: { status: string|null, note: string, link: string }): void`, which throws a `retryable` error if the row has moved. The summary gains `updated: number`. The log outcome for an update is `updated`.

- [ ] **Step 1: Write the failing tests** (existing summary and `existingRows` assertions gain `updated` and `status`)
  - An update calls `updateRow` once, then logs `updated` with the outcome's reason; `writeRow` is not called.
  - In preview `updateRow` is not called, but the log entry is written.
  - In both modes the row's `status` in `existingRows` is the new one afterwards, and stays as it was when the outcome's `status` is `null`.
  - A confirmation and then a rejection for the same new application in one run: one `writeRow`, one `updateRow` on that row, summary `{ added: 1, updated: 1, skipped: 0, retried: 0, stoppedEarly: false }`.
  - `updateRow` throwing `retryable`: logged as `retry`, `existingRows` unchanged, the next email still runs.
  - `processedIds`: a real `updated` entry counts. A `skipped` entry whose reason starts `not a confirmation` does not. The same ID with a later `skipped` entry reading `not about an application` does.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Change `existingRows` only after `updateRow` has succeeded.
- [ ] **Step 4:** Run `npm test`. Expected: 0 fail.
- [ ] **Step 5:** Stop. Suggested message: `feat: apply status updates and recheck old skips once`

### Task 7: Phrases, Google wiring and docs

**Files:** Modify `src/emails.js`, `test/emails.test.js`, `src/main.js`, `README.md`, `docs/pipeline.excalidraw`.

**Interfaces:**
- Consumes: `addNote`, `rowStillMatches`, `runBatch`'s `updateRow`, `fail` (http.js).

- [ ] **Step 1: Write the failing tests** in the style of the existing phrase test. `SEARCH_TERMS` must match each of these: `Invitation to interview at Acme`, `We would like to invite you for an interview`, `Complete your online assessment`, `Your HireVue is ready`, `You have reached the next round`, `We will not be moving forward`, `We have decided to proceed with other candidates`, `We regret to inform you`, `You have not been successful`, `We are pleased to offer you the role`, `Your offer letter`. The full query stays at or under 1,500 characters (a guard; Gmail's real limit is not known, so Task 8 checks it live).
- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3:** Add the phrases. The existing test that no phrase is covered by a shorter one must still pass.
- [ ] **Step 4: Wire `src/main.js`** (no unit tests, as before)
  - `readExistingRows` also reads `Status`.
  - `readEmailLinks` returns the links from both `Email Link` and `Latest Email`.
  - `applyUpdate(sheet, map, target, change)`: read the row; if `rowStillMatches` is false, throw `fail('retryable', 'row N changed during the run')`; write `Status` only if `change.status` is set, `Needs Check` through `addNote` and `safeCellText` only if there is a note, and `Latest Email`. Write those single cells, never the whole row.
  - Pass it to `runBatch` as `updateRow`.
- [ ] **Step 5: Update `README.md`:** the intro sentence, How it works (one check, then add or update), "Existing rows and columns are not touched" (now only those three cells change), the column list in step 5 of Set up, the new Needs Check texts, and a note for existing users to run `setup` once.
- [ ] **Step 6: Update `docs/pipeline.excalidraw`** with the classify step and the update branch. The picture in the README is an upload on GitHub, so tell the user to export and replace it.
- [ ] **Step 7:** Run `npm test`. Expected: 0 fail. Check that the `.excalidraw` file parses as JSON.
- [ ] **Step 8:** Stop. Suggested message: `feat: update statuses from interview, rejection and offer emails`

### Task 8: Preview on real emails, then go live (with the user)

- [ ] **Step 1 (user):** Set `PREVIEW` to `true`, run `clasp push`, then run `setup`. Expected: `Added columns: Latest Email`.
- [ ] **Step 2 (user):** Run `run`. Expected: it finishes with no Gmail query error, and `_log` has new preview rows. A run takes 50 emails at most and preview results are not remembered, so a preview shows only the oldest 50.
- [ ] **Step 3:** Go through the preview rows together: kinds, matched rows, and how many irrelevant emails each phrase brought in. Adjust phrases or wording with a test for each change.
- [ ] **Step 4 (user):** Set `PREVIEW` to `false` and run `run` until the summary shows nothing left to do. Check the changed rows, and that Comments, Salary and Date Applied are as they were.
- [ ] **Step 5 (user):** Run it once more. Expected: `added`, `updated` and `skipped` are all 0, which shows that finished emails are not rechecked.
