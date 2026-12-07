# Kleros: project rules

Kleros is a ranked-preference draft app (random serial dictatorship; serial dictatorship
when ordered by timestamp) for Ken Tinsley's classroom (Palo Alto High School),
part of a Greek-named Apps Script suite (Themis = grader, Auxo = gradebook, Argus = Doc
progress, Hestia). Students rank up to 5 items; Kleros assigns items by draft and shows
results on a projector. First use: Supreme Court First Amendment cases, but every draft
is configured through a setup flow, so any pick list works.

## Stack
- Google Apps Script + Google Sheets + clasp (`@google/clasp` pinned to 3.4.1).
- Frontend: plain HTML/CSS/JS served by HtmlService as a web app. **No React.**
- Icons: Tabler Icons via jsDelivr CDN. Fonts: Space Grotesk (display), Figtree (body).
- Web app runs as the deploying user (ktinsley@pausd.org). Teacher dashboard is gated to
  an allowlist of staff emails in Script Properties (default `ktinsley@pausd.org`).
- Source lives in `src/` (clasp `rootDir`).

## Terminology
- In docs and code comments, call the mechanism a "ranked-preference draft (random serial
  dictatorship; serial dictatorship when ordered by timestamp)". Don't call it "ranked-choice"
  (that means instant-runoff voting).
- Student-facing UI text (projector, phase 2 student page) just says "draft".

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
  the lights on (large type, high contrast, solid near-black background, no blur).
- Source response sheets and Forms are read-only. Never modify them.

## Fixture / real split (Hestia pattern)
- `.clasp.json` points at the **dev** Apps Script project. It runs on fixture data and a
  dev "Kleros Data" sheet and shows a visible fixture banner (teal or amber, never violet).
- `.clasp.real.json` points at the **production** project, which reads the live Form
  response sheet. Push with `npm run push:real`.
- Mode and IDs live in Script Properties (`KLEROS_MODE` = `fixture` | `real`,
  `KLEROS_DATA_SHEET_ID`, `TEACHER_ALLOWLIST`), never hard-coded per environment.
- The Kleros Data sheet is created by `setupDataSheet()` (src/Setup.js), run once from
  the editor; clasp cannot create a standalone Sheet. IDs are recorded in README.md.
- `clasp push` silently skips in a non-TTY shell when `appsscript.json` changed; use
  `clasp push --force`.
- A `deploy:real` script (modeled on Themis's `deploy_real_v1.js`) comes later.

## Data model (Kleros Data spreadsheet; long tables keyed by DraftID)
- Drafts: DraftID | Name | CreatedAt | Status (Setup/Previewed/Locked) | SourceSheetID |
  SourceTab | FieldMapJSON | SettingsJSON | Seed
- Roster: DraftID | Email | FirstName | LastName | Period | Source (Auxo/Schoology/Manual)
- Items: DraftID | Item | Capacity (default 1) | Pool (period name or "Shared") | Tags
- Submissions: DraftID | Email | Timestamp | Period | Choice1..Choice5 | Included | ExcludeReason
- Results: DraftID | Email | Period | Label | Item | RankReceived | Phase
  (Chooser/TeacherAssigned/NoPreference/Locked-in) | Status
- AuditLog: DraftID | Step | Period | Email | Phase | OrderPosition | ChoicesJSON |
  OpenItemsBeforeJSON | Result | Note. It must let anyone replay why each student got
  what they got; the phase 2 student view reads it.

## Draft engine rules
- Normalize each list: trim, drop blanks, drop repeats (keep first), first sentinel
  ("No Preference - Surprise Me" by default; editable) ends the list. Empty list or no
  submission = No Preference. Item strings are exact, including difficulty asterisks.
- Run per pool (per period by default; "Shared across periods" is a setting).
- Phase A Choosers: seeded random (default) or timestamp order; each takes highest-ranked
  item with open capacity.
- Phase B Struck out: choosers with none of their items open are held as "Needs teacher";
  Ken assigns by dropdown. Phase C waits unless Ken clicks "Override: fill now" (logged).
- Phase C No Preference fill: seeded random order, random open item.
- Deterministic from seed + inputs. Re-roll needs a confirm dialog and an AuditLog note.
- Submission cutoff and duplicate handling (latest before cutoff wins) keep excluded rows
  visible with an ExcludeReason.

## Phase 2 (design for it, don't build)
Student page via QR on the projector: reads `Session.getActiveUser().getEmail()` and shows
only that student's own draft path from AuditLog. Never expose other students' choices.

## Working conventions
- Commit and push only when asked. No real data in commit messages.
- Engine tests run on fixtures and assert: no item over capacity; every rostered student
  gets exactly one result or "Needs teacher"; struck-out students block Phase C unless
  overridden; same seed reproduces identical results.
