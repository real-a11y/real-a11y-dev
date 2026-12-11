---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/mcp": minor
"@real-a11y-dev/cli": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/storybook-addon": patch
---

While a modal dialog is open, the audit no longer reports `Missing <h1>` and `Missing <main>` for a page that has both. It says those two checks were skipped instead.

An open modal takes the rest of the page out of the accessibility tree: Chromium's, and the DOM producer's. The `heading-order` and `landmark-structure` rules then saw only the dialog and warned about an `<h1>` and a `<main>` the page does have. Now, while an exposed `dialog` or `alertdialog` with the `modal` state is open in the page's own document, the two absence checks are skipped. That covers a dialog opened with `showModal()`, and an `aria-modal="true"` dialog over a page made `inert` or `aria-hidden`. The skip needs a whole-page read (a native tree, or a DOM read of `document.body`; an audit scoped to one component is reported as before) and the page to be gone from the tree: an `aria-modal` dialog beside a page still in it, such as a cookie bar, hides nothing, and a missing `<h1>` there is still reported. Each skip carries a message:

```
Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.
```

Every other check still runs on what the tree shows: a second `<h1>` or `<main>`, a duplicate banner or footer, and a skipped heading level are still reported. A page whose `<main>` is hidden with no modal open still gets `Missing <main>`.

- **`@real-a11y-dev/testing`:** new `skippedChecks(root, rules?)` export, returning `SkippedCheck[]` (`{ rule, message }`), with the same arguments as `collectFindings`. `collectFindings` still returns `Finding[]`, and a skip is never a finding. The `assert*` helpers, `assertRules`, the matchers and the Playwright adapter never pass over a skipped check: they throw `A11yAssertionError`, listing any findings and then one `Not checked:` line per skip. They already failed on such a page with `Missing <h1>` or `Missing <main>`, so no passing test starts failing; only the message changes.
- **`@real-a11y-dev/mcp`:** `audit_page` and `inspect_page` print one `Skipped: Not checked: …` line per skipped check, after the issues (or after `No accessibility issues found.`). Skips aren't counted in the `N issue(s)` header. When there are issues, the JSON block also carries the skips as `skipped`; a page with no issues still prints no JSON block. `checkpoint_findings` keeps the skips, and `diff_findings` / `diff_checkpoints` leave a skipped check's finding out of both sides with a `Not compared: …` line, so opening a dialog never reads as fixing `Missing <h1>`. `export_checkpoint` writes the skips into the artifact, and `import_checkpoint` restores them. `renderAudit` takes the skips as an optional second argument.
- **`@real-a11y-dev/cli`:** `audit`, `inspect` and `snapshot` no longer print the two false warnings while a modal is open. They print the skip too: see the `cli` entry on skipped checks.
- **`@real-a11y-dev/react`, `@real-a11y-dev/inspector`, `@real-a11y-dev/storybook-addon`:** they carry the DOM producer, which now gives an open modal `dialog` or `alertdialog` the `modal: true` state, as Chromium does. No serializer prints `modal`, so no saved snapshot changes, and these packages' own output doesn't change.
