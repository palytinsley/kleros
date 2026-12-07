# Kleros: project rules

Kleros is a ranked-preference draft app (random serial dictatorship; serial dictatorship
when ordered by timestamp) for Ken Tinsley's classroom (Palo Alto High School),
part of a Greek-named Apps Script suite (Themis = grader, Auxo = gradebook, Argus = Doc
progress, Hestia). Students rank up to 5 items; Kleros assigns items by draft and shows
results on a projector. First use: Supreme Court First Amendment cases, but every draft
is configured through a setup flow, so any pick list works.

This file has two parts: **how to work** (this top part: follow every step, every
session) and **what Kleros is** (from "Stack" down: the product spec). Commands and setup
are in README.md. Shipped changes are in CHANGELOG.md.

## Start of every session

1. `git fetch` and check which branch you are on. Work happens on `wip-projector` until
   Ken says otherwise. If `main` or any other branch is ahead of your branch, tell Ken before
   doing anything else.
2. Read the "Definition of done" below. You will run it at the end.
3. Work only on what Ken asked for. Product rules start at "Stack".

## Definition of done (run this before you report anything)

Do every step that applies, in order. A step you skip goes in the report with the reason.

1. **Version.** If anything in `src/` changed, bump the version without being asked:
   `version` in package.json and `APP_VERSION` in src/Config.js (`0.6.4` = `v.0.06.4`).
   Last number for fixes, middle number for features. One bump per piece of work, in the
   same commit as the change, never a separate "bump" commit afterward.
2. **Changelog.** Add an entry at the top of CHANGELOG.md for the new version: what changed,
   in plain language Ken can read.
3. **Docs.** If the change alters anything README.md or this file describes (a setting, a
   screen, a phase, a command), update that section now. Stale docs are a bug.
4. **Test.** `npm test` must end in `ALL PASSED` for both suites. If it fails, fix it or
   stop and report the failure. Never push failing code.
5. **Push to the dev project.** `npm run push` (never `clasp push` directly; the npm script
   runs the version check and passes `--force`). Allowed without asking: dev runs only on
   synthetic fixture data.
6. **Update the dev web app link.** A push does not change what the /exec link serves.
   Follow "Updating the /exec deployment" below. Do this without asking; never leave it for
   Ken to do in the Apps Script editor.
7. **Commit and push to GitHub.** After every clasp push, commit everything that changed,
   including `version-stamp.json` (the push rewrites it), then `git push` the branch. Code
   must never exist only in Apps Script or only in the Codespace. No real data in commit
   messages.
8. **Report** to Ken in this shape, short and plain:
   - Version: v.0.0X.Y (or "no src change, no bump")
   - What changed: one or two lines
   - Tests: passed (N checks) / failed (why)
   - Dev source push: done / not done
   - Dev /exec link: now serves saved version N / not updated (why)
   - GitHub: commit `abc1234` pushed to `wip-projector`
   - Docs updated: which files, or "none needed"

Then stop.

## Releasing

### Dev project (fixture data): automatic

The dev project (`.clasp.json`) runs only on synthetic data. Agents push and update its
/exec link as part of every finished change (steps 5 and 6 above). Ken does not approve,
type anything, or redeploy by hand for dev.

### Production (real student data): Ken approves each release

1. Only when Ken explicitly approves that release, for that version, in chat. Approval to
   write code or test on dev is not approval to release.
