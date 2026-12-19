# Posting Link From Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a confirmation email links to the posting of the job applied for, use that link for the URL column and the description, instead of searching the web.

**Architecture:** `parseMessage` collects and cleans the email's links, numbers them, and puts `[link N]` markers in the body. The existing `extract-job` DeepSeek call also returns the number of the posting link. In a confirmation, a known link goes straight to page reading; otherwise today's search and pick run unchanged.

**Tech Stack:** JavaScript (Apps Script V8), Node 22 `node:test`, `clasp`, DeepSeek chat and fetch APIs, Langfuse tracing from `src/trace.js`. Nothing new.

**Spec:** `docs/superpowers/specs/2026-12-19-posting-link-from-email-design.md`

## Global Constraints

- Everything in the Global Constraints of `2026-12-02-job-application-logger.md` still applies: top level of `src/` uses `function` and `var` only, the `require`/`module.exports` pattern, no real emails or keys in the repo, no top-level function name that another `src/` file already declares.
- No new model call. `extract-job` stays one DeepSeek call per attempt.
- A link never reaches the sheet, a model or Langfuse before it is cleaned.
- At most 40 links per email. Body limit stays 4,000 characters, applied after the markers are put in.
- Marker text is exactly `[link N]`, N counting from 1.
- **Git:** the implementer never commits or pushes; each task ends with a suggested message. Ask the user before `clasp push`.
- README and spec change in the same task as the code they describe.
- Test command: `npm test`, fully green at the end of every task.

## Review Focus

