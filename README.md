# getting-that-bread <img width="70" height="65" alt="image" src="https://github.com/user-attachments/assets/fe143ef9-77c3-4899-9a3f-6a57b2703115" /><img width="75" height="70" alt="image" src="https://github.com/user-attachments/assets/2fff54b3-808d-4aa4-9e5c-bc67adc1fee1" />

> *(human-written intro before the AI-generated docs take over)*  
> **tldr:** my side project that helps me log my job applications automatically to a particular tab in google sheets

Once a day it reads the job application emails in your Gmail. For each "thanks for applying" email it finds the job posting on the web and adds a row with the job description. When an interview, rejection or offer arrives, it updates the status of that row. It runs inside **Google Apps Script**, attached to your own sheet, so there is nothing to host.

<img width="2560" height="2356" alt="image" src="https://github.com/user-attachments/assets/b6efb530-04f2-42cb-b69e-beb708b0e13f" />

## How it works

Jev (TypeSafe) reads each email once and says what it is. Newsletters, job alerts and news that changes nothing, such as "still under review", are skipped.

For a **confirmation**:

1. A DeepSeek model reads the company and job title, and which link in the email (if any) opens the posting, such as LinkedIn's "View job". Links to similar jobs don't count.
2. If that company and title are already in the sheet, the email is skipped.
3. If the email links to the posting, DeepSeek reads that page and picks out the description. Otherwise, or if that page turns out to have no job description (a company site or portal), DeepSeek searches for the posting, Jev picks the right result, and DeepSeek reads it.
4. A row is added with the status `Applied`.

For an **interview, rejection or offer**:

1. A DeepSeek model reads the company and job title and finds the matching row, even if the company goes by another name there.
2. Its status becomes `Pending Interview` (also for online assessments and HireVue), `Rejected` or `Offer`.
3. If the email names no role and the company has several rows, the lowest row that is still open is updated as a best guess.
4. If there is no matching row, one is added with that status and no Date Applied.

Anything uncertain goes in **Needs Check**, with the old status, so you can undo it.

Statuses only move forward. `Interviewed` is treated like `Pending Interview`: another interview email leaves it alone. `Rejected` and `Offer` are never changed by the script, and a status in your own words is replaced only by one of those two, with your wording kept in Needs Check. In existing rows only Status, Needs Check and Latest Email are ever written.

## Tech stack

