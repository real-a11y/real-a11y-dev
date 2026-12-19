---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

`exclude` leaves part of the page out of a test's reads: a dev overlay, a mock-response switcher, a chat widget. It is a list of CSS selectors, and every match goes with everything under it. In jsdom it is an option of each helper, and in Playwright an option of `attach()`, with either tree:

```ts
import { assertHeadingOrder, outlineSnapshot } from "@real-a11y-dev/testing";

const out = { exclude: ["#dev-overlay"] };
assertHeadingOrder(document.body, out);
expect(outlineSnapshot(document.body, out)).toMatchSnapshot();
```

```ts
const sn = await attach(page, { exclude: ["#dev-overlay"] });
await sn.assertHeadingOrder();
expect(await sn.tabSequenceSnapshot()).toMatchSnapshot();
```

```
Excluded: #dev-overlay

h1 Orders
```

- **What takes it.** `treeSnapshot`, `outlineSnapshot`, `tabSequenceSnapshot` and their boxed forms; `extract`; `collectFindings`, `skippedChecks`, `listByRole`, `assertRules` and the five `assert*` helpers, as a last argument (`AuditOptions`, a new exported type); the five audit matchers, `toHaveTabSequence` and `toBeValidA11yTree`; `flow().expectTree`. On a handle from `attach(page, { exclude })`, every snapshot and assertion.
- **What is left is still the page.** The missing-`<h1>` and missing-`<main>` checks run, where a `container` or a `rootSelector` that holds everything but the overlay gets them skipped. What was left out doesn't count: a page whose only `<h1>` is in the list is missing one. A name that reads text from what was left out, through `aria-labelledby`, is kept, and the tab sequence lists the stops that are left.
- **A snapshot says what its read left out.** It opens with one `Excluded: <selector>` line per selector, then a blank line, so a changed list shows in the snapshot. The line has no count, where the CLI's has one: a selector that matches nothing is not an error, and a committed snapshot stays the same whether or not the overlay was mounted. The tree's `source.exclude` has the counts, and a snapshot of a tree that `extract` read with a list opens with the same lines, whether or not the list is passed again. `numberTabStops` numbers under the header, and `toMatchA11yContract` reads a snapshot string past it.
- **Selectors match as `querySelectorAll` matches them**, in the page's own document and never inside a shadow root or an `<iframe>`. A string that is not a selector throws: `Invalid exclude: "!!".` in jsdom, `exclude "!!" is not a valid CSS selector.` from a handle.
- **A root inside the list throws** rather than read as empty, in jsdom (`assertHeadingOrder: the root element is inside what exclude leaves out, so there is nothing to read.`) and on a handle (`rootSelector "#dev-overlay button" names an element inside what exclude leaves out.`). `document.body` and `document.documentElement` are the page, which a list can empty but not hold: the header then names the selector that did. A tree handed to a helper with `exclude` must have been read with the same list, or the helper throws.
- **With a modal dialog open, all three trees decide the page checks the same way.** The in-page tree now records what Chromium's does (`source.behindModal`): a page the app hid behind its own `aria-modal` dialog still has its page checks skipped when the dialog is what was left out, and a page that was never hidden still has them run when everything beside the dialog was. So does a page whose hidden part is itself what was left out: nothing of it is behind the dialog any more. (A `showModal()` dialog hides the page with no mark on it, so there the two checks stay skipped.)

A call without `exclude` returns what it returned before. `capture`, `a11yDiff` and `recordTimeline` take no `exclude`.

Two rejections of the DOM handle (`{ tree: "dom" }`) read differently. A `rootSelector` that is not a selector rejects with `rootSelector "!!bad" is not a valid CSS selector.`, as the native handle's does, in place of the browser's own `SyntaxError`. And that one, `matched no element` and `the page bundle is missing` are now thrown by the adapter, so their message no longer opens with Playwright's `page.evaluate:`.

`cli` and `mcp` re-release the bundled `core`, `serialize` and `audit`, and `inspector`, `react` and `storybook-addon` the bundled `core`; nothing they print or show changes.