2. Only from `main`. If the commit to release is not on main, stop and tell Ken. (Today
   `main` is behind `wip-projector`; it has to be merged first, with Ken's OK.)
3. Ask Ken to type the version number in chat. Continue only if it matches exactly.
4. Run the Definition of done steps 1 to 4 first. Then `npm run push:real`, then update the
   production /exec deployment (below, with `-P .clasp.real.json` on every clasp command),
   then commit and push to GitHub.
5. Report the production source push and the production link separately, like the dev
   report.

Never run `setupDataSheet` / `setupRealDataSheet`, change web app access, or read the real
response sheet as part of a release.

### Updating the /exec deployment

The web app link (`.../exec`) serves a frozen saved version. Students and the QR code use
it, so it must be updated after every push. Do it with clasp; never make a new deployment.
Deployment IDs are not written in this public repo. Look them up each time.

1. `npx clasp list-deployments` (add `-P .clasp.real.json` for production). Ignore the
   `@HEAD` entry; that is the editors-only /dev link.
2. Find the live deployment: the one whose description starts with `LIVE`. If none is
   labeled yet and there is exactly one other deployment, that one is live. If there are
   several and none says `LIVE`, ask Ken once which /exec link he uses (he can copy it from
   the QR screen), then label it in step 4. Never delete a deployment without asking.
3. `npx clasp create-version "v.0.0X.Y what changed"` and note the version number it prints.
4. `npx clasp update-deployment <deploymentId> -V <versionNumber> -d "LIVE v.0.0X.Y what changed"`.
5. Run `npx clasp list-deployments` again and confirm the live deployment now shows that
   version number. Report that number. If it does not match, say so; never claim it worked.

Do not use `npm run deploy`. It runs `clasp deploy`, which creates a new deployment (a new
/exec URL nobody uses) instead of updating the live one, and it pushes without `--force`.

### Checking a push landed (when something looks off)

A push can print success and not land. To compare: copy `.clasp.json` (or
`.clasp.real.json`) into an empty temp folder as `.clasp.json`, run
`npx clasp -P <temp>/.clasp.json pull`, then `diff -r src <temp>/src`. Never pull into the
repo's own `src/`.

## Git

- Work on `wip-projector` until Ken says to merge. Production releases only from `main`.
- Commit and push the branch after every clasp push (Definition of done step 7). Otherwise
  commit and push when Ken asks.
- Never commit real student data, `.clasprc.json`, or anything in the `.gitignore` data
  section. This repo is public.

## Gotchas (learned the hard way)

- Pushing alone does not change what the /exec link serves. Update the deployment.
- An Apps Script editor tab opened before a push can save a stale copy over pushed code.
  Tell Ken to close and reopen any editor tab after a push.
- A push that adds OAuth scopes needs re-authorization: Ken runs `setupDataSheet` (dev) or
  `setupRealDataSheet` (production) once in the editor. Say so in the report.
- `scripts/check-version.js` only compares against the last push from this machine, using
  `version-stamp.json`. If the stamp is not committed, a fresh Codespace cannot catch an
  unbumped change. That is why step 7 commits it.

## Stack
- Google Apps Script + Google Sheets + clasp (`@google/clasp` pinned to 3.4.1).
- Frontend: plain HTML/CSS/JS served by HtmlService as a web app. **No React.**
- Icons: Tabler Icons via jsDelivr CDN. Fonts: Space Grotesk (display), Figtree (body).
- Web app runs as the deploying user (ktinsley@pausd.org). Teacher dashboard is gated to
  an allowlist of staff emails in Script Properties (default `ktinsley@pausd.org`).
- **Domains: staff are `@pausd.org`, students are `@pausd.us`.** So roster, Form and
  Results emails are `pausd.us`. The web app's `access` must be `ANYONE` (any signed-in
  Google account), not `DOMAIN`, or students cannot open the student page at all. The page
  is safe at that access level: it only ever returns the caller's own row, and an
  unrecognized visitor gets "You are not part of this draft".
- The cross-domain catch: Apps Script withholds `Session.getActiveUser().getEmail()` when
  a web app runs as its owner and the visitor is outside the owner's Workspace domain. If
  pausd.us is a secondary domain of the same Workspace tenant this works; if it is a
  separate tenant it returns "" and the student page cannot identify anyone. Test before
  relying on it (README "Student domain"). Fallback if it is blank: a second, thin Apps
  Script project deployed `executeAs: USER_ACCESSING` that gets the verified email from
  the student's own authorization and passes it to this project over `UrlFetchApp` with a
  shared secret in Script Properties. Never let a student name themselves from a list.
- Source lives in `src/` (clasp `rootDir`).

## Terminology
- In docs and code comments, call the mechanism a "ranked-preference draft (random serial
  dictatorship; serial dictatorship when ordered by timestamp)". Don't call it "ranked-choice"
  (that means instant-runoff voting).
- Student-facing UI text (projector, student page) just says "draft".

## Hard constraints
- Student data stays in Apps Script + Google Sheets. No Supabase, no external database,
  no third-party services.
- **Never print student names or emails** in chat output, logs, or commits. Build and test
  with synthetic fixture data (fake names, fake `@pausd.us` emails) in `fixtures/`.
  Never commit real student data. Note: this GitHub repo is public.
- No `INDIRECT` formulas. No `SpreadsheetApp.flush()` / `Utilities.sleep()` timing hacks.
- Kleros sends no emails or messages.
- Self-contained: Auxo is optional. A colleague's copy must work with only a Schoology
  gradebook import.
- Student-facing labels: First name + Last initial. If two students in the same period
  collide, extend the last name until unique ("Yara Ka." / "Yara Ko.").
- Desktop-first teacher UI. Projector view must read from the back of a classroom with
  the lights on (large type, high contrast, near-black background, no blur).
