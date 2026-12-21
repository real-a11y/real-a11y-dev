# @real-a11y-dev/testing

Headless accessibility audit helpers for [Real A11y](https://real-a11y.dev) — snapshots, structural assertions, and a fluent interaction flow. Works in Vitest / Jest (jsdom) out of the box; a Playwright adapter ships as a separate entry point.

This package brings **no test runner and no DOM of its own** — it audits a DOM you already have. Install it next to a runner and a DOM implementation:

```sh
npm install -D @real-a11y-dev/testing vitest jsdom
# Jest: npm install -D @real-a11y-dev/testing jest jest-environment-jsdom
```

The Vitest types entry (`@real-a11y-dev/testing/matchers/vitest`) needs **Vitest 5 or newer**, which itself needs Node.js 22.12+. On Vitest 3 or 4, import `@real-a11y-dev/testing/matchers/vitest4` instead: the Vitest 5 entry reports TS2428 there. The runtime matchers work on any Vitest version.

Jest also needs `testEnvironment: "jsdom"`, and does not parse TypeScript on its own — a `.ts` test needs `ts-jest` or `babel-jest`, so the transform-free path is a `.js` test. Full walkthrough: [real-a11y.dev/packages/testing](https://real-a11y.dev/packages/testing#your-first-passing-test).

## Quick start

Two files, no framework — copy both and it runs.

```ts
// vitest.config.ts — `environment` is required, or the helpers get no
// `document` and every test fails with `document is not defined`.
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { environment: "jsdom" } });
```

```ts
// a11y.test.ts
import { expect, test } from "vitest";
import { treeSnapshot, assertNoUnlabeledInteractive } from "@real-a11y-dev/testing";

test("the sign-in form is labeled", () => {
  document.body.innerHTML = `
    <main>
      <h1>Sign in</h1>
      <label>Email <input name="email" /></label>
      <button>Continue</button>
    </main>
  `;
  const root = document.querySelector("main")!;

  assertNoUnlabeledInteractive(root);
  expect(treeSnapshot(root)).toMatchSnapshot();
});
```

`npx vitest run`. The committed snapshot is the accessibility tree, not a DOM dump:

```
main
  heading "Sign in" (level 1)
  textbox "Email"
  button "Continue"
```

Pass `{ values: true }` to also print what each field holds, the way a screen reader announces it: `textbox "Email" = "jane@x.com"`, or `= "[redacted]"` for a password or card field. It's off by default, so existing snapshots don't change. The same option works on `boxedTreeSnapshot`, `a11yDiff` and the Playwright adapter's `sn.treeSnapshot`.

A line also carries the node's states, description and announced properties in a `{…}` block, on by default, so a checked and an unchecked checkbox read differently: `checkbox "Subscribe" {checked}` and `checkbox "Subscribe" {checked=false}`. Pass `{ states: false }` for the text without blocks, to keep comparing with a baseline committed before them; it works on `treeSnapshot`, `tabSequenceSnapshot`, `boxedTreeSnapshot` and the Playwright adapter's `sn.treeSnapshot` and `sn.tabSequenceSnapshot`. [What a line carries](https://real-a11y.dev/packages/testing/snapshots#what-a-line-carries) lists each key.

`@testing-library/react` is **optional** — any `Element` works as an audit root — but it is the usual way to get a container:

```ts
import { render } from "@testing-library/react";
import {
  treeSnapshot,
  assertNoUnlabeledInteractive,
  assertHeadingOrder,
} from "@real-a11y-dev/testing";
import { LoginForm } from "./LoginForm";

test("login form is fully labeled", () => {
  const { container } = render(<LoginForm />);
  assertNoUnlabeledInteractive(container);
  assertHeadingOrder(container);
  expect(treeSnapshot(container)).toMatchSnapshot();
});
```

`assertDialogsLabeled`, `assertLandmarkStructure` and `assertUniqueInteractiveNames` (no two buttons, links, checkboxes or switches with one accessible name) work the same way, and each has an `expect` matcher in `@real-a11y-dev/testing/matchers`. [Assertions](https://real-a11y.dev/packages/testing/assertions) says what each one checks.

The missing-`<h1>` and missing-`<main>` checks say something about the page, so they can't run while a modal dialog is open (the rest of the page is out of the tree) or on a `container` that is one element of the page and holds neither. They are skipped, never passed: `skippedChecks(root)` lists them next to `collectFindings`, each with its `reason` (`"modal"` or `"scoped"`), and `assertHeadingOrder` / `assertLandmarkStructure` throw with a `Not checked:` line saying why. Pass `document.body` to check the page.

## Leave a dev overlay out

A page in development carries things that aren't the page: a framework's dev overlay, a mock-response switcher, a chat widget. `exclude` takes a list of CSS selectors and leaves every match out of the read, with everything under it:

```ts
import {
  assertHeadingOrder,
  outlineSnapshot,
  tabSequenceSnapshot,
} from "@real-a11y-dev/testing";

const out = { exclude: ["#dev-overlay", "nextjs-portal"] };

assertHeadingOrder(document.body, out); // the page, without the overlay
expect(outlineSnapshot(document.body, out)).toMatchSnapshot();
expect(tabSequenceSnapshot(document.body, out)).toMatchSnapshot();
```

```
Excluded: #dev-overlay
Excluded: nextjs-portal

h1 Orders
```

The three snapshots, their boxed forms, every audit helper and its matcher, `toHaveTabSequence`, `toBeValidA11yTree` and `extract` take it. What is left is still the page, so the missing-`<h1>` and missing-`<main>` checks run, where a `container` without the overlay gets them skipped; an `<h1>` inside the list doesn't count. A snapshot opens with one `Excluded:` line per selector, so a changed list shows up in review, and so does a snapshot of a tree that `extract` read with the list. A selector that matches nothing is not an error. It is the same option as the CLI's `--exclude`. See [Leaving a subtree out](https://real-a11y.dev/packages/testing/snapshots#leaving-a-subtree-out).

## Assert what an interaction changed

Capture the tree before, interact, then diff — assert the **effect** of the interaction (options appearing, `aria-expanded` flipping, focus moving), not just one element's final state:

```ts
import { capture, a11yDiff } from "@real-a11y-dev/testing";

test("opening the country picker", () => {
  const { container } = render(<CountrySelector />);
  const before = capture(container);

  fireEvent.click(screen.getByRole("combobox", { name: /country/i }));

  expect(a11yDiff(before, container)).toMatchInlineSnapshot(`
    + option "Spain"
    ~ combobox "Country": a11y.states.expanded false → true
    focus: combobox "Country" → listbox "Countries"
  `);
});
```

A change to `aria-controls`, `aria-details`, `aria-errormessage`, `aria-flowto` or `aria-activedescendant` prints its targets by role and name, never by id: `~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"`. That line is the only trace of an arrow key in a combobox, where DOM focus stays put.

`a11yDiff` (like `boxedTreeSnapshot`) returns a box that the snapshot serializer prints as plain text, as above. Register it once in a setup file:

```ts
// vitest.config.ts: test: { environment: "jsdom", setupFiles: ["./vitest.setup.ts"] }
// vitest.setup.ts
import { expect } from "vitest";
import { registerA11yMatchers } from "@real-a11y-dev/testing/matchers";
import "@real-a11y-dev/testing/matchers/vitest"; // types only: registers nothing

registerA11yMatchers(expect);
```

Under Jest, call `registerA11yMatchers(expect)` the same way, with `@real-a11y-dev/testing/matchers/jest` for the types. Without the setup, the snapshot still holds the change list, as a quoted string.

Or fluently, inside a `flow()`, with a structured matcher:

```ts
await flow(container)
  .findByRole("combobox", { name: /country/i })
  .click()
  .expectChanges({
    added: [{ role: "option", name: "Spain" }],
    changed: [{ role: "combobox", changes: ["a11y.states.expanded"] }],
  });
```

See the [Flow docs](https://real-a11y.dev/packages/testing/flow#asserting-what-an-interaction-changed) for both styles. `a11yDiff(before, after, { childIds: false })` leaves out a container's `childIds` count line when its `+`/`-` lines already explain it; a move or reorder still prints it. A text change that is also the element's name change, such as a `status` message, prints once, as its `a11y.name` line.

To set `childIds`, `values` and `redact` once for the whole project, pass them to `registerA11yMatchers` in the setup file, or call `configureA11y` from `@real-a11y-dev/testing` where no matchers are registered. A call's own options still win, key by key, and `flow().expectChanges("…")` strings compare against the same text:

```ts
registerA11yMatchers(expect, { diff: { childIds: false, redact: [/\d{2}:\d{2}/] } });
```

## Record the order a user meets things in

A diff sees two moments. `recordTimeline` records what a keyboard and screen-reader user met between them, in order: where focus went and what live regions announced, beside the keys, clicks and typing that caused it:

```ts
import { recordTimeline } from "@real-a11y-dev/testing";

const timeline = recordTimeline(document.body);
await user.click(screen.getByRole("button", { name: "Delete draft" }));
await screen.findByText("Draft deleted.");

expect(timeline.stop()).toMatchInlineSnapshot(`
  focus     button "Delete draft"
  click     button "Delete draft"
  announce  status "Deleting…"
  focus     (none)
  focus     button "New draft"
  announce  status "Draft deleted."
`);
```

`focus     (none)` is focus falling to the page when the row was removed. The last two lines say focus landed before the message arrived: this is a React component, which renders the status after its handler's `focus()` has run, so a handler that sets the status first still moves focus first. Plain DOM code that does the same prints the announce line first. Neither shows in a diff of the two ends. Pass `{ announcements: false }`, `{ focus: false }` or `{ interactions: false }` to leave one kind of line out, and `redact` as in the other snapshots.

An announce line ends in `{inserted}` when the region arrived holding its text, inserted with it in one step (`announce  status "Saved." {inserted}`): most screen readers don't announce such a region, so the message may never be heard. Write the message into a region already on the page instead. An `alert`, which is announced on arrival with what it holds, prints no flag, nor does a region inside one, and nor does a region added to a live container already on the page, which announces it. By the same rules, it ends in `{revealed}` when the region came into view holding its text, shown from `hidden`, `display: none` (a `.message:empty { display: none }` included), `visibility: hidden`, `inert` or `aria-hidden`, its own or a container's (`announce  status "Saved." {revealed}`): keep the empty region in the accessibility tree, visually hidden if it must take no space, and write into it.

Call `stop()` even when a test fails before it, or the recorder keeps listening. `stopAllTimelines()` stops every one still running, for an `afterEach`, and returns how many there were: `afterEach(() => { stopAllTimelines(); })`.

The lines for what the user did are `press     Tab` for a key that types no text, `click     button "Delete draft"` for a click the page received, and `type      textbox "Email"` for typing into a field, one line per run of typing in it, naming the field and never what was typed. Earlier betas left them out unless asked, so a timeline committed then gains them; `{ interactions: false }` keeps it as it was. See [Recording what happened in between](https://real-a11y.dev/packages/testing/flow#recording-what-happened-in-between).

## See snapshots as a tree

A snapshot's text leaves out states, descriptions and what each element takes. Add the snapshot reporter to Vitest or Jest, and after every run `a11y-snapshots/index.html` draws each boxed snapshot the way the Semantic Navigator panel does: a `boxedTreeSnapshot()` as its tree, a `boxedTabSequenceSnapshot()` on the TAB view, a `boxedOutlineSnapshot()` on the headings, and an `a11yDiff()` with its changes marked on its tree. Those three print what `treeSnapshot`, `tabSequenceSnapshot` and `outlineSnapshot` print; only the boxed ones, from `@real-a11y-dev/testing/matchers`, reach the report:

```ts
// vitest.config.ts
export default defineConfig({
  test: {
    reporters: ["default", "@real-a11y-dev/testing/reporter"],
  },
});
```

```js
// jest.config.js
module.exports = {
  reporters: ["default", "@real-a11y-dev/testing/reporter/jest"],
};
```

One self-contained page: open it from disk, or upload it from CI. To follow a watch-mode run live, `npx real-a11y show-report` from `@real-a11y-dev/cli` serves the same view and redraws as the tests rerun. See [The snapshot report](https://real-a11y.dev/packages/testing/snapshots#the-snapshot-report).

## Playwright adapter

```ts
import { test, expect } from "@playwright/test";
import { attach } from "@real-a11y-dev/testing/playwright";

test("home page a11y", async ({ page }) => {
  await page.goto("/");
  const sn = await attach(page);
  await sn.assertHeadingOrder();
  await sn.assertNoUnlabeledInteractive();
  expect(await sn.treeSnapshot()).toMatchSnapshot();
});
```

`sn.recordTimeline(root?, options?)` records the [timeline](#record-the-order-a-user-meets-things-in) in the real page: the same recorder, options and lines, injected only while it records. `root` is a CSS selector (default the handle's `rootSelector`), and `stop()` resolves to the same box, whose `.text` Playwright's `toMatchSnapshot` takes. A navigation ends the recording and keeps what came before, with a closing line saying so. See [Recording a timeline](https://real-a11y.dev/packages/testing/playwright#recording-a-timeline).

`attach(page)` audits Chromium's own accessibility tree, the one Chrome gives assistive technology, read over CDP. It reaches structure no in-page walk can, such as a `<video controls>`'s play/scrubber/mute controls in its closed user-agent shadow root, and it reads the page's iframes — each frame's document under its `html-iframe` row, in whichever process Chromium runs it. `rootSelector` scopes it to one element and what it holds in Chromium's tree, never widening to the page. `tabSequenceSnapshot()` and `treeSnapshot({ mode: "dom" })` walk the page itself, since only the page holds the tab order and the DOM. Pass `{ tree: "dom" }` for the tree this package builds in the page instead: it is the one to use in Firefox or WebKit, or on a `Frame`, where `attach()` otherwise rejects, and the one a snapshot committed before 0.1.0-beta.27 holds. See the [Playwright adapter docs](https://real-a11y.dev/packages/testing/playwright#auditing-the-native-tree). Add `exclude: ["#dev-overlay"]`, with either tree, to [leave a subtree out](https://real-a11y.dev/packages/testing/playwright#leaving-a-subtree-out-exclude) of every read the handle makes. Add `redactInput: true`, with either tree, for the strict mode — no field value and no rich-text editor content in any snapshot, assertion message or timeline line, the same as the CLI's `--redact-input`.

## Docs

Snapshot helpers, assertion reference, `flow()` chain API, and `redact` patterns at **[real-a11y.dev/packages/testing](https://real-a11y.dev/packages/testing)**.

Want a CI diff bot that comments on PRs when the tree changes? See the [CI Diff Bot recipe](https://real-a11y.dev/guide/ci-diff-bot).

## License

MIT
