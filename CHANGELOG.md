# Kleros changelog

Newest first. Middle number for a feature, last number for a fix. Every version bump gets
an entry here in the same commit (see AGENTS.md, "Definition of done").

## Unreleased (tooling and docs only, no app change, no version bump)

- One release command: `npm run release -- "what changed"` runs the tests and version
  rules, pushes, checks every file landed, moves the live /exec link to a new saved
  version (no more new deployments), commits the stamp and pushes to GitHub.
  `npm run release:real` does the same for production, only from main and only with
  Ken's typed version. `npm run deploy` and `npm run push:real` are gone.
- The version check now also requires a CHANGELOG entry and reads the stamp committed in
  git, so a fresh Codespace can't miss an unbumped change.
- `npm test` also tests the release pipeline itself, against a fake clasp.
- AGENTS.md starts with the working rules: session start, a Definition of done built
  around the release command, production rules and gotchas. Stale spec parts fixed.
- Deployment IDs removed from README (public repo); the release finds the live one by
  its `LIVE` label.

## 0.6.4 (2026-12-07)

- Projector: once a period's final fill has been revealed, the show opens straight to the
  final board.

## 0.6.3 and earlier

- Draft engine, setup wizard, dashboard, presentation mode, student page and follow-up
  picks. See git history before this changelog started.
