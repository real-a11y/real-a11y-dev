---
title: "Assertions — @real-a11y-dev/testing"
description: Structural accessibility assertions — collectFindings plus assertHeadingOrder, assertNoUnlabeledInteractive, assertDialogsLabeled, assertLandmarkStructure, assertUniqueInteractiveNames — over the semantic tree.
---

# Assertions

These throw `A11yAssertionError` with a descriptive message on failure. Designed for use directly in `it()` / `test()` blocks without wrapping in `expect()`.

Part of [`@real-a11y-dev/testing`](/packages/testing). Prefer the `expect(el).toHaveValidHeadingOrder()` form? See [Matchers](/packages/testing/matchers), which wraps these same checks.

## `collectFindings(root, rules?)`

The non-throwing primitive underneath every `assert*` helper. It runs the rules over a **single** tree extraction and returns **every** violation as a structured `Finding[]`, instead of throwing on the first. Reach for it to build a report, a custom matcher, or to feed an audit to another tool.

```ts
import { collectFindings, ALL_RULES } from "@real-a11y-dev/testing";

const findings = collectFindings(document.body); // all rules
const headingsOnly = collectFindings(document.body, ["heading-order"]);
```

`root` is a DOM `Element` **or** an already-extracted tree (`ExtractionResult`). Passing a pre-extracted tree runs the rules over the _same_ snapshot used for the serialized tree / outline / tab order, so a multi-view report can't be internally inconsistent on a page that changes between extractions.

Each `Finding` carries:

| Field | Meaning |
| --- | --- |
| `rule` | Which rule fired — one of `ALL_RULES` (below). |
| `severity` | `"error"` blocks use (unlabeled controls, unnamed tree items, tooltips, meters and progress bars, unlabeled dialogs); `"warning"` is triage-later (heading order, a missing main landmark, duplicate landmarks, images missing alt, form controls labeled only by `title`, controls that share a name). |
| `message` | Self-contained description of the problem. |
| `role` / `name` / `tagName` | The offending node, when the finding is node-scoped. |
| `locator` | Best-effort CSS selector path, so the element is findable. Inside a shadow root it starts from the host, then ` >>> ` (`#logo >>> a > img`). |
| `context` | Disambiguating `href` / nearest landmark, when available. |

### `ALL_RULES`

The full rule set `collectFindings` runs by default:

```ts
ALL_RULES;
// ["no-unlabeled-interactive", "label-title-only", "image-alt",
//  "heading-order", "dialog-labeled", "landmark-structure",
//  "unique-interactive-names"]
```

Pass a subset as the second argument to run only some. The five `assert*` helpers below are thin wrappers over `collectFindings` for one rule each.

## `skippedChecks(root, rules?)`

The checks `collectFindings` could not run on this tree, as `SkippedCheck[]` (`{ rule, message, reason }`). Takes the same `root` and `rules`, and returns `[]` when nothing was skipped. A skip is not a `Finding`: it has no severity and is never counted as an issue.

Two checks can be skipped, the **missing-`<h1>`** one (`heading-order`) and the **missing-`<main>`** one (`landmark-structure`). Each says the _page_ lacks something, and a tree can only say that when it holds the page. `reason` names what got in the way: `"modal"` or `"scoped"`. Every other check still runs on what the tree shows, so a second `<h1>` or `<main>`, a duplicate banner or footer, and a skipped heading level are still reported.

**`"modal"`: a modal dialog is open** (`showModal()`, or `aria-modal="true"` over a page made `inert` or `aria-hidden`). The rest of the page is out of the accessibility tree, so its absence there proves nothing. The **missing-`<h1>`** (`heading-order`) and **missing-`<main>`** (`landmark-structure`) checks are then skipped, not failed, and each skip says so: `Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.` The modal is read from the tree: a `dialog` or `alertdialog` with the `modal` state, which Chromium and the DOM producer both set, and nothing else of the page left in the tree. An `aria-modal` dialog beside a page still in the tree, such as a cookie bar, hides nothing, so a missing `<h1>` there is still reported.

**`"scoped"`: the tree was read from one element, not the page.** A component's `container`, a Playwright handle with a `rootSelector`, the CLI's `--root`. An element that holds no `<h1>` can't say the page has none, so the check is skipped: `Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.` An element that does hold an `<h1>`, or a `<main>`, is checked as usual. `document.body` and `document.documentElement` are the page, and so is a root the DOM tree widened to the page for an overlay mounted outside it.

```ts
import { collectFindings, skippedChecks } from "@real-a11y-dev/testing";

dialog.showModal();
collectFindings(document.body); // no "Missing <h1>" / "Missing <main>"
skippedChecks(document.body);
// [{ rule: "heading-order", reason: "modal", message: "Not checked: Missing <h1> — …" },
//  { rule: "landmark-structure", reason: "modal", message: "Not checked: Missing <main> — …" }]

const { container } = render(<Card />); // an <h2>, no <h1>, no <main>
collectFindings(container); // []
skippedChecks(container);
// [{ rule: "heading-order", reason: "scoped", message: "Not checked: Missing <h1> — …" },
//  { rule: "landmark-structure", reason: "scoped", message: "Not checked: Missing <main> — …" }]
```

