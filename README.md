# getting-that-bread <img width="70" height="65" alt="image" src="https://github.com/user-attachments/assets/fe143ef9-77c3-4899-9a3f-6a57b2703115" /><img width="75" height="70" alt="image" src="https://github.com/user-attachments/assets/2fff54b3-808d-4aa4-9e5c-bc67adc1fee1" />

> *(human-written intro before the AI-generated docs take over)*  
> **tldr:** my side project that helps me log my job applications automatically to a particular tab in google sheets

Once a day it reads the "thanks for applying" emails in your Gmail, finds the job posting on the web, and adds one row per application with the job description. It runs inside **Google Apps Script**, attached to your own sheet, so there is nothing to host.

<img width="2560" height="2356" alt="image" src="https://github.com/user-attachments/assets/b6efb530-04f2-42cb-b69e-beb708b0e13f" />

## How it works

For each confirmation email:

1. Jev (TypeSafe) checks it really confirms an application. Newsletters and rejections are skipped.
2. A DeepSeek model reads the company and job title.
3. If that company and title are already in the sheet, the email is skipped.
4. DeepSeek searches for the posting, Jev picks the right result, and DeepSeek reads the page and picks out the description.
5. A row is added. Anything uncertain goes in **Needs Check** instead of being guessed.

Existing rows and columns are not touched.

## Tech stack

![DeepSeek](https://img.shields.io/badge/DeepSeek-4D6BFE?style=for-the-badge&logo=deepseek&logoColor=white)
![TypeSafe Jev](https://img.shields.io/badge/TypeSafe%20Jev-111827?style=for-the-badge&logo=data%3Aimage%2Fpng%3Bbase64%2CiVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAP1BMVEXjULkAAAAVFhXyVcRlLVWHNnDvUbLmUbv%2FAP%2FmUbuxQpHpOq%2F%2FbvlFJDt%2FAH%2BfPYMAAAAAAAAAAAAAAAAAAADqjnzDAAAAEHRSTlP9AP%2F%2B%2F%2F8WnAFk%2FwQC%2FwL%2FyIkoWgAAAsBJREFUeNqtl4uarCAIgCkKzWp6%2F7c9ZOEVrZ057n77TTv5g4BcYKiWXfkP0GIM3MuYhSz%2Fc7X121Bt3%2FjFhfciogD8R7Pwu5t9AhD%2FLunmFLLwt1sXwALIQL1bGGDIq9gC8ANLh85iLeo9ifrU3%2B4RrASpAAtP4uUgywC2BnzsYFBVWlFisJ8SYO2q7EeYJgWBZrU2B1hQ988jr1klyCkuAJCiP4sf%2FVKU4FMQJIC13o8wj2HNVWgwYY0AGpZ6%2Fz4ma6%2BUYF%2BQADZWRxfv%2BBCTu5SoDEE%2BrOE0QOksdHL2E3DbojbRdpoB6gOI8RwKwHujdoU%2FBHAEUEM8CABAA%2FAhOJ6Af1IPJOLPB687NgDsCd7%2BySyYiRdHztjQgO34gTWzAE5RvAuO3A8dwFbgiFxTF5zmmhCTozihqBdt4ztMCCWAP4SjhIBWrzYVJoyAaMnMLooZ8yTUAchjfgYCqi5wBGRH0JUgKKIwB4zjcaR3ajyw9AOYJsAF0f4%2BXV6dSiN0AHdCCoGk5Sc0ShKLwe%2BTwh5C2XPmfuLOAeVlOh%2FfAby20w%2BA6xbs7ktAzKbzV4A7ZsSJ3wEctwPue8AVsncQPwHqQPoLoIpEuNMYlyI8knrQAZQ1SeReN2GHkFwBNcACVDcQiRuv%2FYcYtrYBgdLVSArITCGuzQBnQlH7Eq%2BEf1X0mWKhLisDqY69s6hYJFbrHMBJ1W5qZ3UDgk9CmZmzMrbaorBkgFuqZMI7RrAoLJ%2BqOQiAOU2DWdFMS9ugm7FMxFpxuIorN4gETYDriD%2FLu9UajAjoiY8NBhcnxRFJZ9UQj2cYtposSAwYLhW2mqxem8eJdXpu8140mtBvNH9vdX9utn9v95sDhzqDaAPHNfLgm5EH9JHnGrrM89AFraHrP4x9vw%2BePqwfRl96M3yDPnyvb4ZvGf9tOf5DY%2Fz%2FBzhaF%2F6Nr7JoAAAAAElFTkSuQmCC)
![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-4285F4?style=for-the-badge&logo=googleappsscript&logoColor=white)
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

5. In `main.gs`, run `setup` once and approve the permissions (read your email, this one spreadsheet, external services). Google's "unverified app" warning is normal for your own script. It creates the tab if there isn't one, adds any of these columns that are missing without touching the ones you have (`Date Applied`, `URL`, `Position`, `Company`, `Job Description`, `Status`, `Needs Check`, `Email Link`), and adds a hidden `_log` tab.
6. Run `run` with `PREVIEW` on. It records its decisions in `_log` (unhide it under **View > Hidden sheets**) and leaves your tab alone. When they look right, set `PREVIEW` to `false`, run once more, then add a daily trigger: **Triggers > Add Trigger > `run` > Time-driven > Day timer**.

## Needs Check

| Text | Meaning |
|---|---|
| `unsure this is an application confirmation` | Jev was not sure the email is a confirmation |
| `company missing`, `title missing` | The email did not say, so no search was done |
| `company already in the sheet (row N)` | No title, so it could duplicate row N |
| `possible duplicate of row N` | Same company, different title |
| `no confident matching posting` | No clear match, so URL and description are empty |
| `page could not be read`, `description not found` | Posting found, but no description could be taken |

## Good to know

- A run handles up to 50 emails, oldest first, and stops starting new ones after 4 minutes.
- Only emails containing one of the phrases in `SEARCH_TERMS()` (`src/emails.js`) are looked at, such as "your application" or "received your resume". If a confirmation is missed, add its wording there and run `clasp push`. The next run also picks up older matches back to `START_DATE`.
- Each email is checked once. Finished emails are remembered in `_log`, so don't clear or delete that tab. Emails that hit a temporary API error are retried, and preview runs don't count.
- Gmail reads `START_DATE` as Pacific midnight, so set it a day early. Emails already in the sheet are skipped.
- Only the first 4,000 characters of an email are sent to DeepSeek and TypeSafe. The script can read mail, not send or delete it.
- Descriptions are cut to 5,000 characters.

## Development

`npm test` runs everything in Node with fakes. Only `src/main.js` touches Google. The design and build plan are in `docs/superpowers/`.