![DeepSeek](https://img.shields.io/badge/DeepSeek-4D6BFE?style=for-the-badge&logo=deepseek&logoColor=white)
![TypeSafe Jev](https://img.shields.io/badge/TypeSafe%20Jev-111827?style=for-the-badge&logo=data%3Aimage%2Fpng%3Bbase64%2CiVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAP1BMVEXjULkAAAAVFhXyVcRlLVWHNnDvUbLmUbv%2FAP%2FmUbuxQpHpOq%2F%2FbvlFJDt%2FAH%2BfPYMAAAAAAAAAAAAAAAAAAADqjnzDAAAAEHRSTlP9AP%2F%2B%2F%2F8WnAFk%2FwQC%2FwL%2FyIkoWgAAAsBJREFUeNqtl4uarCAIgCkKzWp6%2F7c9ZOEVrZ057n77TTv5g4BcYKiWXfkP0GIM3MuYhSz%2Fc7X121Bt3%2FjFhfciogD8R7Pwu5t9AhD%2FLunmFLLwt1sXwALIQL1bGGDIq9gC8ANLh85iLeo9ifrU3%2B4RrASpAAtP4uUgywC2BnzsYFBVWlFisJ8SYO2q7EeYJgWBZrU2B1hQ988jr1klyCkuAJCiP4sf%2FVKU4FMQJIC13o8wj2HNVWgwYY0AGpZ6%2Fz4ma6%2BUYF%2BQADZWRxfv%2BBCTu5SoDEE%2BrOE0QOksdHL2E3DbojbRdpoB6gOI8RwKwHujdoU%2FBHAEUEM8CABAA%2FAhOJ6Af1IPJOLPB687NgDsCd7%2BySyYiRdHztjQgO34gTWzAE5RvAuO3A8dwFbgiFxTF5zmmhCTozihqBdt4ztMCCWAP4SjhIBWrzYVJoyAaMnMLooZ8yTUAchjfgYCqi5wBGRH0JUgKKIwB4zjcaR3ajyw9AOYJsAF0f4%2BXV6dSiN0AHdCCoGk5Sc0ShKLwe%2BTwh5C2XPmfuLOAeVlOh%2FfAby20w%2BA6xbs7ktAzKbzV4A7ZsSJ3wEctwPue8AVsncQPwHqQPoLoIpEuNMYlyI8knrQAZQ1SeReN2GHkFwBNcACVDcQiRuv%2FYcYtrYBgdLVSArITCGuzQBnQlH7Eq%2BEf1X0mWKhLisDqY69s6hYJFbrHMBJ1W5qZ3UDgk9CmZmzMrbaorBkgFuqZMI7RrAoLJ%2BqOQiAOU2DWdFMS9ugm7FMxFpxuIorN4gETYDriD%2FLu9UajAjoiY8NBhcnxRFJZ9UQj2cYtposSAwYLhW2mqxem8eJdXpu8140mtBvNH9vdX9utn9v95sDhzqDaAPHNfLgm5EH9JHnGrrM89AFraHrP4x9vw%2BePqwfRl96M3yDPnyvb4ZvGf9tOf5DY%2Fz%2FBzhaF%2F6Nr7JoAAAAAElFTkSuQmCC)
![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-4285F4?style=for-the-badge&logo=googleappsscript&logoColor=white)
![Langfuse](https://img.shields.io/badge/Langfuse-0A0A0A?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB3aWR0aD0iNTEyIiBoZWlnaHQ9IjUxMiIgdmlld0JveD0iMCAwIDUxMiA1MTIiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI%2BCjxwYXRoIGQ9Ik0yNTQuNzUgMzAyLjI1TDI4NS4yNSAzMjYuNzVDMjg1LjI1IDMyNi43NSAzMDguNTg3IDMwOS40MTggMzI1Ljc1IDMwNi44NzVDMzQzLjc1IDMwNC4yMDggMzYyLjk1NCAzMTQuMjQ0IDM4MC43NSAzMjYuMjA4QzQwNy42MjkgMzQ0LjI3OSA0MzAuMjUgMzY3LjIwOCA0MzAuMjUgMzY3LjIwOEw0NTYuNzUgMzQxLjIwOEM0NTYuNzUgMzQxLjIwOCAzODMuNjg2IDI2Mi4wNDcgMzI1Ljc1IDI2OS4yMDhDMjg3Ljc1IDI3My45MDUgMjU0Ljc1IDMwMi4yNSAyNTQuNzUgMzAyLjI1WiIgZmlsbD0iI0ZGNUQ1RiIvPgo8cGF0aCBkPSJNODAuMjUgMTUxLjI4Nkw1NS4yNSAxNzguNzg2QzU1LjI1IDE3OC43ODYgMTI0LjkwMiAyNDMuNzg2IDE3OS43NSAyNDMuNzg2QzIwNC43NSAyNDMuNzg2IDIzOS40MTkgMjI0LjIwMSAyNjkuMjUgMTk4Ljc1N0MyODYuMjUgMTg0LjI1NyAzMDUuMjUgMTY3Ljc4NiAzMjQuMjUgMTY3Ljc4NkMzMzcuMDIxIDE2Ny43ODYgMzUzLjg2NiAxNzQuNTUxIDM2OS43NSAxOTIuMzE2QzM2OS43NSAxOTIuMzE2IDM4MC4wMDMgMTg2LjE2OCAzODYuMjUgMTgxLjc1QzM5MS43NCAxNzcuODY4IDM5OS44OTYgMTcxLjI1IDM5OS44OTYgMTcxLjI1QzM3Ny4wNDcgMTQ2Ljg2NCAzNDMuOTk4IDEyOS4wMzggMzI0LjI1IDEzMC43ODZDMjkyLjI1IDEzMC43OSAyNjkuMjUgMTUwLjcxMSAyNDAuNzUgMTczLjc1QzIxMi4yNSAxOTYuNzg5IDIwMC4yNSAyMDYuMjg2IDE3OS43NSAyMDYuMjg2QzE0NS4yNSAyMDYuMjg2IDgwLjI1IDE1MS4yODYgODAuMjUgMTUxLjI4NloiIGZpbGw9IiM0RTlDRkYiLz4KPHBhdGggZD0iTTgwLjI1IDM2MC43NUw1NS4yNSAzMzMuMjVDNTUuMjUgMzMzLjI1IDEyNC45MDIgMjY4LjI1IDE3OS43NSAyNjguMjVDMjA0Ljc1IDI2OC4yNSAyMzkuNDE5IDI4Ny44MzUgMjY5LjI1IDMxMy4yNzlDMjg2LjI1IDMyNy43NzkgMzA1LjI1IDM0NC4yNSAzMjQuMjUgMzQ0LjI1QzMzNy4wODMgMzQ0LjI1IDM1My43OTkgMzM3LjIwNyAzNjkuNzUgMzE5LjI1QzM2OS43NSAzMTkuMjUgMzc5LjMzOSAzMjUuMTYxIDM4NS4yNSAzMjkuMjVDMzkxLjMyOCAzMzMuNDU1IDQwMC4yNSAzNDAuNDA3IDQwMC4yNSAzNDAuNDA3QzM3Ny4zOSAzNjQuOTg3IDM0NC4xIDM4My4wMDcgMzI0LjI1IDM4MS4yNUMyOTIuMjUgMzgxLjI0NiAyNzMuMjUgMzY0LjI4OSAyNDQuNzUgMzQxLjI1QzIxNi4yNSAzMTguMjExIDIwMC4yNSAzMDUuNzUgMTc5Ljc1IDMwNS43NUMxNDUuMjUgMzA1Ljc1IDgwLjI1IDM2MC43NSA4MC4yNSAzNjAuNzVaIiBmaWxsPSIjNEU5Q0ZGIi8%2BCjxwYXRoIGQ9Ik00MDYuMjUgMjEzLjI1QzM5OS43NDUgMjE3Ljc0NiAzODkuMjUgMjI0LjI1IDM4OS4yNSAyMjQuMjVDMzg5LjI1IDIyNC4yNSAzOTUuMjUgMjM3LjI1IDM5NS4yNSAyNTQuNzVDMzk1LjI1IDI3Mi4yNSAzODkuNzUgMjg3LjI1IDM4OS43NSAyODcuMjVDMzg5Ljc1IDI4Ny4yNSAzOTkuMTcyIDI5My4xMzUgNDA1LjI1IDI5Ny4yNUM0MTEuNTY0IDMwMS41MjUgNDIxLjI1IDMwOC43NSA0MjEuMjUgMzA4Ljc1QzQyMS4yNSAzMDguNzUgNDMyLjc1IDI4NC43NSA0MzIuNzUgMjU0Ljc1QzQzMi43NSAyMjQuNzUgNDIxLjI1IDIwMi4yNSA0MjEuMjUgMjAyLjI1QzQyMS4yNSAyMDIuMjUgNDEyLjIyNiAyMDkuMTIgNDA2LjI1IDIxMy4yNVoiIGZpbGw9IiM0RTlDRkYiLz4KPHBhdGggZD0iTTI1Ni4yNSAyMDkuMjVMMjg1LjI1IDE4NS4yNUMyODUuMjUgMTg1LjI1IDMwOC41ODcgMjAyLjA0IDMyNS43NSAyMDQuNTgzQzM0My43NSAyMDcuMjUgMzYyLjk1NCAxOTcuMjE0IDM4MC43NSAxODUuMjVDNDA3LjYyOSAxNjcuMTc5IDQzMC4yNSAxNDQuMjUgNDMwLjI1IDE0NC4yNUw0NTYuNzUgMTcwLjI1QzQ1Ni43NSAxNzAuMjUgMzgzLjY4NiAyNDkuNDExIDMyNS43NSAyNDIuMjVDMjg3Ljc1IDIzNy41NTMgMjU2LjI1IDIwOS4yNSAyNTYuMjUgMjA5LjI1WiIgZmlsbD0iI0ZGNUQ1RiIvPgo8cGF0aCBkPSJNMTg2LjI1NSAxMzAuMjVDMjIzLjc1NSAxMzAuMjUgMjU1LjI1IDE2Mi4yNSAyNTUuMjUgMTYyLjI1QzI1NS4yNSAxNjIuMjUgMjQ2LjQ4NyAxNjkuMTU1IDI0MC43NSAxNzMuNzVDMjM0Ljc3NSAxNzguNTM2IDIyNS4yNSAxODYuMjUgMjI1LjI1IDE4Ni4yNUMyMjUuMjUgMTg2LjI1IDIwOC43NTUgMTY4Ljc1IDE4Ni4yNTUgMTY4Ljc1QzE3Ny4wMjggMTY4Ljc1IDE2NS4wMzkgMTc0LjI5MiAxNTIuMjU1IDE4NS4yNUMxNDIuMzkxIDE5My43MDUgMTMyLjEyOSAyMDQuMjE2IDEyNS4yNTUgMjE3LjI1QzExOS4zMSAyMjguNTIgMTE2LjA2OCAyNDEuODAyIDExNS43NTUgMjU1Ljc1QzExNS4zNjEgMjczLjI2OSAxMjEuNTcxIDI5MS42MzQgMTMxLjc1NSAzMDYuMjVDMTM4LjU4IDMxNi4wNDYgMTQ2LjcyNiAzMjMuNDE4IDE1NS4yNTUgMzI5Ljc1QzE2Ni4zMjMgMzM3Ljk2OCAxNzcuODY1IDM0My43NSAxODYuMjU1IDM0My43NUMxOTUuMjE3IDM0My43NSAyMDMuMjc0IDM0MC42MzUgMjA5LjI1NSAzMzcuNzVDMjE4Ljc1NSAzMzIuMjUgMjI2LjI1IDMyNS43NSAyMjYuMjUgMzI1Ljc1TDI1NS43NSAzNTAuMjVDMjU1Ljc1IDM1MC4yNSAyNDMuNzUgMzYyLjI1IDIyNy4yNTUgMzcxLjI1QzIxNi41OTUgMzc2LjUwNyAyMDIuODk1IDM4MS43NSAxODYuMjU1IDM4MS43NUMxNjkuNjI2IDM4MS43NSAxNTAuMzE1IDM3Mi45MTUgMTMyLjI1NSAzNTkuMjVDMTIwLjU3OSAzNTAuNDE2IDEwOS4xMzUgMzM5Ljk0OCAxMDAuMjU1IDMyNy4yNUM4NS43MDA1IDMwNi40MzggNzguMjAwNCAyODEuMTE4IDc4LjI1MDIgMjU1Ljc1Qzc4LjMwMDggMjMwLjA2NSA4Ni41ODIzIDIwNC42MjUgMTAxLjI1NSAxODMuNzVDMTI0LjI1NSAxNTMuNzUgMTU4LjI3MyAxMzAuMjUgMTg2LjI1NSAxMzAuMjVaIiBmaWxsPSIjRkY1RDVGIi8%2BCjwvc3ZnPgo%3D)
![OpenTelemetry](https://img.shields.io/badge/OpenTelemetry-425CC7?style=for-the-badge&logo=opentelemetry&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)

## Set up

You need a DeepSeek API key (with a little balance), a TypeSafe API key (console.typesafe.ai) and Node.js 22. You don't have to prepare a tab: setup creates it, or adds any missing columns to one you already have.

1. In your sheet, open **Extensions > Apps Script**, then **Project Settings** and copy the Script ID.
2. Run `npm install -g @google/clasp`, turn on the Apps Script API at script.google.com/home/usersettings, then run `clasp login`.
3. Create `.clasp.json` (git-ignored) containing `{"scriptId": "YOUR_ID", "rootDir": "src"}`, then run `clasp push`. Without clasp, paste each file in `src/` into the editor instead.
4. In **Project Settings > Script Properties**, add:

   | Property | Value |
   |---|---|
   | `DEEPSEEK_API_KEY`, `TYPESAFE_API_KEY` | Your keys. Never commit them. |
   | `TAB_NAME` | Name of your applications tab (created if it doesn't exist) |
   | `START_DATE` | `YYYY-MM-DD`, earlier emails are ignored |
   | `PREVIEW` | `true` to test, `false` for real |
   | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | Optional, turns on tracing (see Observability). From your Langfuse project's **Settings > API Keys** |
   | `LANGFUSE_BASE_URL` | Optional, default `https://cloud.langfuse.com` (EU). Use `https://us.cloud.langfuse.com` for a US project |
   | `LANGFUSE_PROJECT_ID` | Optional. Your Langfuse project ID; without it the script looks it up from the keys once per run |
   | `LANGFUSE_CONTENT` | Optional. `false` sends only timings, tokens and outcomes, no email text |

5. In `main.gs`, run `setup` once and approve the permissions (read your email, this one spreadsheet, external services). Google's "unverified app" warning is normal for your own script. It creates the tab if there isn't one, adds any of these columns that are missing without touching the ones you have (`Date Applied`, `URL`, `Position`, `Company`, `Job Description`, `Status`, `Needs Check`, `Email Link`, `Latest Email`), and adds a hidden `_log` tab.
6. Run `run` with `PREVIEW` on. It records its decisions in `_log` (unhide it under **View > Hidden sheets**) and leaves your tab alone. When they look right, set `PREVIEW` to `false`, run once more, then add a daily trigger: **Triggers > Add Trigger > `run` > Time-driven > Day timer**.

**Already using it from before status updates?** Run `clasp push`, then `setup` once to add the `Latest Email` column. The next run checks emails that were skipped as "not a confirmation" once more, in case they were rejections or interviews.

**If your Status column has a dropdown** that rejects other values, it must allow `Applied`, `Pending Interview`, `Rejected` and `Offer`, spelled exactly like that. Otherwise the run stops with an error.

## Observability

Every email the run handles becomes one trace in [Langfuse](https://langfuse.com) (the free Hobby plan is plenty: one email is about 5 to 12 units of the 50,000 a month). It shows each model call with its prompt, reply, tokens and time, so you can see why an email was added, flagged or skipped.

```
process-email                 the email in, the outcome out (added, updated, skipped, retry, error)
├─ classify-email             Jev: is it about an application, and which kind
├─ extract-job / match-row    DeepSeek: company, title, the posting link in the email, the matching row
└─ find-posting               source: email (link from the email) or search
   ├─ search-postings         web search for the posting (skipped when the email's link works)
   ├─ pick-posting            Jev: which result is the posting
   ├─ fetch-posting-page      read the page
   └─ pick-description-lines  DeepSeek: where the description is
```

- Preview runs go to the `preview` environment, real runs to `production`, so tests stay apart.
- One day's run is one session (**Sessions** view). Traces can be filtered by `email_kind`, `outcome`, `email_id` (the Message ID in `_log`) and `posting_source` (`email` when the link came from the email, `search` when it was searched for).
- Langfuse's SDKs need Node, which Apps Script does not have, so `src/trace.js` builds the OpenTelemetry spans itself and sends them with `UrlFetchApp` to Langfuse's OTLP endpoint after each email.
- If Langfuse is down or the keys are wrong, the run carries on: it writes one warning to the execution log and stops tracing for the rest of that run.

<!-- Trace screenshot goes here -->

To set it up, create a free project at cloud.langfuse.com, add the `LANGFUSE_*` properties above and run `clasp push`. Without the keys nothing is traced.

## Needs Check

| Text | Meaning |
|---|---|
| `unsure this is an application confirmation` | Jev was not sure the email is a confirmation |
| `company missing`, `title missing` | The email did not say, so no search was done (a link in the email is still read) |
| `email link was not a job posting` | The email's link had no job description (likely a company site or portal), and the search found the posting instead |
| `email link page had no job description` | The email's link had no job description (perhaps a sign-in page) and the search found nothing better, so the link was kept. Check it |
| `company already in the sheet (row N)` | No title, so it could duplicate row N |
| `possible duplicate of row N` | Same company, different title |
| `no confident matching posting` | No clear match, so URL and description are empty |
| `page could not be read`, `description not found` | Posting found, but no description could be taken |
| `unsure this is about an application`, `unsure this is a rejection` (or `an interview`, `an offer`) | Jev was not sure, but the status was changed |
| `role not named, guessed this row` | The company has several rows and the email did not say which |
| `role not in the sheet, guessed this row` | The email names a role, and this row for the company had no Position |
| `(was Applied)`, `was ...` | The status before the change |
| `no earlier application found` | Row added from an interview, rejection or offer, with no confirmation before it |
| `interview email arrived but status is Rejected` | The status was final, so it was left alone |

## Good to know

- A run handles up to 50 emails, oldest first, and stops starting new ones after 4 minutes.
- Only emails containing one of the phrases in `SEARCH_TERMS()` (`src/emails.js`) are looked at, such as "your application" or "received your resume". If an email is missed, add its wording there and run `clasp push`. The next run also picks up older matches back to `START_DATE`.
- Each email is checked once. Finished emails are remembered in `_log`, so don't clear or delete that tab. Preview runs don't count.
- An email that hits an API error is tried again on the next run, up to five times in total. After that it is logged as `failed` and the run ends with an error, so Google emails you once. To try it again, delete that email's rows from `_log`.
- Gmail reads `START_DATE` as Pacific midnight, so set it a day early. Emails already in the sheet are skipped.
- Only the first 4,000 characters of an email are sent to DeepSeek and TypeSafe, with each link replaced by a short `[link N]` marker. For confirmations, DeepSeek also gets the email's cleaned links (at most 40). For interviews, rejections and offers, DeepSeek also gets the Company and Position of your rows. The script can read mail, not send or delete it.
- With Langfuse on, the same email text and prompts are also stored in your Langfuse project, for 30 days on the free plan. Set `LANGFUSE_CONTENT` to `false` to keep only timings, tokens and outcomes. API keys are never included.
- Links in emails are cleaned before anything sees them: sign-in and tracking codes (such as LinkedIn's `otpToken`, `trk` or `utm_`) are removed, and LinkedIn job links are shortened to `linkedin.com/jobs/view/<id>/`. Click-tracking redirect links (such as `click.example.com/?u=…`) are kept as they are, and an email client that wraps a long link onto a second line can leave part of it unread.
- Descriptions are cut to 5,000 characters.

## Development

`npm test` runs everything in Node with fakes. Only `src/main.js` touches Google. The design and build plan are in `docs/superpowers/`.

To look at traces from the command line, put `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` in a `.env` file (git-ignored), load it, and run for example `npx @langfuse/cli api observations list --environment preview --limit 50 --json`.
