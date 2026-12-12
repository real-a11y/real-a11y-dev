---
id: R13
suite: regression
scenario: "Testing pkg — all 5 assertions + the matchers entry points, pass AND fail correctly"
area: Testing
type: Automated
priority: P0
status: Active
validFrom: "testing ≥ 0.1.0-beta.11. Exercise every matcher entry point: ./matchers, ./matchers/vitest, and — from the FIRST release after 0.1.0-beta.15 — ./matchers/jest and ./matchers/jest-globals, neither of which existed before that (Jest's augmentation shipped unconditionally from ./matchers, and never covered the `@jest/globals` shape at all). Their TYPES are R36; this row is runtime behaviour. `assertUniqueInteractiveNames` and `toHaveUniqueInteractiveNames` (step 10) exist from testing 0.1.0-beta.25. The engine behind these lives in `audit`, which is now PRIVATE and bundled — so assert against `@real-a11y-dev/testing` only; there is no `audit` version to pin, and importing it is the failure."
validUntil: ""
expected: "each assert* passes on good markup and throws A11yAssertionError naming the offender on bad; matchers register and read well"
twin: D5
covers:
  - packages.@real-a11y-dev/testing
  - packages.@real-a11y-dev/audit
notion: "https://app.notion.com/p/3aa1c354b0b581a18eb8e2d4266bbc66"
---

## Steps

For each of the five assertions, run it **twice** — once on markup that should pass,
once on markup that should fail:

| Assertion                        | Fails on                                                       |
| -------------------------------- | -------------------------------------------------------------- |
| `assertNoUnlabeledInteractive`   | an empty-name control (icon `<svg>` with no name). Glyph / emoji text and `title=` on a **button** pass — accname is non-empty, same as axe `button-name` |
| `assertHeadingOrder`             | a page whose first heading is `<h2>`, and one that skips h2→h4 |
| `assertDialogsLabeled`           | `role="dialog"` with no accessible name — including one whose only text is loose content beside its buttons (step 9) |
| `assertLandmarkStructure`        | no `<main>`, and two `<main>`s                                  |
| `assertUniqueInteractiveNames`   | two `<button>Accept</button>`, and two links named "Read more" with different `href`s (step 10) |

1. Each assertion on good markup
2. Each assertion on bad markup — read the **message**, not just the throw
3. `assertRules(root, [...])` with a rule subset
4. Register the matchers from `@real-a11y-dev/testing/matchers` (plus the
   types-only entry for the runner in hand — `/matchers/vitest`,
   `/matchers/jest` or `/matchers/jest-globals`) and exercise:
   `toHaveNoUnlabeledInteractive`,
   `toHaveValidLandmarks`, `toHaveValidHeadingOrder`, `toHaveLabeledDialogs`,
   `toHaveUniqueInteractiveNames`, `toHaveTabSequence`. The remaining two —
   `toBeValidA11yTree` and `toMatchA11yContract` — are **R34**, which is where
   their behaviour lives; here just confirm all eight register
5. Each matcher **negated** (`.not`) on markup where that reads true
6. Feed a matcher something that isn't an element — then feed the **same** value
   to the bare `assert*` function behind it, and compare. That gap is **R33**
7. Read a failure message as if you'd never seen the codebase
8. `assertNoUnlabeledInteractive` on the three icon-button shapes that ship in
   real products: an `<svg>` child, a glyph or emoji as the button's text
   (`⬇`, `🗑`), and `title=` with no other name
   - **8b** — the same on controls named by an image inside them: a logo link
     `<a href="/"><img alt="Home"></a>`, a button holding
     `<svg><title>Close</title></svg>`, and a glyph marked as an image with no
     label, `<button><span role="img">★</span></button>`
9. `assertDialogsLabeled` on
   `<div role="dialog">Delete this project? <button>Cancel</button></div>`, then
   on the same dialog with `aria-labelledby` pointing at an `<h2>` holding that
   sentence
10. `assertUniqueInteractiveNames` on
    `<main><section aria-label="Requests"><p>Ana</p><button>Accept</button><p>Luis</p><button>Accept</button></section><section aria-label="Menu"><button aria-expanded="false">Options</button><button aria-expanded="true">Options</button></section></main>`,
    then on each of these, which should pass: the same buttons named "Accept Ana"
    and "Accept Luis"; two links `<a href="/p/1">Blue mug</a>` to one `href`;
    a "Yes" and a "No" radio in each of two `<fieldset>`s. Last, give the two
    "Accept" buttons different `aria-describedby` descriptions
11. A modal dialog over a hidden page:
    `<main inert><h1>Orders</h1></main><div role="dialog" aria-modal="true" aria-label="Edit order"><button>Save</button></div>`.
    Call `collectFindings(root)`, `skippedChecks(root)`, `assertHeadingOrder(root)`,
    `assertLandmarkStructure(root)` and `expect(root).toHaveValidLandmarks()`.
    Then remove the dialog and call `assertLandmarkStructure(root)` again
12. An element that is not the page: put `<h2>Card</h2><h3>Details</h3>` in a
    `<div>` appended to `<body>`, and call `collectFindings(div)`,
    `skippedChecks(div)`, `assertHeadingOrder(div)` and
    `expect(div).toHaveValidLandmarks()`. Then the same four on
    `document.body`

## Expected

