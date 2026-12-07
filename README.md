# Kleros

Ranked-preference draft app for the classroom (random serial dictatorship; serial
dictatorship when ordered by timestamp). Students rank up to 5 items on a Google Form;
Kleros runs a seeded, auditable draft per class period and shows results on a projector.
Google Apps Script web app + Google Sheets, managed with clasp.

Agents: read [AGENTS.md](AGENTS.md) first. Its "Definition of done" is the checklist for
every change. Shipped changes are in [CHANGELOG.md](CHANGELOG.md).

## IDs

| What | ID |
| --- | --- |
| Dev Apps Script project (fixture data), `.clasp.json` | `1gwyDJJkix4cEyY_ifI95gPyb85g8oWa_8uXXQ7WaYAHTjz2YMxl1o8gI` |
| Real Apps Script project (live data), `.clasp.real.json` | `1WMWvXd1Cjt7Qm3PtYuqLeoLICGRxLNf3oaOWO-Hn2EuAycGvk7C83tZn` |
| Kleros Data sheet (dev, fixture) | `154gYw6jVzxS9oPp7679sQUDQP3g2IUa2VFAoZVx4tq4` |
| Kleros Data sheet (real) | _TBD: run `setupRealDataSheet` once in the real editor_ |
| First draft: Form | `1VXK2Cq-8Rj8p3M1AxtM1FXI88shPU3iosL3jvXYyJNs` |
| First draft: response sheet (read-only) | `1VALSAjgvwgm9AKRuh1zPaYTObUdIq3K959yi8Wphl78` |

Web app (/exec) deployment IDs are deliberately not listed here (public repo). Look them
up with `npx clasp list-deployments`; the live one's description starts with `LIVE`. See
AGENTS.md, "Updating the /exec deployment".

Test URLs (always run the latest pushed code, editors only):
- Dev: https://script.google.com/a/macros/pausd.org/s/AKfycbxzDPM14I19Ih-DwRcseuhvt-YNRfovJDLBCJboVXY/dev
- Real: https://script.google.com/a/macros/pausd.org/s/AKfycbwZTPVYXJ41FLNCdQtZ-jvCh77mmX1mcevh0fJQclc/dev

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
4. **Push** the source to the dev project. Always push through npm: it checks the version
   bump and passes `--force` (clasp silently skips a changed `appsscript.json` in a
   non-interactive shell otherwise):
   ```bash
   npm run push
   ```
   On a fresh project, open the editor (`npx clasp open-script`) and run
   `setupDataSheet` once (dev) or `setupRealDataSheet` (production). It authorizes the
   script, creates the Kleros Data sheet with all tabs, and sets the Script Properties
   (`KLEROS_MODE` is `fixture` for dev, `real` for production). Run it again after a push
   that adds OAuth scopes, to re-authorize.
5. **Web app link.** Each project has one live /exec deployment, created once. After that,
   every push is followed by updating that same deployment to a new saved version (agents
   do this with clasp; see "Releasing" below). Never create a new deployment per push:
   that makes a new URL and the QR code keeps serving the old one.
   When a project's first deployment is created, check under *Deploy → Manage
   deployments* that the web app is set to *Execute as: Me* and *Who has access: Anyone
   with a Google account*. Students are on `pausd.us`, so *Anyone within PAUSD* locks them
   out (see "Student domain" below).

## Releasing

Full steps are in AGENTS.md ("Definition of done" and "Releasing"). In short:

- **Dev (fixture data):** after tests pass, agents run `npm run push`, update the dev
  /exec deployment with clasp, then commit and push to GitHub. No approval needed.
- **Production (real data):** only after Ken approves that version in chat, only from
  `main`, and only after Ken types the version number. `npm run push:real`, then update the
  production /exec deployment, then commit and push to GitHub.
- `npm run deploy` creates a new deployment instead of updating the live one. Don't use it.

## Tests

Run before every push and before reporting a change as done. Both suites must end in
`ALL PASSED`.

```bash
npm test            # engine checks on fixtures + API smoke test against mocked Apps Script services
npm run fixtures    # regenerate fixtures/ and src/Fixtures.js (deterministic, all fake)
```
In the Apps Script editor, `runEngineTests` runs the same engine checks.

## Starting a new draft

Open the web app → **New draft**, then the wizard:

1. **Name** the draft.
2. **Source**: paste the Form response sheet URL, pick the tab (`Form Responses 1`).
   Kleros only reads it. Dev mode also offers *Use fixture responses*.
3. **Fields**: check the guessed column mapping (Timestamp, Email, names, Period,
   Choice 1–5) and the no-preference sentinel.