The `assert*` helpers and matchers never pass over a skipped check: `assertHeadingOrder`, `assertLandmarkStructure` and `assertRules` throw, listing any findings first and then one `Not checked:` line per skip. Those assertions already failed on such a page, and on such an element, with `Missing <h1>` or `Missing <main>`, so only the message changed.

To assert on what a component holds without the two page checks, read the findings instead: `expect(collectFindings(container, ["heading-order"])).toEqual([])` passes for a component whose headings skip no level, with or without an `<h1>`.

## Leaving a subtree out (`exclude`)

Every helper on this page takes a last argument, `{ exclude }`: a list of CSS selectors for what to leave out before anything is checked, each match with everything under it. It is for what is on the page and not the page's, such as a dev overlay or a chat widget.

```ts
import {
  ALL_RULES,
  assertHeadingOrder,
  assertRules,
  collectFindings,
  listByRole,
  skippedChecks,
} from "@real-a11y-dev/testing";

const out = { exclude: ["#dev-overlay"] };

collectFindings(document.body, ALL_RULES, out);
skippedChecks(document.body, ALL_RULES, out);
assertHeadingOrder(document.body, out);
assertRules(document.body, ["heading-order", "landmark-structure"], out);
listByRole(document.body, "button", out);
```

**What is left is still the page.** A `container` that holds the app and not the overlay gets its two page checks [skipped](#skippedchecks-root-rules); `document.body` with the overlay left out gets them run. What was left out doesn't count: a page whose only `<h1>` is inside the list is reported as `Missing <h1>`. Nothing inside the list is judged by any rule.

Selectors match as `querySelectorAll` matches them in the root's document, never inside a shadow root or an `<iframe>`. One that matches nothing is not an error, since an overlay is often not mounted yet. A string that is not a selector throws `Invalid exclude: "!!".` A root that is inside the list throws a `TypeError` rather than pass on an empty tree: `assertHeadingOrder: the root element is inside what exclude leaves out, so there is nothing to read.` An already-extracted tree must have been read with the same list (`extract(root, "a11y", { exclude })`), or the helper throws.

**With a modal dialog open**, what is left after a cut could read either way, so the tree says which (`source.behindModal`). A page the app hid behind its own `aria-modal` dialog, with `inert` or `aria-hidden`, still has its two page checks skipped when the dialog is what was left out. A page that was never hidden still has them run when everything beside the dialog was left out. So does one whose hidden part is what was left out: with `exclude: ["#app"]` over an `inert` `#app`, nothing of the page is behind the dialog any more, and the two checks report what the list took, as they do with the dialog closed. A `showModal()` dialog is the exception: it hides the page with no mark on it, so the read can't say which part it hid, and the two checks stay skipped whatever the list took. The Playwright adapter's two trees decide the same way.

The matchers take the same option ([Assertion matchers](/packages/testing/matchers#assertion-matchers)), and so do the snapshots ([Leaving a subtree out](/packages/testing/snapshots#leaving-a-subtree-out)).

## `listByRole(root, filter)`

Lists every element in one category — `"link"`, `"button"`, `"form"`, `"landmark"`, `"image"`, or `"heading"` — as `role "name"` plus a best-effort locator, using the same role groups as the extension's filter tabs. Returns a formatted string; a token-efficient way to review one kind of element at a time.

```ts
import { listByRole } from "@real-a11y-dev/testing";

console.log(listByRole(document.body, "image"));
// img "Company logo"  [#logo]
// img  [main > figure:nth-of-type(2) > img]   ← no accessible name
```

The list shows every image in the tree, including an unnamed icon inside a named button. The `image-alt` rule does not report that one: a button's children are presentational in WAI-ARIA, so a screen reader meets the button by its name and never the icon.

## `assertNoUnlabeledInteractive(root)`

Throws if any interactive element (button, link, textbox, combobox, checkbox, radio, etc.), or any `treeitem`, `tooltip`, `meter` or `progressbar` (WAI-ARIA 1.2 requires a name for these), has an empty accessible name. A glyph, emoji, or `title=` on a button is a **non-empty** name (what a screen reader announces) and does **not** fail this assertion — same as axe-core `button-name`. Form controls labeled only by `title` are a separate warning, `label-title-only`, via `collectFindings` / `assertRules`, not this helper.

```ts
import { assertNoUnlabeledInteractive } from "@real-a11y-dev/testing";

test("all buttons are labeled", () => {
  render(<Toolbar />);
  assertNoUnlabeledInteractive(document.body);
});
```

Error message example:
```
A11yAssertionError: Found 2 accessibility issues:
  - Unlabeled interactive element: button <button> [#save]
  - Unlabeled interactive element: textbox <input> [form > input — in <form>]
```

## `assertHeadingOrder(root)`

Throws if:
- There is not exactly one `h1`
- Any heading level is skipped (e.g., `h2` followed directly by `h4`)
- The missing-`h1` check was skipped: a modal dialog is open, or `root` is one element of the page and holds no `h1` (see [`skippedChecks`](#skippedchecks-root-rules))

A `role="heading"` with a missing, empty or out-of-range `aria-level` is compared as level 2, the level browsers expose. A non-numeric value such as `abc` reads as level 1, as in Chromium. The missing attribute itself is reported by `toBeValidA11yTree`, not by this assertion.

```ts
assertHeadingOrder(document.body);
```

## `assertDialogsLabeled(root)`

Throws if any `dialog` or `alertdialog` element has no accessible name (via `aria-label` or `aria-labelledby`). A dialog's own text doesn't count: `<div role="dialog">Delete this project? <button>Cancel</button></div>` has no accessible name, because a screen reader announces a dialog only by the name its author gives it, so it throws.

```ts
assertDialogsLabeled(document.body);
```

## `assertLandmarkStructure(root)`

Throws if:
- There is no `main` landmark, or that check was skipped: a modal dialog is open, or `root` is one element of the page and holds no `main` (see [`skippedChecks`](#skippedchecks-root-rules))
- There is more than one `main` landmark
- There is more than one `banner` (header) landmark
- There is more than one `contentinfo` (footer) landmark

```ts
assertLandmarkStructure(document.body);
```

## `assertUniqueInteractiveNames(root)`

Throws if two controls of one role share an accessible name, so that a screen-reader user who hears only the name, in the Tab order or in a list of the page's buttons or links, can't tell them apart. The rule is `unique-interactive-names`, a `warning` in `collectFindings`: no specification requires unique names, so it is best practice (WCAG 2.4.6 Headings and Labels, 2.4.9 Link Purpose (Link Only)), not a conformance failure.

- **Buttons, links, checkboxes and switches** are compared across the whole page, whichever landmark or region they sit in.
- **Radios, options, tabs, menu items and tree items** are compared only within their own container (a `radiogroup` or a `<fieldset>` with a legend, a list box, `<select>` or labelled `<optgroup>`, a tab list, a menu, a tree's level), which a screen reader announces as focus enters it. The same "Yes" radio under two questions passes; two "Large" radios in one group don't. A group with no name is only a wrapper, announced as nothing: two "Rename" items in two unnamed groups of one menu are compared, and so are radios in two unnamed fieldsets. An item an `aria-owns` claims belongs to its owner. A radio in no group is compared across the page.
- **Text fields aren't compared**: a billing and a shipping fieldset can each have a "City".
- **Links to the same `href` don't count**: they are one destination, and so are a path and an absolute URL with that path (`/docs` and `https://example.com/docs`). Links of one name that go to two places are all reported. A `href="#"` or `javascript:` link goes nowhere in particular, so two "Delete" links with `href="#"` are reported, and so are a `tel:` and an `sms:` link to one number.
- **The comparison ignores case, spacing and states** (an expanded and a collapsed "Options" are two "Options"), and ignores **descriptions**: an `aria-describedby` that differs doesn't make two names unique, because the Tab order and an elements list don't read it.
- **Each frame is compared on its own** in a native tree, and so is each player or field that draws controls of its own: every `<video controls>` has a "play" and every date input a "Show date picker" in Chromium's tree, and no page can rename them.
- Unnamed controls are `assertNoUnlabeledInteractive`'s to report, not this rule's. Nor are names strict mode withheld: two `[redacted]` names say nothing about whether the real ones match.

```ts
import { assertUniqueInteractiveNames } from "@real-a11y-dev/testing";

document.body.innerHTML = `
  <main>
    <section aria-label="Requests">
      <p>Ana</p><button>Accept</button>
      <p>Luis</p><button>Accept</button>
    </section>
  </main>`;
assertUniqueInteractiveNames(document.body);
```

Each control gets a finding of its own, with its locator and the landmark it is in:

```
A11yAssertionError: Found 2 accessibility issues:
  - Duplicate accessible name: another button is also named "Accept". A screen-reader user who hears only the name can't tell them apart; give each a name of its own (best practice, WCAG 2.4.6 and 2.4.9). [body > main > section > button:nth-of-type(1) — in <region "Requests">]
  - Duplicate accessible name: another button is also named "Accept". A screen-reader user who hears only the name can't tell them apart; give each a name of its own (best practice, WCAG 2.4.6 and 2.4.9). [body > main > section > button:nth-of-type(2) — in <region "Requests">]
```

To fix one, give each control a name of its own, for example by adding its row's or card's text with `aria-labelledby` (`aria-labelledby="accept-ana ana"`), or visually hidden text inside the button.

## `A11yAssertionError`

All five assertions throw this error type on failure. Import it to catch or assert against it directly:

```ts
import type { A11yAssertionError } from "@real-a11y-dev/testing";
```

## See also

- [Matchers](/packages/testing/matchers) — the same checks as `expect` matchers with `.not` negation
- [Playwright adapter](/packages/testing/playwright) — run these assertions against a real browser