1. A LinkedIn email: the applied job's "View job" link comes first, then several "View similar jobs" links. Only link 1 is offered as the applied job's, and DeepSeek naming link 2 is still accepted by code (the model's call), so the prompt must say plainly that similar jobs do not count. Tested in Task 2 (the prompt names "similar jobs") and Task 1 (markers keep "View job: [link 1]" next to the title).
2. A link whose query holds `otpToken`, `midSig`, `trackingId` or `utm_source`. None of those survive into `links` or the body. Tested in Task 1.
3. A site whose posting link needs its query, such as `https://jobs.example/apply?jobId=123`. The query is kept. Tested in Task 1.
4. The model names a link number it was not sent (`0`, `41`, `"1"`, `1.5`). No URL is used and the search runs. Tested in Task 2 and Task 3.
5. The email names the link but not the title. The link is still used and the page read; no search. Tested in Task 3.

---

## Shared shapes

- `Email` gains `links: string[]`: cleaned URLs, link N is `links[N - 1]`.
- `Job` from `extractJob` gains `postingUrl: string | null`.
- `find-posting` span output gains `source: 'email' | 'search'`; trace metadata gains `posting_source` with the same values.

### Task 1: Collect, clean and number links in `parseMessage`

**Files:**
- Modify: `src/emails.js` (`parseMessage`, `htmlToText`), `test/emails.test.js`

**Interfaces:**
- Produces: `cleanLink(url: string) => string | null` (null for anything not `http(s)`), and `parseMessage(...)` returning `links` with `[link N]` markers in `body`.

- [ ] **Step 1: Write the failing tests** in `test/emails.test.js`:
  - `cleanLink removes secret and tracking parameters`: `https://jobs.example/apply?jobId=123&utm_source=mail&otpToken=abc&midSig=x&trackingId=y&refId=z&trk=t` → `https://jobs.example/apply?jobId=123`.
  - `cleanLink shortens LinkedIn job links`: `https://www.linkedin.com/comm/jobs/view/4494320594/?trackingId=S6&otpToken=YT` → `https://www.linkedin.com/jobs/view/4494320594/`; same for `https://sg.linkedin.com/jobs/view/data-scientist-at-xiaomi-technology-4494320594?position=60` → `https://www.linkedin.com/jobs/view/4494320594/`.
  - `cleanLink returns null for mailto, tel and text that is not a URL`.
  - `parseMessage numbers the links of a plain-text email and marks where they were`: body `DATA SCIENTIST\nXiaomi Technology\nView job: https://www.linkedin.com/comm/jobs/view/4494320594/?otpToken=YT\nView similar jobs\nView job: https://www.linkedin.com/comm/jobs/view/4499154873/?otpToken=YT` → `links` = the two cleaned LinkedIn links, body contains `View job: [link 1]` and `View job: [link 2]` and does not contain `otpToken` or `http`.
  - `parseMessage keeps one number for a repeated link`.
  - `parseMessage takes links from the buttons of an HTML-only email`: `<p>Thanks</p><a href="https://jobs.example/apply?jobId=9&amp;utm_source=x">View job</a><a href="mailto:hr@acme.example">Email us</a>` → `links` = `['https://jobs.example/apply?jobId=9']`, body `Thanks View job [link 1] Email us`.
  - `parseMessage keeps at most 40 links`: 45 distinct links → `links.length` 40; the body has no URL text and no `[link 41]`.
  - `parseMessage gives an empty list when there are no links`.
  - `parseMessage cuts the body to 4,000 characters after the links are replaced`: a plain body of 3,900 `x` then one 1,000-character link → body length 3,900 + `[link 1]` length + 1, `links.length` 1.
  - Existing tests stay green unchanged (the HTML test has no links).

- [ ] **Step 2: Run `npm test`** — the new tests fail (`cleanLink is not a function`, `links` undefined).

- [ ] **Step 3: Implement.**
  - Plain text: URLs match `https?:\/\/[^\s<>"'\]]+`, with trailing `.,;:)` trimmed back into the text.
  - HTML: before tags are stripped, each `<a ...href="...">text</a>` with an `http(s)` href (after `&amp;` is decoded) becomes `text [link N]`.
  - Secret or tracking parameter names (case-insensitive): any containing `token`, `sig`, `auth`, `session`, `otp`, `key` or `password`; any starting `utm_` or `trk`; and `trackingId`, `refId`, `lipi`, `eid`.
  - LinkedIn: any host ending `linkedin.com` with `/jobs/view/` and a run of digits (the last run of 6 or more digits in the path) becomes `https://www.linkedin.com/jobs/view/<digits>/`.
  - Numbering compares cleaned links. A link past the 40th, or one that cleans to null, is removed from the text without a marker.

- [ ] **Step 4: Run `npm test`** — all green.

- [ ] **Step 5: Stop.** Suggested message: `feat: collect and clean the links in each email`

### Task 2: `extract-job` also picks the posting link

**Files:**
- Modify: `src/deepseek.js` (`EXTRACT_PROMPT`, `extractJob`), `test/deepseek.test.js`

**Interfaces:**
- Consumes: `Email.links` (Task 1).
- Produces: `extractJob(email) => { company, title, postingUrl }`.

- [ ] **Step 1: Write the failing tests** in `test/deepseek.test.js` (the shared `email` fixture gets `links: []` where a test needs links, set per test):
  - `extractJob sends the numbered links and returns the one the model picks`: email with `links: ['https://www.linkedin.com/jobs/view/4494320594/', 'https://www.linkedin.com/jobs/view/4499154873/']`, reply `{"company":"Xiaomi Technology","title":"DATA SCIENTIST","postingLink":1}` → `postingUrl` = the first link; the user message contains `1: https://www.linkedin.com/jobs/view/4494320594/` and `2: https://www.linkedin.com/jobs/view/4499154873/`; the system prompt contains `postingLink` and `similar`.
  - `extractJob ignores a link number it did not send`: replies with `postingLink` of `0`, `3`, `"1"`, `1.5` → `postingUrl` null each time.
  - `extractJob gives no postingUrl when the email has no links, and says so in the message`: `links: []` → user message contains `Links: (none)`; reply with `postingLink: 1` → `postingUrl` null.
  - `extractJob still works for an email object without links` (older callers): no `links` field → `postingUrl` null, no crash.
  - Existing extractJob tests stay green; their deep-equal expectations gain `postingUrl: null`.

- [ ] **Step 2: Run `npm test`** — new tests fail.

- [ ] **Step 3: Implement.** Prompt addition: reply also has `"postingLink"`: the number of the link that opens the posting or application page for the job this person applied to; `null` if none. Links to other jobs, "similar jobs" or recommendations, the company home page, unsubscribe, privacy or help links do not count. The user message is the email text, then `Links:` and one `N: url` line each (or `(none)`). Accept only `Number.isInteger(n) && n >= 1 && n <= links.length`.

- [ ] **Step 4: Run `npm test`** — all green.

- [ ] **Step 5: Stop.** Suggested message: `feat: let extract-job pick the posting link from the email`

### Task 3: Use the email's link instead of searching, and document it

**Files:**
- Modify: `src/pipeline.js` (`processConfirmation`, `findPosting`, `searchPosting`, new `readPosting`), `test/pipeline.test.js`, `README.md`, spec if anything changes

**Interfaces:**
- Consumes: `Job.postingUrl` (Task 2), `deps.tracer` (`observe`, `setTraceMetadata`).
- Produces: `readPosting(url, deps, flags) => { url, description, unreadable: boolean, noDescription: boolean }` (fetch the page, pick the lines; flags `page could not be read` / `description not found` as today). The email-link path uses `noDescription` to fall back to the search instead of flagging `description not found`.

- [ ] **Step 1: Write the failing tests** in `test/pipeline.test.js`:
  - `a confirmation with a posting link reads that page and does not search`: `extractJob` returns `{ company: 'Acme', title: 'Data Engineer', postingUrl: 'https://jobs.example/acme/7' }` → calls are `classify, extractJob, fetchPage:https://jobs.example/acme/7, pickDescriptionLines` (no `search:`, no `pickPosting`); row `url` is that link, description from the page, no Needs Check.
  - `a posting link whose page cannot be read keeps the link and flags it`: `fetchPage` returns null → row url kept, Needs Check `page could not be read`, no search.
  - `a posting link whose page has no job description falls back to the search`: `pickDescriptionLines` returns null for the email link's page → then `search:`, `pickPosting`, a second `fetchPage` of the search result and `pickDescriptionLines` run; the row has the search result's URL and description; Needs Check includes `email link was not a job posting`, and `find-posting` output `source` is `'search'`.
  - `a posting link is used even when the title is missing`: `{ company: 'Acme', title: null, postingUrl: … }` → row url is the link, the page is read, flags include `title missing`, no search.
  - `an exact duplicate is still skipped before any page is read`, with a postingUrl.
  - `find-posting records the source`: with a recording tracer, output `source: 'email'` for a link and `'search'` without; and the trace metadata event `{ posting_source: 'email' }` / `'search'`.
  - Existing tests (no `postingUrl`) keep today's calls exactly.

- [ ] **Step 2: Run `npm test`** — new tests fail.

- [ ] **Step 3: Implement.** `findPosting` runs `job.postingUrl ? readPosting(job.postingUrl, …) : searchPosting(…)` inside the existing `find-posting` span, and sets `posting_source`. `searchPosting` ends by calling `readPosting` for the URL it picked. In the missing-details branch of `processConfirmation`, a row with a `postingUrl` gets `findPosting` too (it needs no company or title); without one, nothing changes.

- [ ] **Step 4: Update `README.md`:**
  - "How it works", confirmation step 3: if the email links to the posting (as LinkedIn's "View job" does), that link is used and its page read; otherwise DeepSeek searches, Jev picks, DeepSeek reads.
  - Observability: `find-posting` shows `source`, and traces can be filtered by `posting_source`.
  - Needs Check: `company missing`, `title missing` now reads "The email did not say. Without a link in the email, no search was done."
  - Good to know: links in emails are cleaned of sign-in and tracking codes before anything sees them.
  - Needs Check table: new row `email link was not a job posting` — "The email's link had no job description (likely a company site or portal), so the posting was searched for instead".

- [ ] **Step 5: Run `npm test`** — all green.

- [ ] **Step 6: Stop.** Suggested message: `feat: use the posting link from the email instead of searching`

### Task 4: Push and check (with the user)

- [ ] **Step 1:** Ask the user before `clasp push`; push after their yes.
- [ ] **Step 2:** After the next LinkedIn confirmation, fetch its trace (`npx @langfuse/cli@1.6.0 api observations list --trace-id …`): `posting_source` is `email`, no `search-postings`, and the URL in the row is the cleaned link. Report what it shows.
