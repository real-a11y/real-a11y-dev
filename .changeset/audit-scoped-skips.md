---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": patch
---

An audit of one element no longer says the page has no `<h1>` or no `<main>`. Two checks report an absence, `Missing <h1>` (`heading-order`) and `Missing <main>` (`landmark-structure`), and both are claims about the page. A tree read from one element can't make them: the page may have both, outside it. They are now **skipped** there, as they already were behind an open modal dialog, and the skip says why:

```
Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.
```

An element that holds an `<h1>`, or a `<main>`, is checked as before. So is everything else the two rules look at inside it: a skipped heading level, a second `<h1>`, two `<main>`s, a duplicate banner or footer. `document.body` and `document.documentElement` are the page, and a whole-page audit is unchanged.

**`testing`: what changes when you pass a container.**

- `collectFindings(container)` no longer returns `Missing <h1>` or `Missing <main>` for an element that is not the page and holds neither. `skippedChecks(container)` returns them instead. If you count or snapshot findings from a container, expect two fewer; pass `document.body` to check the page.
- `assertHeadingOrder`, `assertLandmarkStructure`, `assertRules` and the `toHaveValidHeadingOrder()` / `toHaveValidLandmarks()` matchers still fail there, with the `Not checked:` line in place of `Missing <h1>` / `Missing <main>`. A check that did not run never passes, so no test changes from fail to pass or back; only the message moves. A test that matches on the text `Missing <h1>` from a container needs `document.body`, or the new text.
- That makes a component's headings checkable on their own: `expect(collectFindings(container, ["heading-order"])).toEqual([])` passes for a component whose headings skip no level, with or without an `<h1>`.
- The Playwright adapter does the same with either tree: a handle with a `rootSelector` that holds no `<h1>` rejects `assertHeadingOrder()` with the `Not checked:` line.
- `SkippedCheck` gains `reason`: `"modal"` (a modal dialog hid the page) or `"scoped"` (the tree was read from one element).

**`cli`: a scoped audit stops failing on what is outside its root.**

- `audit --root <selector>`, `inspect --root`, and a page read at its `rootSelector` or `defaults.root` print two `Skipped:` lines where they reported two findings, when the root holds no `<h1>` or `<main>`. A skip is not a finding: it is out of the totals and never trips `--fail-on`. A root that is empty in the accessibility tree now audits clean, with its warning on stderr, where it failed `--fail-on warning` on the two absences.
- `skipped` entries in `--format json`, in the snapshot artifact and on `--format jsonl` lines carry `reason`. An artifact from an earlier release has none, and is read as `"modal"`, which is what every skip was.
- `diff` says nothing about a check both captures skipped because both read the page at a root: neither could hold the finding. When only one side did, the page lists it as before, with the reason: `not compared: Missing <h1> — the check was skipped on the PR (the read was scoped to one element), so it reads as neither fixed nor new`. `notCompared` entries in `--format json` carry `reason`, unless the two sides skipped the check for different reasons.
- **A baseline entry for `Missing <h1>` or `Missing <main>` on a page read at a root goes stale**, since the check no longer runs there: `snapshot --baseline` reports it and `snapshot --update-baseline` prunes it. An entry for a check a modal dialog skipped is still kept, as before.
- `diff --baseline` now passes each page's skipped checks to the baseline, as `snapshot --baseline` does. It reported an entry for a check a modal dialog skipped on the PR as stale.

`mcp` re-releases the bundled engine. As of this release its tools can read one element too (`rootSelector`), and an audit read there skips the same two checks. A diff against an imported artifact that the CLI captured at a root words the note with the new reason.
