---
title: "Playwright adapter — @real-a11y-dev/testing"
description: Run the same accessibility audit helpers against a real browser page. attach() reads Chromium's own accessibility tree by default, or injects a self-contained bundle and runs every helper in the page.
---

# Playwright adapter

Run the same audit helpers against a real browser page. By default the adapter reads Chromium's own accessibility tree, the one Chrome gives assistive technology, and runs every helper over it. With `{ tree: "dom" }` it injects a self-contained IIFE bundle into the page instead and runs each helper there via `page.evaluate()`.

Part of [`@real-a11y-dev/testing`](/packages/testing), imported from the `/playwright` subpath.

## Install

```sh
npm install -D @playwright/test
```

The `playwright` peer dependency is optional — only needed when using `@real-a11y-dev/testing/playwright`.

## `attach(page, options?)`

```ts
import { test, expect } from "@playwright/test";
import { attach } from "@real-a11y-dev/testing/playwright";

test("page heading structure", async ({ page }) => {
  await page.goto("https://example.com");
  const sn = await attach(page);

  // Assertions — throw with descriptive messages on failure
  await sn.assertHeadingOrder();
  await sn.assertNoUnlabeledInteractive();
  await sn.assertLandmarkStructure();
  await sn.assertDialogsLabeled();
  await sn.assertUniqueInteractiveNames();

  // Snapshots — deterministic strings, safe to commit
  expect(await sn.treeSnapshot()).toMatchSnapshot();
  expect(await sn.outlineSnapshot()).toMatchSnapshot();
  expect(await sn.tabSequenceSnapshot()).toMatchSnapshot();
});
```

**`attach()` options:**

