# Design: take the posting link from the email

Status: approved by the user on 2026-12-19, including the items marked **(call)**, which the builder proposed.

## Why

The web search often fails to settle on the posting even when it finds it. In the Xiaomi trace (2026-12-16), DeepSeek's search returned the right LinkedIn posting, but there were six Xiaomi "Data Scientist" postings, and Jev's best guess (32%, below the 80% bar) was another company's job with the same title. The row went in with no link. The confirmation email itself had the exact link ("View job: …/jobs/view/4494320594"). Where the email has the link, use it.

## Goals

1. When a confirmation email links to the posting of the job applied for, that link goes in the URL column, and the description is read from it. No web search, no Jev pick.
2. Links to other jobs in the same email ("View similar jobs") are never used.
3. Sign-in and tracking tokens in links (such as LinkedIn's `otpToken`) never reach the sheet, DeepSeek, Jev or Langfuse.
4. No extra model call: the existing `extract-job` DeepSeek call also picks the link.
5. Emails without such a link work exactly as today.

Non-goals: browser history; links in interview, rejection or offer emails (they go through `match-row`) **(call)**; reading pages that need a sign-in. Note: `classify-email` and `match-row` now see `[link N]` markers instead of the raw links, so a hint in a link's address (such as `hirevue.com`) is no longer visible to them.

## Approaches

| Option | Trade-off |
|---|---|
| **A. DeepSeek picks the link in `extract-job` (chosen by the user)** | No extra call, any site. A model's judgment, so it could rarely pick a "similar job" link. |
| B. Rules per site (e.g. LinkedIn's "View job" under the title) | Exact where a rule exists; every other site needs its own rule. |
| C. Jev picks among the links, as its own call | Gives a confidence threshold; one more paid call, and Jev was unsure between near-identical options. |

## How it works

**Reading the email (`emails.js`).** `parseMessage` collects the links of the email and gives the email a new field `links`: the cleaned links, numbered from 1. In the body text, each link is replaced by a marker `[link N]`, so the model sees where it sat ("View job: [link 1]") **(call)**. This also stops long tracking links from eating the 4,000-character body limit.
- From a plain-text body: every `http(s)://` address in the text.
- From an HTML-only body: the `href` of every `<a>` tag, placed as `[link N]` where the link text was. Today these links are lost **(call)**.
- Left out: `mailto:`, `tel:`, images, and duplicates (a repeated link keeps its first number). At most 40 links are kept **(call)**.

**Cleaning a link** **(call)**, before it is numbered:
- Query parameters that look like secrets or tracking are removed: names containing `token`, `sig`, `auth`, `session`, `otp`, `key`, `password`, and tracking names such as `utm_*`, `trk*`, `trackingId`, `refId`, `lipi`, `midToken`, `eid`.
- LinkedIn job links become their plain form: `https://www.linkedin.com/jobs/view/<id>/`.
- Everything else is kept as it is, because some job sites need their query (such as `?jobId=`). A fragment is kept too (some sites route by `#/jobs/1`), unless it reads like a query (`#token=…`): then it is cleaned the same way.
- Entities in an HTML `href` (`&amp;`, `&#38;`, `&#x26;`) are decoded before cleaning, so a secret after them is still found.
- In plain text, a line right after a link that is one word containing `=` is taken as the wrapped tail of that link and dropped.
- Known limits: click-tracking redirect links keep their nested target as it is, and secrets in a link's path are not detected.

**Picking the link (`deepseek.js`, `extract-job`).** The prompt asks for one more field, `postingLink`: the number of the link that opens the posting (or application page) for this exact job, or `null`. Links to other or similar jobs, the company home page, unsubscribe and help links do not count. The code keeps the number only if it is a whole number of a link it sent; `extractJob` then returns `{ company, title, postingUrl }`.

**Using it (`pipeline.js`).** In a confirmation, after the duplicate check:
- With `postingUrl`: the page is read (`fetch-posting-page`) and the description picked (`pick-description-lines`). No search, no Jev pick.
  - Description found: the link and description go in the row.
  - The page has no job description: the link may be a company site or application portal (the user's concern, added 2026-12-19), or a sign-in page in front of the right posting. Today's search and pick run (when there is a company and title). If the search finds a posting, it is used and Needs Check gets `email link was not a job posting`. Otherwise the email's link is kept, flagged `email link page had no job description` (changed after review: dropping it lost the right link in the Xiaomi case if LinkedIn showed a sign-in page).
  - The page cannot be read (such as LinkedIn's sign-in wall): the link stays and Needs Check says `page could not be read`.
- Without it: today's search and pick, unchanged.

**Tracing.** The `find-posting` span gets `source: "email"` or `"search"` in its output, and the trace gets metadata `posting_source`, so Langfuse can show how often each path is used **(call)**.

## Constraints

- Apps Script rules as before: top level `function`/`var` only, no new top-level name clashes, `npm test` green.
- README and this spec change with the code (the user's standing rule).

## Checking it works

- Tests with the real LinkedIn layout (applied job first, then "View similar jobs"), an HTML-only email with a "View job" button, an email with no posting link, a link with `otpToken`, and a model reply naming a link number it was not sent.
- After the push, the next LinkedIn confirmation in Langfuse shows `posting_source: email` and no search.

## Left to the builder

The exact regexes, prompt wording, and test layout.