- Source response sheets and Forms are read-only. Never modify them.

## Fixture / real split (Hestia pattern)
- `.clasp.json` points at the **dev** Apps Script project. It runs on fixture data and a
  dev "Kleros Data" sheet and shows a visible fixture banner (teal or amber, never violet).
- `.clasp.real.json` points at the **production** project, which reads the live Form
  response sheet. Push with `npm run push:real`.
- Mode and IDs live in Script Properties (`KLEROS_MODE` = `fixture` | `real`,
  `KLEROS_DATA_SHEET_ID`, `TEACHER_ALLOWLIST`), never hard-coded per environment.
- The Kleros Data sheet is created by `setupDataSheet()` (dev) or `setupRealDataSheet()`
  (production) in src/Setup.js, run once from the editor; clasp cannot create a standalone Sheet. IDs are recorded in README.md.
- `clasp push` silently skips in a non-TTY shell when `appsscript.json` changed. The npm
  push scripts already pass `--force`; that is one reason to push only through npm.
- There is no `deploy:real` script yet. Release with the manual steps in "Releasing" above.

## Data model (Kleros Data spreadsheet; long tables keyed by DraftID)
- Drafts: DraftID | Name | CreatedAt | Status (Setup/Previewed/Locked) | SourceSheetID |
  SourceTab | FieldMapJSON | SettingsJSON | Seed
- Roster: DraftID | Email | FirstName | LastName | Period | Source (Auxo/Schoology/Manual)
- Items: DraftID | Item | Capacity (default 1) | Pool (period name or "Shared") | Tags
- Submissions: DraftID | Email | Timestamp | Period | Choice1..Choice5 | Included | ExcludeReason
- Results: DraftID | Email | Period | Label | Item | RankReceived | Phase
  (Chooser/TeacherAssigned/FollowUp/NoPreference/HandAssigned/Locked-in) | Status
  (Assigned/Needs teacher/Waiting)
- AuditLog: DraftID | Step | Period | Email | Phase | OrderPosition | ChoicesJSON |
  OpenItemsBeforeJSON | Result | Note. It must let anyone replay why each student got
  what they got; the student page and the projector reveal both read it.
  - `Period` holds the **pool** the step ran in (the period, or "Shared").
  - Engine phases: Locked-in, Chooser, TeacherAssigned, FollowUp, NoPreference, HandAssigned,
    Override.
  - Two live row types survive a Lock (everything else is rewritten from the engine):
    `Event` (teacher actions, Result = timestamp) and `FollowUpPick` (one student's
    follow-up pick the moment they submit it, Step = "pick", Result = timestamp).

## Draft engine rules
- Normalize each list: trim, drop blanks, drop repeats (keep first), first sentinel
  ("No Preference - Surprise Me" by default; editable) ends the list. Empty list or no
  submission = No Preference. Item strings are exact, including difficulty asterisks.
- Run per pool (per period by default; "Shared across periods" is a setting).
- Phase A Choosers: seeded random (default) or timestamp order; each takes highest-ranked
  item with open capacity.
- Phase B Struck out: choosers with none of their items open are held as "Needs teacher".
  Resolved, in this order: a teacher assignment (dropdown), then the student's own
  follow-up pick. Phase C waits unless Ken clicks "Override: fill now" (logged).
  - Follow-up picks are an engine *input* (`settings.followUpPicks`), like teacher
    assignments: `{emailOrKey: "Item"}` or `{emailOrKey: {item, at}}`. An empty item or
    the sentinel means the student chose No Preference and joins the Phase C fill.
  - A pick for an item that is no longer open leaves the student blocking Phase C, with
    the reason in the AuditLog. A teacher assignment wins over a pick and says so in the note.
  - A re-roll clears follow-up picks: a new order changes who strikes out.
- Phase C No Preference fill: seeded random order, random open item.
- Hand assignments (`settings.handEdits`, `[{key, item, afterFill}]`) are an engine input
  that changes one student and nobody else. Made while a pool is blocked, they apply after
  Phase A and reserve the item; made after the fill, they apply after Phase C, in order.
  A re-roll clears them.
- Deterministic from seed + inputs. Re-roll needs a confirm dialog and an AuditLog note.
- Submission cutoff and duplicate handling (latest before cutoff wins) keep excluded rows
  visible with an ExcludeReason.