4. **Roster**: upload the Schoology gradebook CSV (or paste cells), check the column
   mapping, import. Use *Add to roster* to import each section separately, typing the
   period if the export has no period column. *Submissions only* is a fallback.
5. **Items**: *Load from Form* (the linked Form is found automatically), paste a list,
   or load a sheet range. Capacity defaults to 1. Pool scope: per period (default) or shared.
6. **Settings**: order (random or timestamp), cutoff, countdown lengths, reveal speed, and the
   student page URL for the QR code. (The "projector grid" rank and reveal-mode options
   there are left over from an older view and do nothing.)

The dashboard runs the draft on every refresh (same seed = same result):
- **Data checks**: excluded/late/duplicate rows, off-roster submitters, non-submitters.
- **Struck out**: students whose ranked items were all taken. Pick an open item from
  the dropdown; No Preference students wait until every struck-out student is
  resolved, or until **Override: fill now** (logged).
- **Re-roll**: new seed (confirm; logged; clears teacher picks, overrides and follow-up picks).
- **Lock**: writes Results + AuditLog to Kleros Data and shows a *Label · Period · Item*
  block to paste into Sheets. **Unlock** clears Results (logged).

## Running the draft on the projector

Do the show while the draft is **Previewed**, not Locked: follow-up picks need an unlocked
draft. Lock at the end, once the final fill has run.

1. **Present** (dashboard header, or *Present Period N* above the table) opens the
   full-screen reveal for that period. *Full screen* uses the Fullscreen API; if the Apps
   Script frame blocks it, the show still fills the window — press **F11**.
2. **Go** runs a countdown, then builds the board: pick 1 gets the whole screen, picks 2–3 a
   medium card, and the rest drop straight into two columns. Struck-out students get an
   amber row. Space, click or → skips to the next step; the corner
   bar (appears on mouse movement) has pause, speed, skip-to-end, rank and mute. Sound is
   synthesized in the browser; mute is remembered per device.
3. The finished board stays up and a **QR code** fades in beside it. Struck-out students scan it, see
   why they struck out, and pick from the leftovers — first come, first served. The
   counter on that screen (and on the dashboard) tracks how many have picked. Each
   pick also appears on the projector board within a few seconds, so everyone can see what
   is taken.
4. **Run final fill** when everyone has picked. Students who have not picked block it, the
   same as Phase B: assign them from the struck-out queue, or use *Override: fill now*.
   The final fill gets its own shorter show: follow-up picks, then the surprise-me fills,
   drop into the board.
5. **Lock** the draft. After that the student page shows everyone's final state.

If the QR code is blank, paste the web app's **/exec** URL into *Settings → Student page
URL* (or set the `KLEROS_WEBAPP_URL` Script Property). The show reads it from
`ScriptApp.getService().getUrl()` otherwise.

## The student page

`<web app URL>?page=me` — the QR target. A student signed in with their school account
sees only their own row:

- **Assigned**: a step-by-step path from the AuditLog ("Your #1 was taken by pick 3…").
  Other students appear only as pick numbers, never by name.
- **No Preference**: a "hang tight" screen that updates itself when their assignment lands.
- **Struck out**: their path, then the items still open in their pool plus a *surprise me*
  option. Submitting locks their choice in.

In fixture mode only, a **View as** dropdown of synthetic students exercises all three
states (Ken's own account is not a fixture student). It does not exist in real mode.

### Student domain (test this before class)

Staff are on `@pausd.org`; students are on `@pausd.us`. Two consequences:

1. The web app's access is set to **Anyone with a Google account**, not *Anyone within
   PAUSD* — with the domain setting, a `pausd.us` student hits Google's "you need access"
   page before Kleros runs. The page stays safe at that level: it returns only the
   caller's own row, and anyone unrecognized is told they are not part of the draft. Check
   under *Deploy → Manage deployments* that it says *Anyone with a Google account*.
2. Apps Script hides `Session.getActiveUser().getEmail()` when a web app runs as its owner
   and the visitor is outside the owner's Workspace domain. Whether `pausd.us` counts as
   "outside" depends on whether it is a secondary domain of the same Workspace tenant or a
   separate tenant.

**The two-minute test:** open the `/exec` link in a browser signed in to a `pausd.us`
account (a test student, or a second profile).

- Timeline, "hang tight" or a pick prompt → identity works, nothing to do.
- *"Kleros can't tell who you are"* → the identity is being withheld. The student page
  cannot work as built; see the fallback in AGENTS.md (a thin second project deployed
  *execute as the user accessing*, passing the verified email to this one). Everything
  else — the draft, the dashboard, presentation mode — is unaffected.