| Option | Type | Default | Description |
|---|---|---|---|
| `rootSelector` | `string` | `"body"` | CSS selector for the audit root element, with either tree. See [Narrowing the root](#narrowing-the-root). |
| `tree` | `"native" \| "dom"` | `"native"` | Which producer builds the tree: Chromium's own, or the one this package builds in the page. See [Auditing the native tree](#auditing-the-native-tree). |
| `redactInput` | `boolean` | `false` | Withhold every field value and all rich-text editor content, with either tree. See [Strict mode](#strict-mode-redactinput). |
| `exclude` | `string[]` | `[]` | CSS selectors for what to leave out of every read, with either tree: each match, with everything under it. See [Leaving a subtree out](#leaving-a-subtree-out-exclude). |

## Narrowing the root

```ts
// Audit only the main content area
const sn = await attach(page, { rootSelector: "main" });
await sn.assertNoUnlabeledInteractive();
```

The selector is resolved as `document.querySelector` resolves it: the first match in the page's own document, never inside a shadow root or an `<iframe>`. One that matches nothing rejects on the first read with `rootSelector "#nope" matched no element.`, and never falls back to the whole page.

It works with either tree. With the native tree, the default, the scope follows Chromium's tree and never widens to the page; see [Scoping to a root](#scoping-to-a-root-rootselector).

## Leaving a subtree out (`exclude`)

```ts
const sn = await attach(page, { exclude: ["#dev-overlay", "nextjs-portal"] });
await sn.assertHeadingOrder();                            // the page, without the overlay
expect(await sn.tabSequenceSnapshot()).toMatchSnapshot(); // the stops that are left
```

`exclude` is a list of CSS selectors. Every element one of them matches is left out of every read the handle makes, with everything under it: the three snapshots, the DOM view and the five assertions. It is for what is on the page and not the page's, such as a framework's dev overlay or a chat widget. It is the same option as the CLI's [`--exclude`](/packages/cli/commands#exclude-selector) and the jsdom helpers' [`exclude`](/packages/testing/snapshots#leaving-a-subtree-out).

- **It works with either tree.** The native tree is read whole and each match's rows are cut from it, with what Chromium puts under them: a shadow host's content, an `<iframe>`'s document. The tab sequence and `treeSnapshot({ mode: "dom" })`, which walk the page, leave the same elements out of the walk.
- **What is left is still the page**, where a `rootSelector` that holds everything but the overlay is one element. `assertHeadingOrder()` and `assertLandmarkStructure()` check the whole page, and what was left out doesn't count: a page whose only `<h1>` is inside the list rejects with `Missing <h1>`.
- **Each snapshot says what its read left out.** It opens with one `Excluded: <selector>` line per selector, then a blank line, so a changed list shows in the snapshot. The line carries no count: the snapshot is the same whether or not the overlay was mounted.
- **Selectors match as `document.querySelectorAll` matches them**: in the page's own document, never inside a shadow root or an `<iframe>`, and again on each read. One that matches nothing is not an error, since an overlay is often not mounted yet.
- **A name that reads text from what was left out is kept**, as through `aria-labelledby`.
- **A string that is not a selector rejects** on the first read: `exclude "!!" is not a valid CSS selector.` Anything but an array of strings makes `attach()` itself reject.
- **A `rootSelector` inside the list rejects**: `rootSelector "#dev-overlay button" names an element inside what exclude leaves out.`

With a modal dialog open, both trees decide the page checks the same way, as [the jsdom helpers do](/packages/testing/assertions#leaving-a-subtree-out-exclude). `recordTimeline()` takes no list: it records the page as it is.

## Auditing the native tree

By default `attach()` reads the **native tree**: Chromium's own accessibility tree, the one it gives assistive technology, read over CDP (via the internal `browser` driver's `nativeTree`, bundled into this package). The serialize/audit helpers run over it in Node. Pass `{ tree: "dom" }` for the **DOM producer** instead: it injects the page-bundle and builds the tree in the page, by walking the DOM there.

```ts
test("native tree sees the media controls", async ({ page }) => {
  await page.goto("/player");
  const sn = await attach(page);

  // Same handle, same assertions — over Chromium's a11y tree.
  await sn.assertHeadingOrder();
  await sn.assertLandmarkStructure();
  expect(await sn.treeSnapshot()).toMatchSnapshot();
});
```

Why it is the default: it is what a screen reader in Chrome is given, and Chromium exposes structure no in-page walk can reach — most visibly a `<video controls>`'s play/scrubber/mute controls, which live in a closed user-agent shadow root. An audit run over the native tree sees them; the DOM producer stops at the `<video>` element.

- **Chromium, and a `Page`.** The tree is read over a CDP session, which Playwright opens only in Chromium, on a page. In Firefox or WebKit, and on a `Frame`, `attach()` rejects and says to pass `{ tree: "dom" }`, which reads in every browser and in a frame. There, a page in a persistent context names no browser, so its first read rejects instead. To run one suite in every engine, choose the tree per engine, and keep `{projectName}` in your `snapshotPathTemplate` so each engine's snapshots stay apart: the two trees never match byte for byte.

  ```ts
  test("home page", async ({ page, browserName }) => {
    const sn = await attach(page, {
      tree: browserName === "chromium" ? "native" : "dom",
    });
    expect(await sn.treeSnapshot()).toMatchSnapshot();
  });
  ```

- **The tab sequence and the DOM view are walked in the page.** `tabSequenceSnapshot()` is computed there with either tree, as the CLI's `tabs` command computes it: Chromium's tree knows whether a node can take focus, but not the order Tab visits them in (`tabindex` never reaches it). `treeSnapshot({ mode: "dom" })` prints the page's DOM, which only the page holds. The handle injects the page-bundle the first time either is asked for, and again after a navigation, never before: a handle that asks for neither leaves the page as it found it. Both start at the `rootSelector` element, as with the DOM tree, and refuse one that matches nothing as the native reads do.
- **`rootSelector` scopes the tree** to one element and what it holds in Chromium's tree. It differs from the DOM producer's scoping in a few ways; see [Scoping to a root](#scoping-to-a-root-rootselector).
- **iframes are read.** Unlike the DOM producer, which stops at an `<iframe>`, a native tree puts each frame's document under its `html-iframe` row, so snapshots and the `assert*` methods cover an embedded form or payment frame. `assertHeadingOrder()` and `assertLandmarkStructure()` judge the page's own document, not a frame's, and `assertUniqueInteractiveNames()` compares each frame's controls on their own. It compares the controls Chromium draws inside a player or a field (each `<video controls>` has a "play", each date input a "Show date picker") only with the others that player or field draws, since no page can rename them. That includes a frame Chromium runs in a process of its own (under site isolation, a cross-site or `sandbox`ed `<iframe>`), read over a session of its own.

Everything else — `treeSnapshot()`, `outlineSnapshot()`, and every `assert*` method — works the same with either tree. Both producers normalize to the *same* tree model, so a snapshot's `role "name"` grammar is the same, but the two trees never agree byte for byte ([Two producers](/guide/reading-the-a11y-view#two-producers)): compare a snapshot only with one from the same tree. That includes [field values](#field-values): a native tree holds what each field announces (Chromium's own value for it), sensitive fields as `"[redacted]"`, and prints them only with `treeSnapshot({ values: true })`.

### Moving from the DOM tree

Before 0.1.0-beta.27 the default was `{ tree: "dom" }`, so a snapshot committed then holds the DOM tree, and the native tree differs from it. Record it again with `--update-snapshots` and review the diff, or pass `{ tree: "dom" }` to keep comparing with it. A handle attached to a `Frame`, and every test that runs outside Chromium, needs `{ tree: "dom" }`, as above.

### Scoping to a root (`rootSelector`)

```ts
const sn = await attach(page, { rootSelector: "main" });
expect(await sn.treeSnapshot()).toMatchSnapshot(); // <main> and what it holds
await sn.assertNoUnlabeledInteractive();           // only inside <main>
```

The whole document is still read and classified, then cut at the element. So every row inside the root is the row the whole-document tree has: the same roles and names, and the same withheld values. The first line is the element's own row. An element the tree keeps no row for, such as a bare `<div>`, prints what it holds from the left margin, as the DOM producer prints the same root.

What is inside the root follows Chromium's tree, not the markup:

- **Chromium's own controls and frames come with it.** A `<video controls>`'s buttons and each `<iframe>`'s document sit under a row inside the root, and a shadow root's content comes with its host.
- **`aria-owns` moves a node.** What an element inside the root owns is in, wherever its markup sits. What an element outside the root owns is out.
- **It never widens.** The DOM producer widens a root to the page when an overlay is mounted outside it (a portalled dialog or menu). The native scope stays the element, so a toast, a chat widget or a framework's development overlay outside the root stays out of the snapshot.
- **Behind an open modal dialog it is empty.** Chromium takes the page behind a `showModal()` dialog out of its tree, and the scope doesn't move to the dialog. Scope to the dialog to read it.
- **A root hidden from assistive technology is empty**: `display: none`, `aria-hidden`, `inert`. With `includeGeneric: true` its own `generic` line still prints. A `role="presentation"` wrapper has no node of its own, but its content does, and that content is the tree. With no node to cut at, it is read by where its markup is, `aria-owns` aside. Inline markup Chromium keeps no node for (`<b>`, `<i>`) is the same: in the middle of a sentence it gives its own part of the text, `text "bold"` out of `text "Pure bold text."`, the one line a scoped tree prints that the whole tree doesn't.
- **A root inside something named from its text holds no rows.** Chromium folds a button's text into the button's name, and the button is outside a root such as `button > span`.

The tab sequence and `treeSnapshot({ mode: "dom" })` walk the page from the element instead, as with the DOM tree.

`"body"`, the default, and `"html"` are the whole document. The selector is resolved again on each read. One that matches nothing rejects as above, and one that is not a selector rejects with `rootSelector "!!bad" is not a valid CSS selector.`. A read is made again when the page replaced the root element while it was being read, and rejects if the element still hasn't held still after three reads: wait for the page to settle first.

`assertHeadingOrder()` and `assertLandmarkStructure()` also say the page has an `<h1>` and a `<main>`, which a scoped tree can't. On a scope that holds none they reject with `Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.`, with either tree: a check that didn't run never passes ([`skippedChecks`](/packages/testing/assertions#skippedchecks-root-rules)). A scope that holds an `<h1>` and a `<main>` passes. Run those two on a whole-page handle.

### Strict mode (`redactInput`)

`attach(page, { redactInput: true })` withholds every field value — sensitive or not — and all rich-text editor content (`contenteditable`, `designMode`): the editor's nodes keep their roles but read `[redacted]` (or unnamed, for a paragraph) where they were named from the typed text, and a name outside the editor that would carry it — a heading or button around it, a control labelled by it — reads `[redacted]` whole. A name from the page's own markup (an `aria-label`, an image's `alt`) is kept. It is the same strict mode as the CLI's `--redact-input` and the MCP server's `REAL_A11Y_REDACT_INPUT=1`.

```ts
const sn = await attach(page, { redactInput: true });
expect(await sn.treeSnapshot({ values: true })).not.toContain("draft text");
expect(await sn.tabSequenceSnapshot()).not.toContain("draft text");
```

It works with either tree, and for every method of the handle: the tree, outline and tab sequence snapshots, the messages the `assert*` methods throw, and a [timeline](#recording-a-timeline)'s lines.

## Recording a timeline

`recordTimeline(root?, options?)` records what a keyboard and screen-reader user meets during an interaction, in order: where focus goes, what live regions announce, and the keys, clicks and typing that caused it (`{ interactions: false }` leaves those out). It is the jsdom [`recordTimeline`](/packages/testing/flow#recording-what-happened-in-between) in a real page, with the same options and the same lines:

```ts
test("deleting a draft", async ({ page }) => {
  await page.goto("/drafts");
  const a11y = await attach(page);
  const timeline = await a11y.recordTimeline("main");

  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByText("Draft deleted.")).toBeVisible();

  expect((await timeline.stop()).text).toMatchSnapshot("delete-draft.txt");
});
```

```
focus     button "Delete draft"
click     button "Delete draft"
announce  status "Deleting…"
focus     (none)
focus     button "New draft"
announce  status "Draft deleted."
```

- **`root`** is a CSS selector, by default the handle's `rootSelector`. Only what it holds is recorded. A selector that matches nothing rejects.
- **`stop()`** resolves to the box jsdom's `stop()` returns, and later calls to the same one. Its `.text` is the lines, which is what Playwright's `toMatchSnapshot` takes.
- **The recorder runs in the page, with either tree.** It is injected only while a timeline records, never with the audit bundle, and through the debugger protocol, so a strict CSP doesn't block it. The native tree, the default, records in the page too: Chromium's tree has no record of the order a page moved focus and announced in. The handle's [`redactInput`](#strict-mode-redactinput) carries over, and `redact` patterns apply to the lines.
- **A navigation ends the recording without losing it.** Each step's lines leave the page as it settles, so `stop()` after following a link returns what came before, then `(a navigation ended the recording; the lines above came before it)`. A page that closes, or replaces the root without navigating, ends it the same way, with a line of its own.
- **One page, one recording.** It records the page's main frame, so it needs a `Page` (in Chromium, since it opens a CDP session): on a handle attached to a `Frame` (with `{ tree: "dom" }`) it rejects, and so does a second recording before the first stops.

Call `stop()` even when the test fails before it, in a `finally` or an `afterEach`: until then the page holds the recording, and another `recordTimeline` on the same document rejects. A page Playwright closes at the end of a test ends it for you.

Where a jsdom timeline and this one differ for the same interaction, trust this one: see [which to trust](/packages/testing/flow#in-a-real-browser-with-playwright).

## Testing that assertions fail on broken pages

Lock in the failure mode too — not just the happy path. When a new assertion lands or you refactor a page, you want confirmation that broken structure still throws:

```ts
// Good page: every assertion passes
test("well-structured page satisfies all audits", async ({ page }) => {
  await page.goto("/home");
  const sn = await attach(page);
  await expect(sn.assertHeadingOrder()).resolves.toBeUndefined();
  await expect(sn.assertLandmarkStructure()).resolves.toBeUndefined();
  await expect(sn.assertNoUnlabeledInteractive()).resolves.toBeUndefined();
  await expect(sn.assertDialogsLabeled()).resolves.toBeUndefined();
});

// Intentionally-broken fixture: each assertion must throw its specific failure
test("broken fixture fails every audit", async ({ page }) => {
  await page.goto("/test-fixtures/broken.html");
  const sn = await attach(page);
  await expect(sn.assertHeadingOrder()).rejects.toThrow(/heading/i);
  await expect(sn.assertLandmarkStructure()).rejects.toThrow(/main/i);
  await expect(sn.assertNoUnlabeledInteractive()).rejects.toThrow(/unlabeled/i);
  await expect(sn.assertDialogsLabeled()).rejects.toThrow(/dialog/i);
});
```

Keep a small "broken" fixture checked into your test repo with one of each pattern the assertions target (missing h1, skipped level, unlabeled button, unlabeled dialog). If a future refactor ever weakens the assertions, this test catches it immediately.

## Determinism

`treeSnapshot()`, `outlineSnapshot()`, and `tabSequenceSnapshot()` return the **same string** for the same page — on every run, on every machine. No timestamps, no generated IDs, no ordering surprises. With the native tree that holds for one Chromium: what its tree exposes can change between versions, so expect some churn when an upgrade of `@playwright/test` brings a new one.

```ts
test("treeSnapshot is stable across repeated calls", async ({ page }) => {
  await page.goto("/home");
  const sn = await attach(page);

  const snap1 = await sn.treeSnapshot();
  const snap2 = await sn.treeSnapshot();
  expect(snap1).toBe(snap2);
});
```

That's the property that makes `expect(await sn.treeSnapshot()).toMatchSnapshot()` safe to use in CI without flakes. If you have genuinely variable content (timestamps, locale-dependent copy), redact it — see below.

## Committing snapshots across platforms

The text is the same on every operating system, but two Playwright defaults can still make a snapshot recorded on one machine fail on another:

- **File names carry the platform.** Playwright's default `snapshotPathTemplate` ends in `{-projectName}{-snapshotSuffix}`, and the suffix is the platform. A snapshot recorded on Windows is saved as `delete-draft-chromium-win32.txt`, and CI on Linux looks for `delete-draft-chromium-linux.txt`. Set a template without the suffix, so every platform reads one file:

  ```ts
  // playwright.config.ts
  export default defineConfig({
    snapshotPathTemplate: "{testDir}/__snapshots__/{testFilePath}/{arg}{ext}",
  });
  ```

  The template applies to screenshots too. If you also compare screenshots, which do differ between platforms, set it for text snapshots only, or keep `{-snapshotSuffix}` in [`expect.toHaveScreenshot.pathTemplate`](https://playwright.dev/docs/api/class-testconfig#test-config-expect).

- **The comparison is byte for byte.** Playwright doesn't normalize line endings in a text snapshot. With git's `core.autocrlf=true`, the Windows default, a snapshot committed with LF line endings is checked out with CRLF, and every comparison fails although the text matches. Keep the snapshot files LF on every checkout with a `.gitattributes` line:

  ```gitattributes
  **/__snapshots__/**/*.txt text eol=lf
  ```

  Match the pattern to where your template puts the files.

## Redacting variable content

`treeSnapshot()` takes the same [`redact`](/packages/testing/snapshots#using-redact) option as the jsdom helper — an array of `RegExp` whose matches become `[REDACTED]` in accessible names:

```ts
test("home page structure", async ({ page }) => {
  await page.goto("/home");
  const sn = await attach(page);
  expect(
    await sn.treeSnapshot({
      redact: [
        /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g, // ISO timestamps
        /\d+ (seconds?|minutes?|hours?) ago/g, // relative times
      ],
    }),
  ).toMatchSnapshot();
});
```

With the native tree the patterns run in Node. Where the text is printed in the page (the DOM tree, and the DOM view), a `RegExp` can't be passed through `page.evaluate()` directly — Playwright serializes evaluate arguments and a `RegExp` arrives as an empty `{}`. The adapter handles this for you: it marshals each pattern to `{ source, flags }`, ferries that across the boundary, and rebuilds the `RegExp` inside the page — so patterns behave exactly as they do in jsdom. Keep the [`g`-flag gotcha](/packages/testing/snapshots#using-redact) in mind when a name can contain more than one match.

## States

Both trees print each node's states, description and announced properties in a `{…}` block, as in jsdom (see [What a line carries](/packages/testing/snapshots#what-a-line-carries)): `checkbox "Subscribe" {checked=false}`. `treeSnapshot({ states: false })` and `tabSequenceSnapshot({ states: false })` print the text without blocks, to keep comparing with a baseline committed before them. The second takes a `TabSequenceSnapshotOptions`, exported from `@real-a11y-dev/testing/playwright`.

## Field values

`treeSnapshot({ values: true })` prints what each field holds, the way a screen reader announces it. It's off by default, as in jsdom (see [Field values](/packages/testing/snapshots#field-values)):

```ts
await page.fill("#name", "Ada Lovelace");
const sn = await attach(page);
expect(await sn.treeSnapshot({ values: true })).toContain(
  'textbox "Full name" = "Ada Lovelace"',
);
```

A password field, or one with a credential or payment `autocomplete`, prints `"[redacted]"` — in both trees, and never its length. With the native tree the value is Chromium's own; under [`redactInput`](#strict-mode-redactinput) there is none to print.

## How it works

```
Test (Node)                            Browser page
──────────                             ────────────
attach(page)                           (nothing injected)

sn.treeSnapshot()
  → nativeTree(page)  ── CDP ──▶       Chromium's accessibility tree
                      ◀── tree
  → serializeTree(tree), in Node

sn.tabSequenceSnapshot()
  → page.evaluate(bundle), once  ──▶   window.__realA11y__ = { tabSequenceSnapshot, … }
  → page.evaluate(…)             ──▶   __realA11y__.tabSequenceSnapshot(root)

attach(page, { tree: "dom" })
  → page.evaluate(bundle)        ──▶   window.__realA11y__ = { treeSnapshot, … }

sn.assertHeadingOrder()
  → page.evaluate(…)             ──▶   __realA11y__.assertHeadingOrder(root)
                                 ◀──   throws A11yAssertionError (message preserved)
```

1. With the native tree, each method reads Chromium's tree again over a CDP session it opens and closes, and runs the serialize/audit helper in Node. Only the tab sequence and the DOM view run in the page, with the bundle below.
2. With `{ tree: "dom" }`, `attach()` carries the pre-built IIFE bundle as inlined source text (from `@real-a11y-dev/browser`, which is bundled into this package) and evaluates it in the page, which sets `window.__realA11y__`. Evaluating it, rather than adding a `<script>`, works on a page with a strict Content-Security-Policy.
3. Each method then calls `page.evaluate()`, running the helper in the browser and returning the result (or re-throwing the error) in Node.

The bundle is a string constant baked in at build time — there is no filesystem read to cache, and every `attach()` call is instant.

## Error propagation

With the native tree the assertions run in Node and throw `A11yAssertionError` as they do in jsdom. With `{ tree: "dom" }` they throw inside the page, and Playwright propagates the error message back to Node. Either way the full descriptive message (including all offending elements) is preserved.

```ts
// Error message example:
// "Found 2 accessibility issues:
//   - Unlabeled interactive element: button <button>
//   - Unlabeled interactive element: textbox <input>"
await expect(sn.assertNoUnlabeledInteractive()).rejects.toThrow(/unlabeled/i);
```

## `SemanticNavigatorPageHandle` type

```ts
import type {
  SemanticNavigatorPageHandle,
  AttachOptions,
  PlaywrightPage,
  PlaywrightTimeline,
  RecordTimelineOptions,
} from "@real-a11y-dev/testing/playwright";
```

`PlaywrightTimeline` is what `recordTimeline()` resolves to, and `RecordTimelineOptions` its options, the jsdom `recordTimeline`'s.

`PlaywrightPage` is a minimal structural type that accepts the real Playwright `Page` object without requiring `playwright` or `@playwright/test` in packages that only import the types.

## See also

- [Snapshots](/packages/testing/snapshots) and [Assertions](/packages/testing/assertions) — the helpers `attach()` exposes
- [CI Diff Bot recipe](/guide/ci-diff-bot) — wiring snapshots into a PR workflow
