# Design: status updates from interview, rejection and offer emails

Status: approved by the user on 2026-12-14, including the items marked **(call)**, which the builder proposed.

Builds on `2026-12-01-job-application-logger-design.md`, and replaces two of its rules: "no status updates in this version" and "existing rows are never changed".

## Why

Keep the sheet current without editing it by hand. Today only confirmation emails are logged, so statuses go stale.

## Goals

1. Interview, follow-up, rejection and offer emails update the Status of the matching row.
2. An email about an application that is not in the sheet adds a row with that status.
3. No email is checked twice. Each one costs one Jev call, ever, apart from retries after an API error and preview runs.

Not included: interview dates, calendar events, replying to emails, changes to other tabs.

## Approaches

| Option | Trade-off |
|---|---|
| **One combined check (chosen by the user)** | One search, one Jev call per email, one log. Changes code that already works. |
| A separate job for updates | Leaves working code alone, but emails matching both searches are checked twice. |
| Search only for companies in the sheet | Fewer irrelevant job emails, but misses new companies and pulls in ordinary mail such as DBS bank notices. |

## Flow

```
Gmail search (more phrases) -> drop emails already in _log
for each remaining email:
  1. Jev, one call, two questions:
       is this about a job application the person made?
       which kind: confirmation, interview, rejection, offer, other news
  2. confirmation -> same steps as today
     other news   -> logged, no change
     the rest     -> DeepSeek, one call: company, title and matching sheet rows
                     -> update that row, or add one
  3. record in _log
```

## Kinds and statuses

| Email | Status |
|---|---|
| Interview invitation, online assessment, HireVue, next round | `Pending Interview` (the UBS row already uses it for HireVue) **(call)** |
| Rejection | `Rejected` |
| Offer | `Offer` |
| "Still reviewing", reminders with no new stage | No change, logged only **(call)** |

Status never goes backwards **(call)**: `Applied`, then `Pending Interview`, then `Rejected` or `Offer`. `Rejected` and `Offer` are final, so only the owner changes them. `Interviewed`, which the owner sets by hand, is treated like `Pending Interview` (decided by the user). Any other status the owner typed is replaced only by `Rejected` or `Offer`, and the old text is kept in Needs Check.

## Finding the row

DeepSeek gets the email plus the row number, company and position of each existing row. It returns which rows are the same employer and which one, if any, is the role named. This handles `Govtech` against "Government Technology Agency" without another call **(call)**. The code rejects row numbers it did not send.

| Case | Result |
|---|---|
| Role matches a row | Update it |
| Company has one row and no role is named | Update it |
| Company has several rows and no role is named | Best guess (chosen by the user): the lowest row in the sheet that is not `Rejected` or `Offer`. Flagged. Position is used, not Date Applied, because the sheet mixes date formats. |
| Role is named but matches none of the company's rows | Add a row, flagged as a possible duplicate |
| Role is named, and an open row for the company has a blank Position | Update that row, flagged (added while planning). A row with a blank Position that already has the new status counts too, so a second email about it is skipped (added after review). |
| The matched row is already `Rejected` or `Offer` and the email says otherwise | No status change, noted in Needs Check (added while planning) |
| All the company's rows are final and no role is named | No status change. An interview or offer is noted in Needs Check on the lowest row. |
| Company not in the sheet | Add a row with the new status and a blank Date Applied, flagged `no earlier application found`. The posting is looked up for interviews and offers, not rejections **(call)**. |

Every guess is written in Needs Check with the old status, for example `role not named, guessed this row (was Applied)`, so it can be undone.

## When Jev is unsure

Thresholds stay as they are. About an application: below 0.3 is skipped, 0.3 to 0.8 is flagged. Kind: below 0.8 confidence is applied and flagged with the old status **(call)**.

## Changes to the sheet

- An update writes only Status, Needs Check and Latest Email. Needs Check is added to, never replaced.
- `Latest Email` **(call)** is a new column linking to the email behind the latest status. `setup` adds it, so `setup` must be run once after uploading.
- Before writing, the script checks that the row still holds the same company, position and status, in case rows were moved or edited during the run. If not, the email is retried next run.

## Caching

- `_log` stays the cache. A new outcome, `updated`, counts as handled, as `added` and `skipped` do.
- Emails linked in Latest Email also count as handled, which covers a run cut off before logging.
- **One-time recheck:** old entries with the reason `not a confirmation` are treated as not handled, because some may be rejections or interviews. New skips use different wording, so this happens once.
- Preview runs change only `_log`, and do not count as handled.

## When something fails (added after review)

- A bad key, no balance or a wrong address (401, 402, 403, 404) stops the run, as before.
- Any other API error, including 400, 413 and 422, is about one email: it is logged as `retry` and the run carries on.
- After five failed tries the email is logged as `failed` and never checked again. That run ends with an error, so Google emails the owner.
- A posting page that cannot be loaded never holds up a row: the row is added without a description, flagged.

## Testing

- Node tests with made-up emails for each table above, status order, invalid row numbers, the one-time recheck, and one Jev call per email.
- Then a preview run on real emails before going live. Check the kinds, the matched rows and how many irrelevant emails the new phrases bring in.

## Left to the builder

Phrase list, prompt wording, function layout, and README updates.
