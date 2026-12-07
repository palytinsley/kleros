# Kleros

Ranked-preference draft app for the classroom (random serial dictatorship; serial
dictatorship when ordered by timestamp). Students rank up to 5 items on a Google Form;
Kleros runs a seeded, auditable draft per class period and shows results on a projector.
Google Apps Script web app + Google Sheets, managed with clasp.

## IDs

| What | ID |
| --- | --- |
| Dev Apps Script project (fixture data), `.clasp.json` | `1gwyDJJkix4cEyY_ifI95gPyb85g8oWa_8uXXQ7WaYAHTjz2YMxl1o8gI` |
| Real Apps Script project (live data), `.clasp.real.json` | _TBD_ |
| Kleros Data sheet (dev, fixture) | `154gYw6jVzxS9oPp7679sQUDQP3g2IUa2VFAoZVx4tq4` |
| Kleros Data sheet (real) | _TBD_ |
| First draft: Form | `1VXK2Cq-8Rj8p3M1AxtM1FXI88shPU3iosL3jvXYyJNs` |
| First draft: response sheet (read-only) | `1VALSAjgvwgm9AKRuh1zPaYTObUdIq3K959yi8Wphl78` |

## Fixture vs. real

- **Dev** (`.clasp.json`): runs on synthetic fixtures and a dev Kleros Data sheet, with a
  fixture banner on every page.
- **Real** (`.clasp.real.json`): reads the live Form response sheet. Push with
  `npm run push:real`.

Each project's Script Properties hold `KLEROS_MODE` (`fixture` or `real`),
`KLEROS_DATA_SHEET_ID`, and `TEACHER_ALLOWLIST` (comma-separated staff emails).

## Codespace setup

1. **Rebuild the container** so the devcontainer settings apply: Command Palette →
   *Codespaces: Rebuild Container*. This installs Node, the Claude Code extension, and
   runs `npm install` (clasp 3.4.1).
2. **Turn on the Apps Script API** for your Google account (one time):
   https://script.google.com/home/usersettings
3. **Log in to clasp** as `ktinsley@pausd.org`:
   ```bash
   npx clasp login --no-localhost
   ```
   Open the URL it prints, sign in with the PAUSD account, approve. The browser then
   goes to a `localhost` page that won't load: copy that whole URL from the address bar
   and paste it back into the terminal.
4. **Push** the source to the dev project (`--force` is needed whenever
   `appsscript.json` changed, because clasp won't prompt in a non-interactive shell):
   ```bash
   npx clasp push --force
   ```
   On a fresh project, open the editor (`npx clasp open-script`) and run
   `setupDataSheet` once. It authorizes the script, creates the Kleros Data sheet with
   all tabs, and sets the Script Properties (`KLEROS_MODE` defaults to `fixture`).
5. **Deploy** as a web app:
   ```bash
   npx clasp deploy --description "dev"
   ```
   The first time, open the project (`npx clasp open-script`), run any function once to
   authorize it, then check under *Deploy → Manage deployments* that the web app is set to
   *Execute as: Me* and *Who has access: Anyone within PAUSD*.

## Starting a new draft

_Coming with Milestone 1: the setup wizard (name → source → field mapping → roster →
items → settings)._