- **1** — passes silently
- **2** — throws `A11yAssertionError` **naming the offending element** — role, tag,
  and locator. "Assertion failed" is a failure of this test even though the
  assertion technically fired
- **4** — all register and pass/fail correctly under both Vitest and Jest. None
  of the three types-only entries may do anything at runtime: importing one
  must not change a single result here
- **5** — negation reports sensibly; a matcher that only works positively is
  half-built
- **6** — throws on bad input rather than silently passing. A matcher that quietly
  accepts `undefined` reports every page as clean. The matcher half of this
  always passed; the `assert*` half did not until the release after
  0.1.0-beta.15, which is the whole reason R33 exists — both halves reject now
- **7** — the message says what's wrong, where, and ideally what to do. These are
  read by people who did not write the rule
- **8** — the `<svg>` case is caught. The glyph and `title=` **button** cases
  are **not**, matching axe `button-name`. A form `<input title="…">` with no
  `<label>` is `label-title-only` (warning), not this assertion — that rule is
  **R37**. The table above used to say this assertion "fails on an icon-only
  `<button>`"; that is only true for an empty name.
- **8b** — the logo link and the `<svg>` button **pass**: an image lends the
  name its `alt` or `<title>` gives it, as in Chromium. The `role="img"` glyph is
  **caught**, because an image lends its name, never its content. From testing ≥
  0.1.0-beta.20. On 0.1.0-beta.19 and earlier the link
  and the `<svg>` button throw and the glyph passes. That is the old behaviour
  reproduced, not a fail of this row.
- **9** — the loose-text dialog **throws**
  `Dialog (role dialog) has no accessible name.` with its locator; the
  `aria-labelledby` one passes. From testing ≥ the first release after
  0.1.0-beta.16. On 0.1.0-beta.16 and earlier the first call passes, because the
  DOM producer named the dialog "Delete this project?" from its loose text. That
  is the old behaviour reproduced, not a fail of this row.
- **10** — the first call **throws** one line per control, four in all: two
  `another button is also named "Accept"`, each with its own locator and
  `in <region "Requests">`, and two for "Options", whose different
  `aria-expanded` doesn't tell them apart. The three variants pass. The
  `aria-describedby` variant still **throws**: a description doesn't make a name
  unique. `collectFindings(root)` reports the same four as `warning`s, since
  the rule is in `ALL_RULES`. From testing ≥ 0.1.0-beta.25; on
  0.1.0-beta.24 and earlier the helper doesn't exist and
  `collectFindings` reports only the missing `<h1>`. That is the old surface,
  not a fail of this row.

- **11** — `collectFindings` has no `Missing <h1>` or `Missing <main>`.
  `skippedChecks` returns two entries, `{ rule: "heading-order", … }` and
  `{ rule: "landmark-structure", … }`, each message starting `Not checked:` and
  ending "Audit again with the dialog closed." Both assertions and the matcher
  **throw**, with the `Not checked:` line, never pass. With the dialog removed,
  `assertLandmarkStructure` throws `Missing <main>` as before. From testing ≥
  0.1.0-beta.27; on 0.1.0-beta.26 and earlier `skippedChecks` doesn't exist and
  the assertions throw `Missing <h1>` / `Missing <main>`, which is the old
  behaviour reproduced, not a fail of this row.

- **12** — on the `<div>`, `collectFindings` is `[]` and `skippedChecks`
  returns two entries with `reason: "scoped"`, each message starting
  `Not checked:` and ending "Read the whole page to check." The assertion and
  the matcher **throw** with the `Not checked:` line: one element can't say
  the page has no `<h1>`, and a check that didn't run never passes. On
  `document.body`, `skippedChecks` is `[]`, `collectFindings` reports
  `Missing <h1>` and `Missing <main>`, and both throw with those. So run the
  table's missing-`<h1>` and missing-`<main>` rows on `document.body` to read
  the `Missing …` message. From testing ≥ 0.1.0-beta.27, as step 11; on
  0.1.0-beta.26 and earlier the `<div>` reports both `Missing` findings.

## Why this exists

An assertion library's failure message _is_ its product — the pass path is trivially
right and tells nobody anything. Step 2 is the real test.

Step 8b guards the opposite error. The DOM producer read only a link's text,
so every logo link threw: the first defect the beta.19 dogfood found from npm.

Step 9 guards a false pass of the same shape. A dialog with a sentence beside
its buttons looks labeled, and the DOM producer used to agree, naming it from
that sentence, while Chromium and a screen reader give it no name at all. So
`assertDialogsLabeled` passed exactly the unlabeled confirm dialog it exists to
catch.

Step 10 guards a check people had been writing by hand. Before the rule, the
way to catch two "Accept" buttons was to split `tabSequenceSnapshot()` into
lines and look for repeats, and beta.24's `{…}` states block quietly broke it:
`button "Options" {expanded=false}` and `button "Options" {expanded}` are two
different lines, so two same-named toggles passed.

Step 11 guards both directions at once. While a modal is open the page is out
of the tree, so the audit used to report a missing `<h1>` and `<main>` the page
has. Dropping those warnings silently would have the opposite fault: an
assertion that passes over a check it never ran.

Step 6 guards the worst outcome available here: a matcher that accepts junk and
passes turns an entire suite into decoration, and it does so silently and
permanently.