## First draft source (read-only)
- Form `1VXK2Cq-8Rj8p3M1AxtM1FXI88shPU3iosL3jvXYyJNs`; response sheet
  `1VALSAjgvwgm9AKRuh1zPaYTObUdIq3K959yi8Wphl78`, tab "Form Responses 1". Columns:
  Timestamp | Email Address | First name | Last name | Class period | 1st..5th choice |
  I didn't repeat any case. Periods "Period 2" / "Period 3". Only 1st choice required.
- Known messiness (fixtures must mimic it): trailing spaces and lowercase names, sentinel
  mid-list, blanks between choices, repeats, late submissions, non-submitters.
- Items come from the Form's dropdowns via FormApp (minus the sentinel); fallback paste or
  sheet range. Optional case reference sheet: `1NlY4h0BShzPrvwaoKax3QsYSLuiNyNmE4czdFPi-dwM`.

## Setup wizard and settings
- Steps: 1 name, 2 source sheet + tab, 3 field mapping (no fixed template; detect and edit
  sentinel), 4 roster (Schoology CSV/paste, manual paste, Auxo adapter stub), 5 items
  (capacity default 1; pool scope per period default or shared), 6 settings.
- Roster matches submissions by email (case-insensitive, trimmed); flags off-roster
  submissions and rostered non-submitters.
- SettingsJSON: order (random|timestamp), cutoff on/off + datetime, sentinel, poolScope,
  showRank + revealMode (one|all) (**unused**: they were for a projector grid that no longer
  exists; Show.html ignores both, but the Settings step still shows them), presentation pacing
  (countdownSeconds 5, revealSeconds 4, finalCountdownSeconds 3), studentUrl (optional
  override for the QR target), plus engine state: teacherAssignments, overridePools,
  lockedIn, followUpPicks, handEdits, revealedPools.

## Dashboard
- Draft picker + status; tiered, short data checks; private preview by period with
  phase/status filters; struck-out queue with assign dropdowns; Lock writes Results and
  shows a no-header Label | Period | Item block for Sheets.
- Every roster row has a dropdown of open items to assign or change by hand (Unlock first if
  Locked). The struck-out queue shows only while the pool is blocked.
- "Clear board" hides the results. Present from that cleared screen offers a fresh roll (the
  same confirm and log as Re-roll, all pools). A page refresh or Locked draft never re-rolls.
- Follow-up panel per pool: "N of M struck-out students done", labels only. The picks
  themselves appear on the projector board. "Run final fill" is blocked by outstanding
  students, exactly as Phase B is.
- Not built yet: see "Roadmap" at the end of this file.

## Presentation mode (teacher only, allowlist-gated)
- A full-screen reveal of one pool's draft, opened from the dashboard ("Present"), built
  as an overlay in the teacher page: Fullscreen API with a one-click enter/exit, and an
  F11 hint when the Apps Script iframe blocks it.
- It only ever **reads** a draft that was already computed (`api_showData`): a Locked draft
  from Results + AuditLog, an unlocked one from a deterministic re-run of the same seed and
  inputs. It never runs, re-rolls or writes a draft. Progress lives in localStorage, so a
  refresh mid-show can resume or restart without touching anything.
- The reveal **builds the final board as it goes** (two columns, down then across, in
  draft order, no scrolling for a full period). Timings and tier cutoffs live in `CONFIG`
  at the top of src/Show.html.
- Act 1: countdown, then three tiers. Pick 1 takes the whole screen (label, item,
  "their #N", confetti) and shrinks into the first row; picks 2-3 get a medium card;
  picks 4+ cascade straight onto the board. Struck-out students get an amber "needs a
  follow-up pick" row. No Preference students are not revealed here. A 30-student period
  finishes in under 60s at default speed. The finished board is the end screen: the side
  panel (QR "Scan to see your draft", follow-up counter, Override) fades in beside it.
  While the draft is unlocked the board polls every 5s and fills each struck-out row with
  that student's follow-up pick or teacher assignment, so the room sees what is taken.
  Surprise-me fills are never shown before Act 2.
- Act 2 (the final fill): a shorter countdown, then the draft board with follow-up picks
  and No Preference fills cascading into it ("Filling remaining cases"). No hero cards.
  When it finishes, the cases nobody has are listed under the board ("Not picked"); a pool
  with nothing to fill shows the list at the end of Act 1. Once revealed
  (`settings.revealedPools`), the opening screen offers "Show final board".
- Pacing: auto-advance, with Speed scaling the holds and stagger (4s = default). Click,
  space or arrow skips to the next tier step (finishing a cascade); pause and skip-to-end
  always work. Controls sit in an auto-hiding corner bar.
- Sound is synthesized with the Web Audio API — no audio files, no external audio
  services. Confetti is canvas. Mute is remembered in localStorage (wrapped in try/catch).
