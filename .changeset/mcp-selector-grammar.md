---
"@real-a11y-dev/mcp": minor
---

A `rootSelector` now says what an element is and where it is, never what state it is in. Every read withholds what a user typed into a field and what they chose in one, and a selector answers one question whatever the read prints: does it match. `input[type=password][value^="4"]` matched a password field that mirrors its value into the attribute, as React's do, only while the password started with 4, and `:placeholder-shown` or `:checked` said whether a field was filled or a box ticked, one bit per call.

```
rootSelector "input:checked" uses :checked. A rootSelector says what an element is and where it is, never what state it is in: …
```

**Breaking change: a `rootSelector` outside this grammar is refused**, as a tool error that names the part, on every tool that takes one (`audit_page`, `inspect_page`, `get_semantic_tree`, `get_heading_outline`, `list_elements`, `checkpoint_findings`, `checkpoint_tree`, `get_tab_order` and `start_timeline`), with or without `REAL_A11Y_REDACT_INPUT=1`, and before anything reaches the page.

**Migration:** name the element by what it is and where it is: `#checkout`, `main > form`, `[data-testid="cart"]`, `form:has(> button)`. A selector that keeps to that reads exactly what it did.

- **Taken:** type, id, class and attribute selectors, `*`, the combinators, `:is()`, `:where()`, `:not()`, `:has()`, `:lang()`, `:root`, `:scope`, and the `:nth-*`, `:first-*`, `:last-*` and `:only-*` pseudo-classes.
- **Refused:** every other pseudo-class (`:checked`, `:placeholder-shown`, `:valid`, `:autofill`, `:focus`, `:empty`, `:dir()`, …), every pseudo-element, and an attribute selector on `value`, `checked`, `selected`, `aria-checked`, `aria-selected`, `aria-pressed`, `aria-current`, `aria-valuenow`, `aria-valuetext` or `aria-invalid`, by presence or value. Also on one that can point at the chosen item: `tabindex`, `autofocus`, and the ARIA attributes that name another element by id (`aria-activedescendant`, `aria-labelledby`, `aria-controls` and the like), and on `aria-description`. With `REAL_A11Y_REDACT_INPUT=1` also one on `href`, `src`, `poster` or `id`, which strict mode withholds inside a rich-text editor; an id selector (`#checkout`) is taken. What `:is()`, `:not()`, `:has()` and `:nth-child(… of …)` hold is held to the same rule.
- **Read as Chromium reads it.** An escape (`:\63 hecked`), a comment or a change of case names what it names, and what Chromium keeps of a forgiving `:is()` list after a part it can't parse is checked too.
- **An imported checkpoint's root too.** `import_checkpoint` keeps an artifact as written; `diff_findings` refuses to read the page at a root outside the grammar, and says to save a new checkpoint.
- **What it can't close.** A page that copies a choice into an attribute or a class of its own (`data-state="checked"`, `.is-filled`, a `title` on the chosen option alone) still answers a selector on it. The CLI's `--root` and the Playwright adapter's `rootSelector` are the operator's and the test author's own input, and take any selector.
