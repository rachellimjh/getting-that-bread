# Design: job application logger

Status: approved by the user on 2026-12-02, including the items marked **(proposed)**.

Update 2026-12-14: status updates from interview, rejection and offer emails are being designed in `2026-12-14-status-updates-design.md`. Once built, that design replaces the rules below against updating statuses and changing existing rows.

## Why

Log job applications into an existing Google Sheet without typing them in. Application confirmation emails in Gmail are the trigger.

## Goals

1. For each confirmation email, add one row to the existing sheet tab, with the job description found on the web.
2. Run by itself once a day, with the owner's computer off.
3. Never guess silently: anything uncertain is flagged on the row.

Secondary: someone else can set up their own copy by following the README.

## Not in this version

- Updating statuses from rejection, interview or assessment emails.
- Resume tailoring.
- Firecrawl.
- A one-click installer, or any shared or hosted service.

## Constraints

- Only the owner can edit the sheet. The script is bound to it.
- Build in small steps, each one an atomic commit. The user makes every commit and push.
- No API keys, script or sheet IDs, or real emails in the repo.

## Approaches considered

| Decision | Chosen | Other option | Why |
|---|---|---|---|
| Where it runs | Google Apps Script | A script on the owner's computer | Runs unattended with less sign-in setup. Harder to debug, 6 minutes per run. |
| Web search and page reading | DeepSeek Search and Fetch APIs | Firecrawl | Owner's plan, low cost. Revisit if it misses real postings. |
| Judgments | Jev for two checks | DeepSeek model alone | Probabilities allow a flagging threshold. Costs a second key. |
| Language **(proposed)** | Plain JavaScript | TypeScript | No build step. Fewer automatic checks, so tests matter. |

## Flow

```
daily run
  Gmail search for likely application emails, not yet processed
  for each email:
    1. Jev: is this a confirmation that the user applied for a job?
    2. DeepSeek model: company and job title
    3. duplicate check against the sheet
    4. DeepSeek Search: company + title
    5. Jev: which result is this job posting, or none?
    6. DeepSeek Fetch: read that page, keep the job description
    7. add the row and record the email as processed
```

## Sheet

Target tab: `26/27 grad apps` (confirmed by the user). Other tabs, including `Grad Apps (Auto logged)`, are never touched.

The script finds columns by the header names in row 1. Existing headers were checked on 2026-12-01.

| Column | Value |
|---|---|
| Date Applied | Date the email arrived, as a real date value shown as d/m/yyyy |
| URL | Matched posting, else blank |
| Position | Job title from the email |
| Company | Company from the email |
| Job Description | Text copied from the posting, at most 5,000 characters |
| Status | `Applied` |
| Salary | Left empty |
| Resume points used | Left empty |
| Comments | Left empty, for the owner's notes |
| Needs Check **(new, proposed)** | Blank, or the reasons the row needs a look |
| Email Link **(new, proposed)** | Link to the confirmation email in Gmail |

The setup step creates the tab named in `TAB_NAME` if it does not exist, and adds any missing required header after the last existing one (a new tab gets all eight, in the order above). It never changes what is already there, so it is safe to run again. If a header is still missing when a run starts, the run stops with a clear error that points at setup. Existing rows are never changed, including older dates that are formatted differently. New rows go after the last filled row.

All text from emails and web pages is stored as plain text, never as a formula.

## Behaviour when unsure **(proposed)**

"Flagged" means the reason is written in Needs Check.

| Case | Result |
|---|---|
| Jev is confident it is not a confirmation | No row; recorded in the log |
| Jev is unsure it is a confirmation | Row added and flagged |
| Company or title missing from the email | Row with what is known, flagged; no search |
| Title missing and the company is already in the sheet | Same row, also flagged `company already in the sheet (row N)`; never skipped, since a duplicate cannot be ruled in or out |
| No matching posting, or Jev unsure of the match | Row without URL and description, flagged |
| Page cannot be read | Row with URL, no description, flagged |
| Same company and title already in the sheet (ignoring case and spacing) | No row; recorded in the log |
| Same company already in the sheet under a different title (for example `FDE` and `Forward Deployed Engineer`) | Row added, flagged as a possible duplicate of that row |
| Temporary API error (timeout, 429, server error) | Not recorded as processed; retried next run |
| Bad key or no balance | Run stops with an error, so Google emails a failure notice |

Starting thresholds: confirmation at 0.8 or higher is confident, below 0.3 is a confident no. The match threshold starts at 0.8 confidence. Tune both on real emails.

## Parts

- **Gmail:** Gmail API advanced service. Search terms (phrases and applicant-tracking sender domains) are a list in the code.
- **DeepSeek model** (`deepseek-flash`): returns company and title as JSON. For the description, it returns the first and last line numbers of the description within the fetched page, and code copies those lines, so the text is never rewritten.
- **DeepSeek Search and Fetch:** `POST https://api.deepseek.com/v1/tools/search` (query at most 128 characters) and `.../v1/tools/fetch`. Docs: https://api-docs.deepseek.com/guides/search/
- **Jev** (`jev-1.14.0`): a yes/no question for step 1 and a choice with a "none" option for step 5. Docs: https://docs.typesafe.ai/llms.txt
- **Log:** a hidden `_log` tab holding message ID, date, subject, company, title, URL, outcome and reason. It is also the list of processed emails.

## Settings

Stored in Apps Script project settings (Script Properties): `DEEPSEEK_API_KEY`, `TYPESAFE_API_KEY`, `TAB_NAME`, `START_DATE`, `PREVIEW`.

- `START_DATE` **(proposed)**: emails before it are ignored. Set it earlier to log past applications; duplicates are skipped.
- `PREVIEW`: when on, results go only to the log and the sheet tab is untouched. Those log entries are marked as preview and do not count as processed.

A run stops starting new emails before the 6-minute limit; the next run continues.

## Permissions

- Read Gmail only (`gmail.readonly`).
- This spreadsheet only (`spreadsheets.currentonly`).
- Call external services (`script.external_request`).

The daily trigger is added by hand in the editor, so the script needs no permission to manage triggers. That these narrow scopes work together is not yet proven: confirm it in the first build step.

Only the text needed for each judgment is sent to DeepSeek and TypeSafe, with email bodies shortened.

## Testing

- Logic is kept in plain functions, tested on the computer with Node's test runner using made-up emails and pages.
- Before switching on the daily run: preview mode on about 10 real applications. Check which confirmations were found, whether company and title are right, and whether the posting is the right one.

## Left to the builder

File layout, prompt wording, search term list, retry details, and how files are uploaded (copy and paste, or `clasp`), documented in the README.