- Projector rules hold: near-black, large high-contrast type, **no blur or glass on this
  view**. Behind a dark shade, soft gradient blobs drift slowly (CSS transforms only);
  `prefers-reduced-motion` freezes them and cuts confetti. The live rank toggle in the
  control bar is the only rank control; it is remembered in localStorage. The `showRank`
  setting has no effect.

## Student page (QR target)
- Route: `?page=me`. A non-allowlisted visitor to the bare link lands here too.
- Reads `Session.getActiveUser().getEmail()` and shows only that student's own row.
  `Engine.buildStudentPath` returns item names, the pool name and fixed keywords only:
  other students appear as pick numbers and phases, never names, emails or choices.
  A test asserts that invariant on every fixture student.
- Three states: assigned (a step timeline from AuditLog, final item highlighted);
  No Preference (a calm "hang tight", polling every 12s, no flush/sleep hacks);
  struck out (the timeline, then the open items in their pool plus a No Preference option).
- Follow-up picks are first come, first served: the check and the write run inside
  `LockService`, so two students cannot take one slot. A pick that loses the race comes
  back as `TAKEN:<item>` and the list refreshes. Each pick is written to the AuditLog with
  a timestamp at once, and to Results (Phase: FollowUp) at the Lock.
- QR codes are generated client-side (qrcode-generator via jsDelivr) and fall back to the
  plain URL if the CDN is unreachable.
- Fixture mode only: a "View as" dropdown of synthetic students, to test all three states.
  It must never exist in real mode.

## UI design (Prism reference; tokens, no Kombai assets)
- Bg #050507, text #f6f5fb, muted rgba(246,245,251,.6), accents #c05cff / #ff9a4d.
  CTA gradient 100deg #c05cff → #e0709e → #ff9a4d. Glass panels rgba(255,255,255,.11),
  blur(26px), 22px radius, iridescent hairline. Fields rgba(255,255,255,.05), 10px radius.
- Space Grotesk display (H1 28/600), Figtree body 14px. Wordmark KLEROS 18/700, .14em
  tracking, gradient dot with violet glow. CSS-only silk backdrop with vignette.
- Data tables sit on an opaque dark panel inside the glass. Projector: solid near-black,
  no backdrop/blur, very large names, gradient only on the revealed item.
- Styling never blocks engine/preview/struck-out/lock work.

## Tests
- `npm test` runs the engine checks (tests/run.js → src/Tests.js) and an API smoke test
  against mocked Apps Script services (tests/api-smoke.js). Fixtures come from
  `npm run fixtures`; never hand-edit src/Fixtures.js.
- src/Engine.js stays pure JS (no Apps Script services) so Node can test it.
- Engine tests run on fixtures and assert: no item over capacity; every rostered student
  gets exactly one result or "Needs teacher"; struck-out students block Phase C unless
  overridden; same seed reproduces identical results; follow-up picks never exceed
  capacity and only take items open in the student's own pool; a struck-out student who
  chooses No Preference lands in the Phase C fill; the final fill stays deterministic from
  seed + inputs with follow-up picks as inputs; the student-path builder never returns
  another student's name or email.

## File versioning
Applies to deliverables: any file Ken asks for to open or send outside the repo (docs,
exports, reports, handouts, generated data files). Source code and repo docs are exempt;
they use git history and get no version suffix.
1. Before creating, editing or rebuilding one, search the repo for its base name, ignoring
   the version suffix, and list every version found.
2. None found: create `base-name-v1.ext`.
3. Otherwise work only from the highest number (compare as numbers: v10 is after v9).
   If Ken names an older version, confirm before touching it.
4. To revise or rebuild, copy the newest to the next number and edit only the copy.
   Never overwrite or edit an older version.
5. Keep exact filenames Ken types and the names of existing files. In names you choose,
   use only letters, digits, spaces and `.` `_` `-`.

## Roadmap (not built yet)
- Popularity view: 1st-choice and top-5 counts per item per period.
- Re-run diff before accepting a re-roll.
- Locked-in pre-assignments: half built. The engine and tests support them
  (`settings.lockedIn`, phase Locked-in); the dashboard has no control to set them.
- Remove the unused `showRank` / `revealMode` settings from the Settings step (src change).
- Auxo adapter (roster step has a stub).
- Shared-pool mode tested on a cross-period fixture.
- Colleague-copy README.
- Release scripts so agents can't skip steps: tests inside the push scripts, a script that
  updates the /exec deployment and verifies it, a `deploy:real` with a typed-version prompt,
  and a check that `version-stamp.json` is committed.
