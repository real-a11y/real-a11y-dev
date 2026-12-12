---
id: R5
suite: regression
scenario: "CLI `snapshot` → `diff` round-trip, incl. --md, --explain, --only, --fail-on"
area: CLI
type: Automated
priority: P0
status: Active
validFrom: "cli ≥ 0.1.0-beta.1. Note: native-producer artifacts re-fingerprint from browser 0.1.0-beta.12 (findings gained locators) — re-baseline once, don't file it. Step 12 (`meta.states`, `--no-states` and diff's warning) is from cli ≥ 0.1.0-beta.14"
validUntil: ""
expected: "snapshot writes a schema-valid artifact; diff of identical artifacts → exit 0 + no changes; a tab-stop change is reported as NOT COMPARED, never as removals — the artifact carries no tabs view since #258"
twin: D3
covers:
  - cli.commands.snapshot
  - cli.commands.diff
  - cli.commands.snapshot.flags.--no-states
notion: "https://app.notion.com/p/3aa1c354b0b581488056fb7ec111c33d"
---

## Steps

1. `real-a11y snapshot <url> -o base.json`
2. Validate `base.json` — `schemaVersion`, `pages[]`, findings carrying `v1:`
   fingerprints
3. `real-a11y diff base.json base.json` — identical inputs
4. Change the page: **add one tab stop** near the top, then
   `real-a11y snapshot <url> -o pr.json`
5. `real-a11y diff base.json pr.json` — and read what it says about the **tabs**
   axis specifically
   - **(5b)** Diff a **pre-#258 artifact** (one that carries a tabs view) against a
     current one, if you have one to hand — this is the upgrade path real users hit
     once
6. `real-a11y diff base.json pr.json --explain`
7. `real-a11y diff base.json pr.json --only findings`, then `--only views`
8. `real-a11y snapshot <url> --md -o report.md`
9. `real-a11y diff base.json pr.json --fail-on never`
10. Fix the violation, re-snapshot, diff again
11. `real-a11y snapshot <url> --root main`
12. On a page with a checked checkbox: `real-a11y snapshot <url> -o with.json`,
    then `real-a11y snapshot <url> --no-states -o without.json`; read both
    artifacts' `meta.states` and the checkbox's tree line, then
    `real-a11y diff without.json with.json`
13. A page with **no `<h1>` and no `<main>`** and a button that calls
    `showModal()` on a `<dialog>`. `real-a11y snapshot <url> -o closed.json`;
    then the same page with the dialog opened on load
    (`<script>dlg.showModal()</script>`), `real-a11y snapshot <url> -o open.json`
    and `real-a11y audit <url> --fail-on warning`; then
    `real-a11y diff closed.json open.json --fail-on warning`

## Expected

- **3** — exit `0`, "no changes"
- **5** — **no tabs-axis entries at all**, and the report says why: `skippedViews`
  includes `tabs`, rendered as "Not compared: the tabs view". The added stop is
  invisible to `snapshot`/`diff` since #258 — that is the documented loss, and the
  assertion is that it reads as _not measured_ rather than as nothing-focusable.
  Neither side measured it, so the note points at `real-a11y tabs <url>` and does
  **not** advise re-capturing, which would change nothing (from cli 0.1.0-beta.11;
  earlier releases print the re-capture advice here too)
- **5b** — same: the axis is skipped, **not** reported as N stops removed. One
  side measured tab order and the other didn't; `meta.views` is what lets the
  differ tell those apart. A run that emits "Keyboard tab stop removed" here is
  the regression this guard exists for. The note names the side that measured it
  ("only the base snapshot measured it") and advises re-capturing both sides with
  the same version
- **6** — explains _why_ each entry classified as it did
- **7** — filters to that axis only
- **8** — readable Markdown for a PR comment
- **9** — reports, exits `0`
- **10** — the fixed finding classifies as **fixed**, not fixed-plus-new. Identity
  survives locator churn: re-indentation and a renumbered `:nth-of-type` must not
  re-identify a finding
- **11** — refused, exit `2`, with an explanation rather than the parser's
  "Unknown option": a snapshot reads each page at its own `urls[].rootSelector`,
  and one `--root` across the set would re-key every page. From cli ≥ 0.1.0-beta.17 a
  route's `rootSelector` (else `defaults.root`) scopes its page again and is
  recorded as the page's `root` and in its `id` (R56). On 0.1.0-beta.3 to
  0.1.0-beta.16 the refusal says _whole-document_ instead, and a config that
  sets a `rootSelector` warns on stderr, names the routes, and reads the whole
  page: the old behaviour, not a fail
- **12** — `with.json` records `meta.states: true` and prints
  `checkbox "…" {checked}`; `without.json` has no `meta.states` and prints the
  line without its block. The diff warns on stderr that only the PR snapshot
  carries `{…}` states blocks, and the structural section shows the checkbox
  line as changed; findings are unaffected. The same warning is what a baseline
  captured on cli 0.1.0-beta.13 or earlier gets on its first diff against a newer
  capture

- **13** — `open.json`'s page has no `Missing <h1>` / `Missing <main>` finding
  and a `skipped` array with both checks, each `"reason": "modal"`. `audit` prints two
  `Skipped: Not checked: Missing <…> — a modal dialog is open, …` lines, then
  `No accessibility issues found.`, and exits `0`. The diff lists
  `not compared: Missing <h1> — the check was skipped on the PR (a modal dialog
  was open), …` (and the same for `<main>`), reports `0 new · 0 changed · 0 fixed`
  and exits `0`. From cli ≥ 0.1.0-beta.17. On 0.1.0-beta.16 and earlier the open
  page reports both `Missing` warnings and the diff shows them unchanged, which is
  the old behaviour, not a fail of this row

## Why this exists

This is the CI-diff-bot story end to end, and its value rests entirely on
**finding identity**. A diff that reports "47 changed" when one thing changed gets
ignored, and an ignored gate is no gate.

Two identity traps to check deliberately:

- **Locator churn** (10) — the fingerprint strips `:nth-of-type(N)` from path
  anchors precisely so an inserted sibling doesn't re-identify everything after it.
- **Anchor changes across producers** — there is no `--producer` flag any more
  (#258 removed the axis), so this trap is now a one-time upgrade artifact rather
  than a thing you can trigger by choice: an artifact captured before the
  migration and diffed against one captured after may re-fingerprint. Expected
  once, on that boundary; not a regression. Compare like with like.
- **A skipped axis must never read as an empty one** (5, 5b) — the sharpest
  version of the identity problem, and the reason the migration needed a schema
  change rather than just omitting a field. `parseSnapshotArtifact` used to coerce
  a missing `tabs` back to `""`, which would have turned "we didn't look" into
  "nothing is focusable here" on every page of the first upgrade diff.

## Notes

**Revisited after the producer migration (#258)**, which this row was flagged to
wait for. `snapshot` is native and a native page omits the tabs view entirely, so
steps 4–5 no longer test what they were written to test: adding a tab stop
produces no tabs-axis diff at all. That is the accepted loss — and the thing now
worth asserting is that the diff _says so_ (`skippedViews`, "Not compared: the
tabs view") rather than reporting every stop as removed, which is what an
empty-string tabs view would have done. The single-`+`-line property still exists,
one surface over, on `real-a11y tabs --format json`; see R4 step 8.
