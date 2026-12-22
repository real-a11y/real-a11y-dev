# @real-a11y-dev/testing

## 0.1.0-beta.27

### Minor Changes

- 8b52ed5: An audit of one element no longer says the page has no `<h1>` or no `<main>`. Two checks report an absence, `Missing <h1>` (`heading-order`) and `Missing <main>` (`landmark-structure`), and both are claims about the page. A tree read from one element can't make them: the page may have both, outside it. They are now **skipped** there, as they already were behind an open modal dialog, and the skip says why:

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

- 80796c4: While a modal dialog is open, the audit no longer reports `Missing <h1>` and `Missing <main>` for a page that has both. It says those two checks were skipped instead.

  An open modal takes the rest of the page out of the accessibility tree: Chromium's, and the DOM producer's. The `heading-order` and `landmark-structure` rules then saw only the dialog and warned about an `<h1>` and a `<main>` the page does have. Now, while an exposed `dialog` or `alertdialog` with the `modal` state is open in the page's own document, the two absence checks are skipped. That covers a dialog opened with `showModal()`, and an `aria-modal="true"` dialog over a page made `inert` or `aria-hidden`. The skip needs a whole-page read (a native tree, or a DOM read of `document.body`; an audit scoped to one component is reported as before) and the page to be gone from the tree: an `aria-modal` dialog beside a page still in it, such as a cookie bar, hides nothing, and a missing `<h1>` there is still reported. Each skip carries a message:

  ```
  Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.
  ```

  Every other check still runs on what the tree shows: a second `<h1>` or `<main>`, a duplicate banner or footer, and a skipped heading level are still reported. A page whose `<main>` is hidden with no modal open still gets `Missing <main>`.

  - **`@real-a11y-dev/testing`:** new `skippedChecks(root, rules?)` export, returning `SkippedCheck[]` (`{ rule, message }`), with the same arguments as `collectFindings`. `collectFindings` still returns `Finding[]`, and a skip is never a finding. The `assert*` helpers, `assertRules`, the matchers and the Playwright adapter never pass over a skipped check: they throw `A11yAssertionError`, listing any findings and then one `Not checked:` line per skip. They already failed on such a page with `Missing <h1>` or `Missing <main>`, so no passing test starts failing; only the message changes.
  - **`@real-a11y-dev/mcp`:** `audit_page` and `inspect_page` print one `Skipped: Not checked: …` line per skipped check, after the issues (or after `No accessibility issues found.`). Skips aren't counted in the `N issue(s)` header. When there are issues, the JSON block also carries the skips as `skipped`; a page with no issues still prints no JSON block. `checkpoint_findings` keeps the skips, and `diff_findings` / `diff_checkpoints` leave a skipped check's finding out of both sides with a `Not compared: …` line, so opening a dialog never reads as fixing `Missing <h1>`. `export_checkpoint` writes the skips into the artifact, and `import_checkpoint` restores them. `renderAudit` takes the skips as an optional second argument.
  - **`@real-a11y-dev/cli`:** `audit`, `inspect` and `snapshot` no longer print the two false warnings while a modal is open. They print the skip too: see the `cli` entry on skipped checks.
  - **`@real-a11y-dev/react`, `@real-a11y-dev/inspector`, `@real-a11y-dev/storybook-addon`:** they carry the DOM producer, which now gives an open modal `dialog` or `alertdialog` the `modal: true` state, as Chromium does. No serializer prints `modal`, so no saved snapshot changes, and these packages' own output doesn't change.

- 8ca95f3: The Playwright adapter's `rootSelector` now works with the native tree. `attach(page, { tree: "native", rootSelector: "main" })` used to throw up front (`{ tree: "native" } does not support rootSelector scoping yet`). It now scopes every snapshot and assertion of the handle to that element and what it holds in Chromium's accessibility tree.

  - **Every row inside the root is the whole-document tree's row.** The document is read and classified whole, then cut at the element, so roles, names and withheld values are the same as in an unscoped read. The first line is the element's own row. An element the tree keeps no row for, such as a bare `<div>`, prints what it holds from the left margin, as the DOM tree prints the same root.
  - **What is inside follows Chromium's tree, not the markup.** The controls Chromium draws (a `<video controls>`'s buttons), each `<iframe>`'s document and a shadow host's content come with the root. What an element inside the root owns through `aria-owns` is in, and what one outside it owns is out.
  - **The scope never widens.** The DOM tree widens a root to the page for an overlay mounted outside it. The native scope stays the element, so a toast or a framework's development overlay outside the root stays out of a snapshot. Behind an open modal dialog the scoped tree is empty, as Chromium's is; scope to the dialog to read it.
  - **A hidden root is empty, a missing one rejects.** A root that is `display: none`, `aria-hidden` or `inert` gives an empty tree. A `role="presentation"` wrapper has no node of its own, and gives its content, read by where its markup is. So does inline markup Chromium keeps no node for (`<b>`, `<i>`): in the middle of a sentence it gives its own part of the text, the one line a scoped tree prints that the whole tree doesn't. A selector that matches nothing rejects on the first read with the DOM tree's message, `rootSelector "#nope" matched no element.`, and one that is not a selector with `rootSelector "!!bad" is not a valid CSS selector.` Neither falls back to the whole page. A read is made again when the page replaced the root element mid-read, and rejects after three reads of an element that never holds still, where an empty tree would have looked clean.
  - **A selector reaches what `document.querySelector` reaches**: the first match in the page's own document, never inside a shadow root or an `<iframe>`. `"body"`, the default, and `"html"` are the whole document, read exactly as before, so existing native snapshots don't change.
  - **A root inside something named from its text holds no rows.** Chromium folds a button's text into the button's name, and the button is outside a root such as `button > span`.
  - `assertHeadingOrder()` and `assertLandmarkStructure()` on a scoped native handle report a missing `<h1>` or `<main>` when the scope holds none, as they do with the DOM tree. A scoped tree records its selector as `source.root`, and the audit no longer takes it for a whole page: with a modal open, a tree scoped to the dialog reports those two as findings, where a whole-page read skips them.

  `cli` and `mcp` re-release the bundled engine with the new read path, which their own `--root` and `rootSelector` use as of this release. `inspector`, `react` and `storybook-addon` re-release the bundled `core`, whose tree `source` type gains the optional `root`; nothing they show changes.

- afd6e2b: `exclude` leaves part of the page out of a test's reads: a dev overlay, a mock-response switcher, a chat widget. It is a list of CSS selectors, and every match goes with everything under it. In jsdom it is an option of each helper, and in Playwright an option of `attach()`, with either tree:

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

- 7865be1: The Playwright adapter reads Chromium's own accessibility tree by default. `attach(page)` now does what `attach(page, { tree: "native" })` did: it reads the tree Chromium gives assistive technology, over CDP, and runs every snapshot and assertion over it in Node. It reaches what an in-page walk can't, such as a `<video controls>`'s own buttons and every `<iframe>`'s document, and it injects nothing into the page until a view that only the page holds is asked for.

  - **`tabSequenceSnapshot()` works on a native handle.** It threw before. The order Tab visits things in exists only in the page (`tabindex` never reaches Chromium's tree), so the handle walks the page for it, as the CLI's `tabs` and the MCP's `get_tab_order` do. The output is the same as a `{ tree: "dom" }` handle's. The page bundle is injected the first time it is asked for, and again after a navigation.
  - **`treeSnapshot({ mode: "dom" })` works on a native handle.** It was ignored before, and printed Chromium's tree. It now prints the page's DOM, walked in the page as the DOM handle walks it.
  - Both start their walk at the handle's `rootSelector` and keep its `redactInput`. A selector that matches nothing, or is not one, rejects with the native reads' message: `rootSelector "#nope" matched no element.`, `rootSelector "!!bad" is not a valid CSS selector.`
  - **Outside Chromium, and on a `Frame`, `attach()` rejects.** A native read needs a CDP session, which Playwright opens only in Chromium, on a page. In Firefox or WebKit, or given a `Frame`, `attach()` rejects with a message naming `{ tree: "dom" }`, instead of quietly reading the other tree there. On a page from a persistent context, which names no browser, the first read rejects instead. Explicit `{ tree: "native" }` refuses the same way, where it used to fail on its first read with Playwright's own error.
  - **A `tree` value other than `"native"` or `"dom"` is refused** with a `TypeError`. It used to read the DOM tree.

  **Breaking change.** Every snapshot committed with `attach(page)` and no `tree` option was printed from the DOM tree, and the native tree differs from it by design: across this project's parity pages, about 89% of the DOM tree's nodes have a match in it. Those snapshots fail until recorded again. Tests that run in Firefox or WebKit, or attach to a `Frame`, now reject at `attach()`.

  - Record the snapshots again (`--update-snapshots`) and review the diff, or
  - pass `{ tree: "dom" }` to keep the old tree: `attach(page, { tree: "dom" })` reads exactly what `attach(page)` read before. It is also the one for Firefox, WebKit and a `Frame`. To run one suite in every engine, pass `{ tree: browserName === "chromium" ? "native" : "dom" }` and keep each project's snapshots apart.

- c34241d: The timeline flags a live region that came into view already holding its text. A region out of the accessibility tree when last read, hidden by its own `hidden`, `display: none`, `visibility: hidden`, `inert` or `aria-hidden` or by a container's, and then shown holding its message, ends its announce line in `{revealed}`, sharing the block with `{live=…}`:

  ```
  announce  status "Saved." {revealed}
  announce  generic "3 results" {live=polite, revealed}
  ```

  The common case is a status hidden while it is empty, with `.message:empty { display: none }` (Tailwind's `empty:hidden`) or a `hidden` attribute the script removes as it writes the message. Assistive tech meets such a region and its message at once, as it meets one inserted with its text, and most screen readers announce neither. Keep the empty region in the accessibility tree, visually hidden if it must take no space, and write the message into it. The CSS form shows in jsdom too, which applies a page's `<style>` rules, as well as in the Playwright adapter's `recordTimeline`, the CLI and MCP.

  It follows `{inserted}`'s rules: an `alert`, and a region inside one, prints no flag, nor does a region shown inside a live container that was already showing, which announces it. A region inserted and shown in one step prints `{inserted}`. A region added to a container the same step revealed now prints `{inserted}`, where the container used to count as one already on the page. A region a sibling's change alone shows holding its text (`[aria-expanded="true"] + .message`) now prints a line, flagged, where it used to print nothing.

  **Breaking change** for committed timelines: a line for a region revealed holding its text gains `{revealed}`, including a region shown from behind `inert` or `aria-hidden` content above it with text it gained meanwhile, and a line for a region added to a just-revealed container gains `{inserted}`. Check the message is heard before you re-record the snapshot, or keep the region in the tree and write into it.

  In `cli`, `timeline stop` prints the same flag, and with `--format json` the announce event carries `revealed: true`, set for an `alert` too, whose line leaves it off. `mcp`'s timeline tools print it, and with `events: true` carry the field. In `storybook-addon`, the Semantic Timeline panel marks the token as it marks `{inserted}`, its key explains it, and a reading's marks can include `"revealed"`. `inspector` and `react` bundle the changed recorder but record no timeline: their output doesn't change.

### Patch Changes

- 08dc172: Resolve `aria-controls`, `aria-details`, `aria-errormessage`, `aria-flowto` and `aria-activedescendant` to the ids of the nodes they name, in both producers, as a new optional `a11y.relations` field. Neither producer carried them: the DOM producer kept a raw `aria-controls` string, and Chromium's tree sent them as `relatedNodes` that the native reader dropped, so a test could not ask what a disclosure button controls, and the one trace of an arrow key in a combobox (`aria-activedescendant` moving, with DOM focus staying put) was invisible to a tree diff.

  ```ts
  const combo = findByRole(tree, "combobox", { name: "Country" });
  combo.a11y.relations;
  // { controls: ["sn-12"], activedescendant: ["sn-14"] }
  ```

  Each key holds a list of node ids of the same tree, in author order with duplicates kept (`aria-controls="a nope b a"` gives `[a, b, a]`); `activedescendant` holds at most one. A key is absent when no target resolves, and `relations` is absent when no key is set. A target that is hidden (`display:none`, `hidden`, `aria-hidden`, `visibility:hidden`, `inert`), missing, outside the tree's root or in another id scope (a shadow root's ids are its own) is dropped. `errormessage` is set only while the source is invalid. A link to one item of a withheld choice is dropped under any key (`aria-activedescendant`, and `aria-controls` naming the chosen option), in strict mode too; a link to the popup around the items stays. ARIA element reflection (`el.ariaControlsElements = [...]`) is followed by Chromium and not by the DOM producer, as for every other reference it resolves.

  What this changes for you:

  - **Tree diffs:** `a11yDiff`, `diffTrees` and `flow().expectChanges` report a change to a relation, with its targets named by role and name, never by id: `~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"`, and `(none)` for a key that appears or goes. A committed diff snapshot that covers an arrow key in a combobox, listbox or grid now has this line, and needs re-recording.
  - **New `generic` rows:** a `generic` that is the source or a target of a relation it resolves is no longer folded away in either producer, since a reference needs an accessible object to point at and Chromium exposes it. A disclosure button's panel (`<div id="p">` with `aria-controls="p"` on its trigger) now shows as a `generic` row. Saved tree snapshots of pages with such markup gain those rows, and need re-recording. Printed text carries no relation itself.
  - **Controls links:** the panels' controls links and `buildControlsIndex` read the resolved `controls`, so two shadow roots that both use `id="x"` no longer collide.
  - **`cli` / `mcp`:** `a11y.relations` is in the tree they read from Chromium; the new generic rows show in their output.

  Breaking change judgement (`docs/STABILITY.md`): none. `A11yInfo.relations` is a new optional field, so no existing read breaks, and the tree text, the snapshot grammar and every existing key are unchanged. The new `generic` rows and diff lines are output churn for committed snapshots, which a patch release may carry as the previous slices of this work did.

- 0d8512b: `--exclude <selector>` leaves part of the page out of a read: a dev overlay, a chat widget, a staging banner. Every match goes, with everything under it, and the rest is read as the page.

  ```sh
  real-a11y audit   http://localhost:3000 --exclude "#dev-overlay"
  real-a11y outline http://localhost:3000 --exclude "#dev-overlay" --exclude ".chat-widget"
  # Excluded: #dev-overlay (1 element)
  # Excluded: .chat-widget (0 elements)
  #
  # h1 Orders
  ```

  - **It repeats, and takes every match.** The selector is `document.querySelectorAll`'s, in the page's own document and not inside an `<iframe>` or a shadow root. One that is not valid CSS exits `2`.
  - **`audit`, `inspect`, `tree`, `outline`, `list`, `tabs`, `interact`, `click`, `type` and `focus` take it.** `tabs` numbers the stops that are left with no gaps; a radio group whose one stop is excluded has none. An act command targets and diffs the page without the element, and refuses a step aimed at a control inside it: `button "Switch variant" is inside what --exclude leaves out`. A click on a row or a menu item, which goes to the first control inside it, skips an excluded one.
  - **The audit is still the page's.** Unlike `--root`, it can say the page has no `<h1>`: with the only one inside the overlay, the page is reported as missing it. A name computed from excluded content through `aria-labelledby` is kept, as a screen reader still reads it.
  - **The output says what went.** One `Excluded: <selector> (<n> elements)` line per selector in text and markdown, `exclude` on the page in `--format json`, `--format jsonl` and a snapshot artifact, and `Checkout (excluded: #dev-overlay)` in the outputs that name a page on one line. A selector that matches nothing says `(0 elements)` and is not an error. A read asked to leave nothing out prints what it printed before.

  **In the config**, `defaults.exclude` is a list for every page, and `urls[].exclude` (or an `A11Y_PAGES` entry's) adds to it for one. A typed `--exclude` replaces `defaults.exclude` for the run, and the page's own list still applies. `snapshot` takes no `--exclude`, and says so: it leaves out what the config names, so two captures of one config leave out the same things. The list is not part of a page's `id`, and `diff` says when the two sides left out different things, on stderr and in the report: `a page was captured with different content excluded on each side: Checkout (nothing → #dev-overlay)`.

  **Every read of Chromium's accessibility tree now leaves out this project's own panels** (the React panel, a mounted inspector), as the in-page reads already did. So `real-a11y tree` and `real-a11y tabs` agree on a page that has one open, and so do `mcp`'s tools and the Playwright adapter's `attach(page)`. A committed native snapshot of a page with a panel open loses the panel's lines. `mcp`'s tools take an `exclude` of their own as of this release, and so does `attach()`.

  `inspector`, `react` and `storybook-addon` re-release the bundled `core`, whose in-page read can now leave elements out. `inspector` and `react` take an `exclude` of their own as of this release; nothing `storybook-addon` shows changes.

- 48a6b04: The CLI says so when a modal dialog made the audit skip the missing-`<h1>` and missing-`<main>` checks, in every format, and `diff` no longer reads a skipped check as a fixed finding.

  While a modal dialog is open, Chromium's tree holds only the dialog, so those two checks can't run. The audit now skips them (the testing and MCP entry on skipped checks has the detail). In the CLI, each skip is shown in its format's own way:

  - **`audit` and `inspect`:** a `Skipped: Not checked: Missing <h1> — …` line under the page. In `--format json` it is a `skipped` array on the page, and under GitHub Actions a `::notice` annotation and a line in the job summary.
  - **`snapshot`:** the artifact records each page's skips as an optional `skipped` array of `{ rule, message }`; an artifact without it stays valid. `--md` prints a `- Skipped: …` line. `--format junit` writes a `<testcase>` with `<skipped/>`. `--format jsonl` writes one line per skip, flagged `"skipped": true`, with no severity or fingerprint. `--format sarif` writes a `level: "note"` entry in `invocations[0].toolExecutionNotifications`, tied to its rule, not a result.
  - **The gate:** a skip is not a finding. It never counts in the totals and never trips `--fail-on`.
  - **Baselines:** an entry for a check the capture skipped is neither reported stale nor pruned by `--update-baseline`. It is kept as it is, note included.
  - **`diff`:** a check one side skipped is left out of both sides and listed as `not compared: Missing <h1> — the check was skipped on the PR (a modal dialog was open), so it reads as neither fixed nor new`. In `--format json` it is `notCompared` on the page. A base with a real `Missing <h1>` no longer reads as fixed by a PR captured with a dialog open, and the reverse no longer reads as new or fails the gate.

  **`@real-a11y-dev/mcp`:** `export_checkpoint` writes a checkpoint's skips into the artifact and `import_checkpoint` restores them, so a checkpoint captured with a dialog open exports again instead of being refused. `diff_findings` and `diff_checkpoints` print the same `Not compared: …` lines as before, now from the shared diff.

  **`@real-a11y-dev/testing`:** it bundles the audit engine, which gains an internal one-pass entry point used by the CLI and MCP. Its own output doesn't change.

- b49c822: Run your own script in each page before the page's own scripts load, for state your tests set up before they navigate and a saved session can't carry, such as a `sessionStorage` key a dev-only mock layer reads.

  **CLI.** `--init-script <file>` on every browser command, `defaults.initScript` in `a11y.config.json` (resolved from the config's directory), and an `initScript` on a `urls` or `A11Y_PAGES` entry, which runs after the run's script (`null` leaves `defaults.initScript` out of that page). The script runs on every load of the tab the command opens, including a page a step navigates to. Beside `--cdp` only a typed `--init-script` runs, in that tab only: `--cdp` drops `defaults.initScript` with a warning and refuses a page's own `initScript`, so a committed config can't run a script in your own signed-in browser. Pages that run different scripts are read in separate browser sessions.

  **MCP.** `REAL_A11Y_MCP_INIT_SCRIPT`, a path the operator sets, runs the script in every page the server opens. It is never a tool parameter.

  A missing or unparsable script fails before a browser starts: the CLI exits `2`, and the MCP server refuses to start. A script that throws in the page's top frame leaves the page in its default state, so that page isn't read: the CLI exits `2`, and `open_page` fails, naming the script and what it threw. A page's own `initScript` beside `--session` exits `2`, and a `--session` started with one script refuses a run that brings another. Each script runs in its own function scope, so it leaves anything for the page on `window` or in storage.

  No existing output changes, and saved snapshots don't churn: without a script, every page loads as before.

  `@real-a11y-dev/testing` bundles the browser session code this adds to, and nothing in its own API or output changes.

- 20fe232: `exclude` leaves part of the page out of the panel: a dev overlay, a chat widget, anything on the page that is not the page's. It is a list of CSS selectors, and every match goes from the tree with everything under it, in the DOM, A11Y and TAB views:

  ```ts
  createInspector({
    root,
    container,
    exclude: ["#dev-overlay", ".chat-widget"],
  });
  ```

  ```tsx
  <SemanticNavigator root={rootRef} floating exclude={["#dev-overlay"]} />
  ```

  - **The panel says what it left out**, over the tree, one line per selector: `Excluded: #dev-overlay (1 element)`. A selector that matches nothing reads `(0 elements)` and is no error, since an overlay is often not mounted yet; the count follows it when it mounts.
  - **The tree is not widened for it.** A status region or a menu in an overlay beside the root widens the tree to the whole page. One the list names never does.
  - **Its changes read nothing again.** An overlay that redraws itself costs the panel nothing. The overlay mounting or leaving is still followed, and so is a change that makes an element start or stop matching a selector.
  - **What the page takes from it stays current.** A name is computed from what is on the page, left out or not: a button with `aria-labelledby` pointing into the overlay, a heading around a left-out badge. The panel follows changes inside such an element, and reads again only what takes its name from there.
  - `getTree()` leaves out the same things, and its `source.exclude` records each selector with its count.
  - Selectors are matched in the root's document: a match inside a shadow root or a frame is not found. A string that is not a selector throws `Invalid exclude: "##".` from `createInspector()`, as does a value that is not an array of strings. In React that is thrown when the panel mounts.
  - A `<dialog>` the list names still makes the page behind it inert once it is opened with `showModal()`: the tree is empty while it is open.
  - In React the list is compared by what it holds, so `exclude={["#dev-overlay"]}` written inline does not remount the panel; a list that changes does. `useSemanticTree` and `useActiveModal` take no `exclude`.

  A panel made without `exclude` shows what it showed before.

  A tree read with `exclude` in the DOM view no longer carries the text of what it left out in the preview of the element around it (`dom.descendantText`). That is `getTree()` here and `extract(root, "dom", { exclude })` in `testing`; no snapshot prints it.

  The lines are the tree's own, so the snapshot report shows them too, over a recorded tree that was read with `exclude`, with the count of that run: the page `testing`'s reporter writes and `real-a11y show-report` serves. `mcp` and `storybook-addon` re-release the bundled `core`; nothing they print or show changes.

- d19bd38: Carry a live region's `live`, `atomic` and `relevant`, and a grid, listbox, tablist, tree or treegrid's `multiselectable`, in `a11y.properties` from both producers, and `modal` and `multiline` in `a11y.states` from the DOM producer. The DOM producer read none of them, and Chromium's tree carried `modal` and `multiline` but dropped the rest, so the same page read differently in a jsdom test and in a Playwright run.

  - **Live regions:** an authored `aria-live` of `polite` or `assertive` wins, else the role's implicit values (`status` and `<output>` are `polite`, `true`, `additions text`; `alert` is `assertive`, `true`, `additions text`; `log` is `polite`, `false`, `additions text`). `aria-live="off"`, `timer` and `marquee` have none. The keys sit on the region's root only. In a DOM tree an invalid `aria-live` is no live region and an `aria-relevant` with no valid token is `additions text`, where Chromium passes the token through.
  - **`multiselectable`:** `true` or `false` on those five roles, `true` for `<select multiple>`.
  - **States:** `modal` is now `true` or `false` on every `dialog` and `alertdialog` in a DOM tree, as Chromium sends it, where only `true` was written. `multiline` is `true` on a `<textarea>` or a textbox with `aria-multiline="true"`, and `false` on an `<input>`.

  Saved snapshots and tree diffs that compare `a11y.properties` or `a11y.states` will churn: dialogs gain `modal: false`, and native trees gain the new property keys. Printed tree text is unchanged.

- 89393cb: An element that only `tabindex="-1"` makes focusable is now focusable, not interactive, in the DOM producer's tree. A page moves focus to such an element by script (an error alert, a status message, a section heading), and it isn't a control: it was getting a `click` action and `interaction.isInteractive: true`, so the inspector, the React panel and the Storybook addon showed it with an `interactive` badge and a Click button that did nothing. It now has `actions: []`, `isInteractive: false` and `isFocusable: true`, which is what Chromium exposes for it, and the a11y view still keeps it, including an unnamed `<div tabindex="-1">`, since an element that can hold focus needs a node of its own.

  - A `tabindex` with no integer in it (`tabindex="abc"`, `tabindex=""`) is ignored as HTML ignores it, so it no longer gives a `click` either.
  - Unchanged: a `tabindex="0"` custom control keeps its `click`, and so does an element with an `onclick` attribute, and a widget a click operates at any tabindex, by the role the tree shows: a roving `role="menuitem"` or `role="link"`, or a `<td>`, `<th>` or `<tr>` in a `role="grid"` table. A plain table's `<th tabindex="-1">` or `<tr tabindex="-1">` is a header or a row, not a control, so it gets no `click`. The tab sequence is unchanged.
  - `testing`'s `dispatch(node)` with no action picks the node's primary action, so on such an element it now returns "Node has no dispatchable action" instead of clicking. A role-less `<div tabindex="-1">` whose click handler comes from `addEventListener` or a framework prop is the case to watch: pass the action, `dispatch(node, "click")`, which still clicks it.
  - Saved trees that record `interaction` (a `dom`-view `ExtractionResult`, the snapshot report's records) change on those nodes only. Text snapshots don't print `interaction`, so they don't churn.
  - The snapshot report's records keep a sensitive field's options from saying which one is the tab stop. Where the tree marks every option, as in a list box or a date grid, an option's record now leaves out its `click` as well as its focus (and is `isInteractive: false` unless another action remains), so the stop's `tabindex="0"` click can't single it out from its `tabindex="-1"` peers. This applies to every option there, a `role="option"` included.
  - `cli` and `mcp` read the native tree, which has no `interaction` facet, so their output doesn't change; `cli`'s `tabs` reads the DOM producer's tab sequence, which never held these nodes. They bundle the changed code, hence the entry.

- 20a4bd3: The live tree no longer re-reads the page when one of this project's own panels changes. Extraction already leaves a panel's whole subtree out of the tree, but the DOM observer still counted its changes as the page's, so a panel inside the observed root (React's floating panel portaled into a modal dialog of the page with the new `container` prop, or an inspector `container` placed inside `root`) re-extracted the page on every drag frame, every press of Collapse and every keystroke in the panel's search field, for a tree that came out the same. Mutations inside an element marked as a panel host, and input events from its fields, are now ignored, as the highlight overlay's are. The tree itself is unchanged, so saved snapshots do not churn. `storybook-addon` and `testing` bundle the same observer and take both changes; no panel sits in the trees they read, so only the second can reach them.

  A navigator started while a library's dialog is already open (portaled into `<body>`, outside `root`) also watches inside that dialog now: an element with `role="dialog"`, `role="alertdialog"` or `aria-modal="true"`, or a wrapper holding one. It used to show the dialog as it was at start and miss every change made inside it afterwards, until something else made it re-read. Moving React's floating panel into such a dialog with `container` restarts the navigator, so it hit this every time. Only dialogs are taken up at start: a live region or a status already in the page beside `root` is still heard only when it mounts or unmounts, as before. A native `<dialog>` keeps its own watch, which already covered one open at start.

- e7e5388: Fix the DOM tab sequence for a checked native radio that carries an authored role. A `<input type="radio" checked role="button" aria-pressed="true">` records `pressed` rather than `checked`, so the group's tab stop fell to its first radio; Chromium tabs to the checked one. The DOM producer now sets `interaction.radioChecked` on a checked native radio whatever its role, and the tab sequence picks the group's stop by it. It is withheld wherever `checked` is (ADR-0001), so a withheld choice still falls back to the first radio. Serialized ARIA states do not change, so saved snapshots do not churn.
- 80ca6d0: A finding inside a shadow root is now located from its host. Its locator was the path inside the shadow root alone, which reads as a path from the document, so it matched nothing or a different element: an unnamed link in `<site-logo id="logo">`'s shadow root printed `a`, which `document.querySelector` resolves to the page's own, named link. It now prints the host's locator, then `>>>`, then the path inside the root (`#logo >>> a`, `#logo >>> a > img`), the form a finding inside an `<iframe>` already takes. The prefixes chain through nested shadow roots and frames (`#frame >>> x-card >>> button`), and a `>>>` after an `<iframe>` steps into its document, after any other element into its shadow root. Both trees do this: the native tree behind `audit`, `inspect`, the MCP tools and the testing package's native mode, for open, closed and user-agent roots alike (a `<video controls>`'s media controls), and the in-page tree the testing package's matchers and `listByRole()` read, for open roots. Two elements of one tag at the top of a shadow root are told apart with `:nth-of-type()` in the in-page tree too, as the native tree already did. The internals a form control draws its value with are unchanged: they belong to the control.

  `snapshot --diff` and `--baseline` still compare a finding located by an id as that id when it sits behind a host's or a frame's prefix: two different ids under one long host path no longer pair as one unchanged finding, which would have let a new violation pass the gate.

  Saved baselines and SARIF that hold findings inside shadow roots will churn: each such finding's locator, and so its fingerprint, changes, so it reads as fixed and new once. Re-record them.

  `inspector`, `react` and `storybook-addon` bundle the changed locator code but print no locators, so nothing they show changes.

- 9f40395: Make the DOM tab sequence match the keys Chromium presses. It listed every radio of a group as its own stop, and left out a focusable control inside `aria-hidden="true"`, which Tab still reaches:

  ```html
  <input type="radio" name="r" /><input type="radio" name="r" checked /><input
    type="radio"
    name="r"
  />
  <div aria-hidden="true"><button>hidden but tabbable</button></div>
  <button>end</button>
  ```

  - **before:** `radio`, `radio`, `radio`, `button "end"`
  - **after:** `radio {checked}`, `button "hidden but tabbable" [aria-hidden]`, `button "end"`

  What changes:

  - **One stop per radio button group**, as HTML defines it: the same tree, the same form owner and the same `name`, compared case-sensitively. The stop is the group's checked radio, else its first. A radio with no `name` and a `role="radio"` element are never grouped. The DOM producer records the group as `interaction.radioGroup`, an opaque key; where a sensitive field withholds `checked`, the stop falls back to the group's first radio.
  - **A ghost stop is listed**: a focusable control inside `aria-hidden="true"` appears at its place and is marked `[aria-hidden]` in `tabSequenceSnapshot`, `real-a11y tabs`, `get_tab_order`, the panels' TAB view and `toHaveTabSequence` (`'button "Close" [aria-hidden]'`). A `visibility: hidden`, `inert`, `display: none` or `tabindex="-1"` control stays out. The DOM producer flags such a node as `interaction.ariaHidden`, and `core`'s new `isGhostStop()` reads it. In Storybook, the TAB view reads the DOM tree, so choosing it re-extracts in `dom` mode.
  - **A `visibility: hidden` element** no longer reads `interaction.isFocusable: true` in the DOM view, since Chromium cannot focus it.
  - The tree view is unchanged for `aria-hidden` content.

  A committed `tabSequenceSnapshot()` or `toHaveTabSequence` fixture for a page with a radio group or an `aria-hidden` focusable control needs re-recording.

- 5714215: A tab stop whose name is withheld no longer says where it stands in its list. A stop in a sensitive field's popup, such as a card's expiry month, reads `option "[redacted]"`, but it kept its other ARIA properties: its `aria-posinset`, or its column in a date grid, in the timeline's JSON, and its `aria-roledescription` in the text of both the tab order and the timeline. Now `properties` is empty on such a stop.

  ```diff
  -focus     option "[redacted]" {roledescription="spring month"}
  +focus     option "[redacted]"
  ```

  A committed tab-order snapshot of such a page loses the `roledescription`; nothing else changes. The tree still has every option with all its properties.

## 0.1.0-beta.26

### Minor Changes

- ffb9830: New `stopAllTimelines()` export: stops every `recordTimeline` recorder still running and returns how many there were, so a suite can put it in an `afterEach` instead of keeping its own registry of handles. A test that throws before its own `stop()` no longer leaves a recorder listening to the document and reading the tree on every later focus move. A recorder it stops keeps what it recorded until then, and its own `stop()` still returns that box. It reaches recorders started through either build of the package (ESM or CJS) in the same realm. It's an explicit export, not a hook `registerA11yMatchers` installs, so suites that keep a recorder running across tests are unaffected. The Playwright adapter's `recordTimeline` lives in the page and isn't covered. No existing output changes.
- f559336: `recordTimeline` now records what the user did by default: a `press` line for a key that types no text, a `click` line for a click the page received, and a `type` line naming the field typed into, never the characters. This holds in jsdom and on the Playwright handle. A timeline you already committed gains these lines where its test clicks, presses a key or types: `click     button "Delete draft"` after the focus line it lands on, for instance. Pass `{ interactions: false }` to keep the old output, a timeline of what the page did alone. With interactions on by default, `{ focus: false, announcements: false }` no longer throws; it records interactions alone. Turning all three off throws, as turning both off did. The Storybook addon's timeline panel already recorded them, so its lines don't change.

### Patch Changes

- 2a8c3f9: A `<label>` now names a `<button>` in the DOM-produced tree, ahead of the button's content and `title`, as HTML-AAM specifies and Chromium does. `<label for="size">Size</label><button id="size" role="combobox">Medium</button>` was an unnamed combobox, and is now `combobox "Size"`; `<label for="t">Tone</label><button id="t">Warm</button>` is `button "Tone"`, not `button "Warm"`. A label with no `for` names only its first labelable descendant, so a button beside the field it names keeps its own content. This reaches `testing`'s DOM snapshots, the `inspector`, `react` and `storybook-addon` panels, the CLI's `tabs` and the MCP's `get_tab_order`. Trees read from Chromium (the CLI's `tree` and `audit`, the MCP's other tools) already named these buttons and do not change.
- a80954a: Opening or closing a modal `<dialog>` is diffed again instead of being reported as a navigation.

  **mcp:** `diff_tree` printed "The page navigated (or reloaded) … no diff available" when a `showModal()` dialog opened or closed between `checkpoint_tree` and the diff, with the same URL on both sides. While a modal is open the rest of the page is inert and leaves Chromium's tree, so the two trees shared no element, which the check took for a new document. It now compares the document's own identity, so the diff shows what a screen reader gained and lost: `+ dialog "Edit order"` and the page behind it removed when the dialog opens, and the reverse, `status "Order saved."` included, when it closes. The same holds for an `inert` wrapper set or cleared around the whole page. A real navigation or a reload is still reported as one.

  **cli:** `interact` had the same fault: a step that opened or closed a modal dialog reported "A step navigated (or reloaded) the page" and set `navigated: true` under `--format json`. It now prints the diff and `navigated: false`.

  **testing, inspector, react, storybook-addon:** a native tree's `source` can now carry `document`, the id of the document it was read from. These packages' own output doesn't change; they carry the shared tree type.

- fd8dac3: `aria-labelledby`, `aria-describedby`, `aria-owns`, `aria-controls`, `aria-activedescendant` and `popovertarget` now resolve inside a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it, the way `<label for>` already does. Inside a detached `<div>`, `<span id="lbl">Size</span><input aria-labelledby="lbl">` was an unnamed `textbox` and is now `textbox "Size"`; `aria-describedby` now gives the description, a `<form aria-labelledby>` is now a `form` rather than `generic`, and an `aria-owns` owner now gives a tree item its level. (`<input list>` is unchanged: a detached input still finds no `<datalist>`, as in Chromium.) The fixture's own root counts as a target. The lookup also no longer reaches into the page: a detached control whose `aria-labelledby` matched an unrelated element in the document took that element's text, and now gets its own or none. Saved snapshots of detached trees churn exactly on those names, descriptions and roles. A sensitive field's value is still withheld wherever one of these references now reaches it. A name or description that reads an option a sensitive field's `aria-controls` names directly (not through a popup) now reads `[redacted]` in every DOM-produced tree, attached or not: it read the option's text before. The audit's `label-title-only` rule resolves `aria-labelledby` the same way, so a detached field labelled beside it is no longer flagged when its label and `title` match. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
- 51c02a3: A `<label for>` now names its control in a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it. `<label for="size">Size</label><input id="size">` inside a detached `<div>` was an unnamed `textbox`, and is now `textbox "Size"`; the same goes for a button, select or any other labelable control. The lookup also no longer reaches into the page: a detached `<button id="size">` took its name from an unrelated `<label for="size">` in the document, and now keeps its own. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
- a175747: The DOM producer now records the ARIA properties Chromium never sends over CDP, so a jsdom test, a panel and an injected page bundle see what a screen reader announces. `a11y.properties` gains, on the roles ARIA 1.2 lists for each:

  - `posinset` and `setsize` (`aria-posinset`, `aria-setsize`), authored integers only; a `setsize` of `-1` (unknown) is kept.
  - `sort` (`ascending`, `descending` or `other`) on a column or row header. `none` and unknown tokens give nothing.
  - `colindex`, `colcount`, `colspan`, `rowindex`, `rowcount` and `rowspan`, authored integers on the table and grid roles that support them.
  - `placeholder` on a text field or number input: the HTML `placeholder` when it is not empty, else `aria-placeholder`.

  ```ts
  // <div role="treeitem" aria-posinset="3" aria-setsize="5">
  node.a11y.properties; // { posinset: "3", setsize: "5", level: "1" }
  ```

  A non-integer value, or a key on a role that doesn't support it, gives no property. A live tree refreshes when one of these attributes changes in place. The native tree is unchanged: it has none of these keys. Tree text doesn't print them, so snapshots of tree text don't change, but `a11y.properties` and `diffTrees` output now include the new keys, so a saved properties dump or diff for a page that uses them will churn.

- 46b1a23: `image-alt` no longer reports an unnamed image inside a named element whose children are presentational in WAI-ARIA 1.2 (`button`, `checkbox`, `radio`, `switch`, `tab`, `option`, `menuitemcheckbox`, `menuitemradio`, `slider` and the other roles marked that way). An icon `<svg>` in `<button aria-label="Open settings">` or `<button>Save <svg>…</svg></button>` is met by the button's name, never by itself, so it is not a missing text alternative. The rule changes in cli `audit`, `inspect` and `snapshot`, mcp `audit_page` and `inspect_page`, and testing `collectFindings` and `assertRules`, on both the DOM and native trees. An image inside a link, or inside a button with no name, is still reported.
- b4f4c2b: The live tree behind the `inspector`, `react` and `storybook-addon` panels now refreshes the names a control lends when a separate `<label for>` that names it is added or removed. `<h2>Upload <button id="c">File</button></h2>` showed `heading "Upload Resume"` after `<label for="c">Resume</label>` was removed from another container, until the next full extraction; it now reads `heading "Upload File"` straight away, as a fresh extraction does. The same holds for a file input and for every control that lends its name or value. Editing the text of an existing label already refreshed them. `cli`, `mcp` and `testing` bundle the same core but take no live tree, so their output doesn't change.
- 35b46b3: Chromium's tree now withholds a sensitive field's choice when the field points at the chosen option itself rather than at the list around it. With `<input autocomplete="cc-exp-month" aria-controls="o3">` naming the chosen option, Chromium names `<button aria-labelledby="o3">` "03" and describes `<button aria-describedby="o3">` by "03". The native tree printed both. The name now reads `"[redacted]"` and the description is dropped, with or without `redactInput`, as the DOM-produced tree already does. This holds when the list is hidden (a collapsed combobox, which Chromium still reads from), when the reference names a part of the option (`<span id="o3t">` inside it), and when the page repeats the option's id. The DOM-produced tree now withholds a reference to a part of such an option as well; it already withheld one to the option itself. The option keeps its own name in both trees. This changes the CLI's `tree`, `snapshot` and other native output, the MCP server's tree tools, and `@real-a11y-dev/testing`'s Playwright adapter with `{ tree: "native" }`; saved snapshots churn only on such names and descriptions. `inspector`, `react` and `storybook-addon` read only the DOM-produced tree, where the one change is the reference to a part of such an option.
- c0c219f: Chromium's tree now withholds a sensitive popup's choice that Chromium folds into an option's name. A common pattern marks the chosen option with an icon labelled by a hidden "chosen" span: `<li role="option">03<span id="c" hidden>chosen</span><span role="img" aria-labelledby="c"></span></li>`. The native tree already withheld the icon's name, but Chromium names the option from its content, `"03 chosen"`, and the native tree printed that. Such a name now reads `"[redacted]"`, as the DOM-produced tree already does. The same goes for a name a sensitive field's withheld value was folded into: `<button>Pay <span aria-labelledby="card"></span></button>` beside a card input printed `button "Pay 4111…"`. So does a control whose `<label>` holds such a reference: `<label for="x">Pay <span aria-labelledby="card"></span></label><input id="x">` named the input "Pay 4111…". This applies in the CLI's `tree`, `snapshot` and other native output, the MCP server's tree tools, and `@real-a11y-dev/testing`'s Playwright adapter with `{ tree: "native" }`. Saved snapshots churn only on such names. `inspector`, `react` and `storybook-addon` read only the DOM tree, so their output doesn't change.
- 44110f8: The native tree prints HTML-AAM's roles for a description list, a date input and a time input, and no longer keeps an unnamed `<form>` as a landmark. Chromium exposes a `<dl>` as `DescriptionList`, an `<input type="date">` as `Date`, an `<input type="time">` as `InputTime`, and a `<form>` with no accessible name as `form`. HTML-AAM maps the first three to `list`, `html-input-date` and `html-input-time`, which the DOM tree already printed, and says an unnamed form is not exposed as a landmark (§3.5.45), which the DOM tree already followed:

  ```
  before (native)                 after (native, and the DOM tree)
  DescriptionList                 list
  form                            html-input-date "Day"
    Date "Day"                    html-input-time "Start"
    InputTime "Start"             button "Save"
    button "Save"
  ```

  What this changes for you:

  - **Snapshots:** a committed native snapshot (`real-a11y tree`, the MCP tree tools, `attach(page, { tree: "native" })`) that holds one of these lines needs re-recording. A named form (`<form aria-label="…">`) is unchanged.
  - **Targets and queries:** a role query or act target written with `DescriptionList`, `Date` or `InputTime` now needs `list`, `html-input-date` or `html-input-time`. A `list` query now finds a `<dl>` in a native tree, and a date or time input now counts as an interactive control there, as it does in the DOM tree.
  - **A focused generic keeps its line:** `treeSnapshot()` (both trees), `real-a11y tree` and the MCP tree now print the focused node even when it is a `generic`, so `[focused]` still shows where focus went. Before, a focused `<div tabindex="-1">` (or an unnamed `<form tabindex="-1">`, focused after a failed submit) was folded away with its marker. A snapshot taken while one of those holds focus gains a `generic [focused]` line; `markFocus: false` prints as before.
  - **Chromium's other own tokens**, such as `DateTime` (its role for `datetime-local`, `month` and `week` inputs), take the specs' roles too, in this release's entry on the role tokens Chromium gives an element of its own.
  - **`inspector`, `react`, `storybook-addon`:** they re-release the bundled engine; their output is unchanged, since they build the DOM tree only.

- f45f346: The native tree prints the specs' role for every element Chromium gives a role token of its own. Chromium exposes a month, week or local date-time input as `DateTime`, a color input as `ColorWell`, a table it takes for layout as `LayoutTable` / `LayoutTableRow` / `LayoutTableCell`, and so on. None of these is a WAI-ARIA role or a computed role HTML-AAM defines. The native tree now prints the WAI-ARIA role where HTML-AAM gives one, and HTML-AAM's computed role where it says "No corresponding role":

  | Element                                               | Before (native)                                            | After (native)                                                       |
  | ----------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
  | `<input type="month">`, `week`, `datetime-local`      | `DateTime`                                                 | `html-input-month`, `html-input-week`, `html-input-datetime-local`   |
  | `<input type="color">`                                | `ColorWell`                                                | `html-input-color`                                                   |
  | a table Chromium takes for layout                     | `LayoutTable` / `LayoutTableRow` / `LayoutTableCell`       | `table` / `row` / `cell`                                             |
  | `<legend>`                                            | `Legend`                                                   | `html-legend`                                                        |
  | `<figcaption>`                                        | `Figcaption`                                               | `caption`                                                            |
  | the first `<summary>` of a `<details>`                | `DisclosureTriangle`, `DisclosureTriangleGrouped`          | `html-summary`                                                       |
  | `<iframe>`                                            | `Iframe`, `IframePresentational`                           | `html-iframe`                                                        |
  | `<math>`                                              | `MathMLMath`                                               | `math`                                                               |
  | `<abbr>`, `<ruby>`, `<canvas>`, `<object>`, `<embed>` | `Abbr`, `Ruby`, `Canvas`, `PluginObject`, `EmbeddedObject` | `html-abbr`, `html-ruby`, `html-canvas`, `html-object`, `html-embed` |
  | a root `<svg>` Chromium calls `SvgRoot`               | `SvgRoot`                                                  | `graphics-document` (SVG-AAM)                                        |

  What this changes for you:

  - **Snapshots:** a committed native snapshot (`real-a11y tree`, the MCP tree tools, `attach(page, { tree: "native" })`) that holds one of these lines needs re-recording. Only the role on those lines changes: names, states such as `{expanded=false}`, values and the tree's shape stay as they were, and a frame's document still sits under its row, now `html-iframe`.
  - **Targets and queries:** a role query or act target written with one of the old tokens now needs the new role: `cell "Total"`, not `LayoutTableCell "Total"`. A query for `cell`, `table` or `math` now finds these nodes in a native tree.
  - **Audit:** a month, week, local date-time or color input now counts as an interactive control in a native tree, as it already did in the DOM tree, so `no-unlabeled-interactive` reports one with no accessible name. A month, week or local date-time input keeps the raw `DateTime` role, and is not checked, only when the read's DOM walk couldn't say its `type`: an element added after the walk, or a walk that failed.
  - **Still raw:** Chromium's tokens for the elements inside `<math>` (`MathMLIdentifier`, `MathMLFraction`, …), for which no spec this project follows names a role.
  - **`inspector`, `react`, `storybook-addon`:** they re-release the bundled engine. Their output is unchanged, since they build the DOM tree only.

- 4b34c59: A keyboard-focusable scroll container inside a modal `<dialog>` is listed in the tab sequence even when the dialog sits in an `inert` wrapper. A modal is in the top layer and escapes that inertness, as Chromium's Tab does, but the scroller check walked past it and left the stop out.
- 99ae42a: List a keyboard-focusable scroll container in the tab sequence. Since Chromium 130 a scroller whose content overflows, with no `tabindex` and no stop inside it, takes Tab so a keyboard user can scroll it, but the DOM producer left it out, so `real-a11y tabs`, `get_tab_order`, `toHaveTabSequence`, `getTabSequence` and every TAB view showed fewer stops than a keyboard user presses. The walk now reads the scroller's layout (only for elements whose `overflow` is `auto` or `scroll`) and marks it a stop, as an unnamed `generic` with a `focus` action. Its role, states and `isFocusable()` are unchanged. In jsdom, which has no layout, nothing qualifies, so saved snapshots from there do not change. In a browser a page with such a scroller gains one tab stop and one `generic` node.
- 61d73ed: The DOM producer now gives a `role="spinbutton"` with no `aria-valuenow` or `aria-valuetext` its implicit value of `0`, as WAI-ARIA 1.2 and Chromium do. A bare spinbutton's `a11y.value` is `"0"`, and a name built around one reads it: `<label><input type="checkbox"> Repeat <div role="spinbutton" tabindex="0" aria-label="n"></div> times</label>` is `"Repeat 0 times"`, not `"Repeat n times"`. `<input type="number">` keeps its own value (empty stays empty), and slider, scrollbar, separator, meter and progressbar still get no invented value. Saved DOM-producer snapshots that hold a bare spinbutton, or a name around one, will churn once. The native producer already reported `0`.
- ea56a96: A timeline prints a click after the focus its press moved, and typing as one line, on a page that has no focus of its own. Chromium sends no focus event to a page without system focus, such as a window behind another or a tab in the background, though focus moves all the same. The recorder found such a move only once the step was over. So `userEvent.type()` printed `click`, then `focus`, then `type`. And typing straight after a `focus()` call printed a `type` line, then the focus line, then a second `type` line. The recorder now also reads where focus is at each click, key and typed character, so both print the focus line first, with the typing as one line:

  ```
  focus     textbox "Display name"
  click     textbox "Display name"
  type      textbox "Display name"
  ```

  In `storybook-addon`, this is the Semantic Timeline panel of a Storybook whose window isn't the one in front, as when a play function reruns on a save in your editor. In `testing`, it is `recordTimeline` in a browser-mode runner or through the Playwright adapter, on a page without focus. jsdom sends focus events either way, so a timeline recorded there reads as before. `cli` and `mcp`, whose timelines record clicks, keys and typing from this release on, print them in the same order.

- 9fad38f: The `label-title-only` rule now counts a `<label>` or `aria-labelledby` only for the text it lends the field's accessible name, read the way the tree reads it. A label whose only text is `aria-hidden`, such as `<label for="e"><span aria-hidden="true">Email</span></label><input id="e" title="Email">`, labels nothing, so the field is named by its `title` alone and is now reported. Before, the rule read the label's raw text and let it pass. This applies to the DOM-produced trees `collectFindings` and `assertRules` audit, attached or not; the CLI's `audit` and the MCP's `audit_page`, which read Chromium's tree, already judged the label by the computed name. `inspector`, `react` and `storybook-addon` bundle the same core, which gains an internal helper for this, but their output doesn't change.

## 0.1.0-beta.25

### Minor Changes

- 84bde56: Set `a11yDiff`'s options once for the whole project. A suite that wants `{ childIds: false }` in every diff no longer has to pass it to every call, and a call that forgets it no longer records a snapshot the other way. Pass the defaults to `registerA11yMatchers` in the setup file:

  ```ts
  // vitest.setup.ts
  registerA11yMatchers(expect, {
    diff: { childIds: false, redact: [/\d{2}:\d{2}/] },
  });

  // a test
  expect(a11yDiff(before, root)).toMatchSnapshot(); // childIds: false, times redacted
  expect(a11yDiff(before, root, { childIds: true })).toMatchSnapshot(); // this call only
  ```

  In a suite without the matchers, `configureA11y({ diff })` from `@real-a11y-dev/testing` does the same.

  - A call's options win key by key, so `{ childIds: true }` keeps the project's `redact`. A call's `redact` replaces the project's list, and `redact: []` turns it off for that call.
  - Each call that passes `diff` replaces the diff defaults; `{ diff: {} }` clears them.
  - The defaults also apply to the text a `flow().expectChanges("…")` string is compared against and the diff a `ChangeSpec` failure prints, so both diff styles print alike. The snapshot report redacts an `a11yDiff` record with the same patterns as its text.
  - The defaults hold across the package's entries and module formats, so a default set through `@real-a11y-dev/testing/matchers` in a Jest (CommonJS) setup file reaches `a11yDiff` imported from `@real-a11y-dev/testing`.

  Nothing changes unless you set them: the built-in defaults are as before.

  Also fixed: `a11yDiff` on two plain trees (`ExtractionResult`s) threw `ReferenceError: Element is not defined` where there is no DOM, such as a Node test environment. It now diffs them, as documented.

- 77ec3b0: The `no-unlabeled-interactive` audit rule now also reports an unnamed `treeitem`, `tooltip`, `meter` or `progressbar`. WAI-ARIA 1.2 requires an accessible name for all four, yet they were skipped, so an unnamed one produced no finding. The rule id and severity (`error`) are unchanged; the message for these roles reads `Unlabeled element: tooltip <div> (this role requires an accessible name)`.

  **Breaking change.** Checks that passed before can now fail on pages with one of these four roles unnamed (for example a bare `<progress>` or `role="meter"`):

  - `real-a11y audit` exits 1 under the default `--fail-on error`. Migrate by naming the element (`aria-label` or a label), or pass `--fail-on` to change the threshold, or `--rules` to leave `no-unlabeled-interactive` out.
  - `real-a11y snapshot` lists the new findings, but only gates on them when `--fail-on error` is set (it defaults to `never`).
  - The MCP `audit_page` tool returns the new findings.
  - `assertNoUnlabeledInteractive()` and `toHaveNoUnlabeledInteractive` now throw for them. Name the element to fix it.

  `INTERACTIVE_ROLES` is unchanged.

- 1c29b66: New audit rule `unique-interactive-names`: a `warning` for two controls of one role that share an accessible name, such as a list of cards that each end in an "Accept" button. A screen-reader user who hears only the name, in the Tab order or in a list of the page's buttons, can't tell them apart. No specification requires unique names, so the message calls it best practice (WCAG 2.4.6, 2.4.9).

  - Buttons, links, checkboxes and switches are compared across the whole page. Radios, options, tabs, menu items and tree items are compared only within their own container, so the same "Yes" under two questions passes. A group counts as a container only when it has a name (a `<fieldset>` with a legend), except a tree's nested level, and an item an `aria-owns` claims belongs to its owner. Text fields aren't compared.
  - States, descriptions and names strict mode withheld don't count: an expanded and a collapsed "Options" are two "Options", and a different `aria-describedby` doesn't make two names unique. Links with the same name and the same `href` pass, and so do a path and an absolute URL with that path; `href="#"` and `javascript:` links don't count as one destination, nor do a `tel:` and an `sms:` link to one number.
  - In a native tree, each frame is compared on its own, and so is each player or field that draws controls of its own (every `<video controls>` has a "play", every date input a "Show date picker").
  - Each control gets a finding with its locator and, as context, its landmark (`in <region "Requests">`) and a link's `href` without its query or fragment, where a token would be, and the count stays out of the message, so adding a row doesn't change the findings already in a saved snapshot. The name is part of the finding's fingerprint, unlike other rules', so `real-a11y diff` reads a fixed duplicate and a new one as removed and new rather than changed.

  `@real-a11y-dev/testing` adds `assertUniqueInteractiveNames(root)`, the matcher `toHaveUniqueInteractiveNames()` and `sn.assertUniqueInteractiveNames()` on the Playwright handle, for both trees. All three throw on a finding, as `assertLandmarkStructure` does on its warnings.

  **Breaking change.** The rule is in `ALL_RULES`, so it runs by default, and checks that passed before can now fail. What changes for existing callers:

  - `collectFindings(root)` returns the new warnings, and `assertRules(root, ALL_RULES)` throws on them. A test that expects no findings at all can fail. Give each control a name of its own, filter the findings by `severity`, or pass a rule list without `unique-interactive-names`.
  - `real-a11y audit` lists the warnings but exits 0 under the default `--fail-on error`; only `--fail-on warning` gates on them. `real-a11y snapshot` lists them, and `real-a11y diff` against a baseline from before this release reports them as new warnings, which gate only under `--fail-on warning`.
  - The MCP `audit_page`, `inspect_page` and `checkpoint_findings` tools return them, and accept `unique-interactive-names` in `rules`.
  - `A11yRule` gains a member, so a `switch` or `Record` that covers every rule must add one.

- 1b072e9: A snapshot of the tab sequence or the heading outline can reach the snapshot report.

  - **`@real-a11y-dev/testing`:** `boxedTabSequenceSnapshot(root, options?)` and `boxedOutlineSnapshot(root, options?)`, from `@real-a11y-dev/testing/matchers`, box what `tabSequenceSnapshot` and `outlineSnapshot` print, as `boxedTreeSnapshot` boxes `treeSnapshot`. The text is the same, byte for byte; a committed snapshot changes once on the switch, losing the quotes a string snapshots inside. An outline whose first heading is below `h1` starts with indentation, which neither Jest nor Vitest keeps on an inline snapshot's first line: snapshot it with `toMatchSnapshot()`. The snapshot report records the tree each was printed from and opens it on what the text shows: the TAB view for a tab sequence, the headings filter for an outline, badged `tabs` and `outline` in the list. Where that view wouldn't list exactly what the text printed (an outline of a DOM-view tree holding headings AT can't reach, say), the record opens on the tree. A `tabSequenceSnapshot` or `outlineSnapshot` string still reaches no report, and still returns a string.
  - **`@real-a11y-dev/cli`:** `show-report` opens those records the same way.
  - **`@real-a11y-dev/inspector`, `@real-a11y-dev/storybook-addon`:** they re-release the bundled panel, which can now start on a role filter. Neither one asks it to, so nothing changes in their panels.

  A record says which view it opens on in a new optional `view` field. A report from an earlier release opens such a record on the tree, as before.

- a5dead0: `a11yDiff` prints a text change once. When an element's text changed and the text is its name before and after, the diff printed the same news twice, as an `a11y.name` line and a `dom.textContent` line with the same two strings. A live region announcing a message always got the pair. It now prints the `a11y.name` line alone:

  ```
  // was
  ~ status "That hour is closed.": a11y.name "" → "That hour is closed."
  ~ status "That hour is closed.": dom.textContent "" → "That hour is closed."

  // now
  ~ status "That hour is closed.": a11y.name "" → "That hour is closed."
  ```

  When the two differ, both lines still print. A button whose `aria-label` stays put while its text changes prints only its `dom.textContent` line, as before. So does a name from `aria-labelledby`, or one that also reads text in nested elements.

  **Breaking change.** A check that compares against the printed diff can fail where it held the pair:

  - **Snapshots:** a committed `a11yDiff` snapshot that holds such a pair loses its `dom.textContent` line. Re-record it (`vitest -u`, `jest -u`).
  - **`flow().expectChanges("…")` strings:** one that lists the pair fails until you delete its `dom.textContent` line.

  What does not change: `diffTrees` still lists both `a11y.name` and `dom.textContent` in a change's `changes`, so a `ChangeSpec` that asks for `changes: ["dom.textContent"]` still matches. A diff you pass to `serializeTreeDiff` with `a11y.name` filtered out of `changes` still prints its `dom.textContent` line, since no name line says it.

  `cli` and `mcp` re-release the bundled renderer; their output is unchanged by this release. Their `interact` and checkpoint diffs compare native trees, which carry no `dom.textContent`.

- ab4ee71: The DOM producer now reports `aria-roledescription`, `aria-haspopup`, `aria-orientation`, `aria-autocomplete`, `aria-keyshortcuts` and tree levels in `a11y.properties`, as the native producer already did.

  **Breaking change:** DOM tree text and snapshots gain tokens in the `{…}` block and `(level N)`. A `<button aria-roledescription="slide">` prints `button "x" {roledescription="slide"}`, `aria-haspopup="true"` prints `haspopup=menu`, a combobox prints `haspopup=listbox`, and a treeitem or a treegrid row prints `(level N)`, from its `aria-level` or, for a treeitem, its depth in `group`s. Implicit orientation (listbox, menu, tree and scrollbar vertical; menubar, tablist, toolbar, separator and slider horizontal) is reported too. Saved snapshots will churn: regenerate them. `toMatchA11yContract` now matches `haspopup` and `roledescription` against a DOM Element instead of throwing. `cli`'s `tabs` command, which reads the DOM, prints the new tokens.

- e61133f: The DOM producer no longer reports date, time, color and file inputs as `textbox`. HTML-AAM gives these input types "No corresponding role", so a screen reader never announces a text field for them.

  A `file` input is now a `button`, which is what Chromium and the native producer already report. `color`, `date`, `datetime-local`, `month`, `week` and `time` inputs now print HTML-AAM's computed-role strings: `html-input-color`, `html-input-date`, `html-input-datetime-local`, `html-input-month`, `html-input-week` and `html-input-time`. These are engine vocabulary, not authored ARIA, so an authored `role="html-input-date"` is still ignored and `validate` still rejects it. `text` inputs and unknown types stay `textbox`. A readonly date or time input keeps its `readonly` state; a color or file input does not get one.

  **Breaking change.** Role output for these inputs moves, so saved snapshots and contracts of a page with them will churn, and a `findByRole("textbox")` (or a Playwright `getByRole("textbox")`, which still falls back to `textbox` for the six non-file types) no longer matches them in the DOM tree. Migration: query a file input as `button` and the others by their `html-input-*` role, then regenerate saved snapshots and `toMatchA11yContract` contracts. A labelled `aria-labelledby` or `aria-describedby` reference to a file input now reads its name, not the chosen file names, since a `button` lends its name. The `tabs` command and `get_tab_order` tool list these inputs under the new roles, and the `no-unlabeled-interactive` audit rule now reports an unlabeled one under its new role. `cli`, `mcp`, `inspector`, `react`, `storybook-addon` and `testing` all bundle the engine; the native tree (`tree`, `audit` over CDP) is unchanged by this release.

- f41b553: The Playwright adapter's handle gains `recordTimeline(root?, options?)`: the timeline jsdom's `recordTimeline` records (where focus goes, what live regions announce, and with `{ interactions: true }` the keys, clicks and typing that caused it), recorded in a real Chromium page with the same options and lines. `stop()` resolves to the same box; its `.text` is what Playwright's `toMatchSnapshot` takes.

  ```ts
  const a11y = await attach(page);
  const timeline = await a11y.recordTimeline("main");
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByText("Draft deleted.")).toBeVisible();
  expect((await timeline.stop()).text).toMatchSnapshot("delete-draft.txt");
  ```

  - `root` is a CSS selector, by default the handle's `rootSelector`. A selector that matches nothing rejects.
  - The recorder runs in the page with either tree, `{ tree: "native" }` included, since the order exists only there. It is injected only while a timeline records, never with the audit bundle, and over CDP, so a strict CSP doesn't block it. The handle's `redactInput` carries over, and `redact` patterns apply to the lines.
  - A navigation ends the recording without losing it: `stop()` returns what came before and a closing line, `(a navigation ended the recording; the lines above came before it)`. A page that closes, or replaces the root without navigating, ends it with a line of its own.
  - It records the page's main frame, so it needs a `Page` in Chromium: a handle attached to a `Frame` rejects, as does a second recording before the first stops.
  - `PlaywrightTimeline` and `RecordTimelineOptions` are exported from `@real-a11y-dev/testing/playwright`.
  - The `/playwright` entry now carries the recorder's in-page bundle, about 47 kB gzipped as shipped. It runs in Node; nothing of it reaches a page until a timeline records.

- e130a45: Report a range widget's bounds as `a11y.properties.valuemin` and `valuemax` in DOM-produced trees. The DOM producer left the size of a slider, scrollbar, focusable separator, meter or progress bar out of its tree, so `a11yDiff` reported no change when `max` moved, and a DOM tree could not say what a native one (from `real-a11y tree`, MCP or the Playwright adapter's `tree: "native"`) already did.

  Each bound takes the authored `aria-valuemin`/`aria-valuemax` first, then HTML `min`/`max` on `<input type="range">`, `<input type="number">`, `<meter>` and `<progress>`, then the implicit default. The defaults are 0 and 100 for a slider, scrollbar, focusable separator, meter or progressbar, HTML's own for `<input type="range">` (0 and 100), `<meter>` (0 and 1) and `<progress>` (0 and its `max`, which defaults to 1). A spinbutton and `<input type="number">` get no default, and an empty or unparsable bound counts as absent. Numbers print as `String(Number(raw))`, so `1e2` is `"100"`.

  What this changes for you:

  - **Tree diffs and `toEqual` on `a11y.properties`:** a range widget's node gains `valuemin` and `valuemax`, so a saved diff or an assertion on the whole `properties` object needs updating.
  - **Current value:** unchanged. A slider with no `aria-valuenow` still has no value, where Chromium's tree says `50`.
  - **Still different from Chromium's tree:** Chromium reports `0`/`0` for a spinbutton and `valuemax=0` for `<input type="number" min="1">`, and turns an empty `aria-valuemax` into `0`. The DOM producer reports none of those.
  - **Snapshots:** a text snapshot prints roles and names, not these properties, so it does not change.

- 6dfb1c6: Add `recordTimeline(root, options?)`: a recorder that starts before an interaction and returns, from `stop()`, a boxed snapshot of what a keyboard and screen-reader user met during it, in order. A diff sees the page at two moments; the timeline also shows what came and went between them.

  ```
  focus     button "Delete draft"
  announce  status "Deleting…"
  focus     (none)
  announce  status "Draft deleted."
  focus     button "New draft"
  ```

  A `focus` line names the focused node as `tabSequenceSnapshot` prints a stop, `role "name" {states}`, with `[hidden]` where assistive tech can't reach it, and `(none)` is focus resting on the page, including when the focused element is removed, which fires no event. An `announce` line is the text a live region gains (`aria-live`, or a `status`, `alert`, `log` or `<output>`), its text nodes read as a screen reader could read them, with `{live=…}` when `aria-live` sets a politeness the role doesn't imply. Lines follow the order the page made its changes; what one synchronous block does is read once, as it renders. `{ focus: false }` or `{ announcements: false }` records one half alone, and `redact` masks names and announced text as in the other snapshots.

- 88cf33c: New types-only entry, `@real-a11y-dev/testing/matchers/vitest4`, types the matchers on Vitest 3 and 4. `./matchers/vitest` merges into Vitest 5's `Assertion<R, T>`, and an interface merge must repeat the original's type parameters. On Vitest 3 or 4, whose `Assertion` is `Assertion<T = any>`, it reports TS2428 under `skipLibCheck: false`. Under `skipLibCheck: true` the error is suppressed and the matchers still type, through a merge TypeScript has rejected. The new entry declares the older shape, so a project that can't move to Vitest 5 yet, which needs Node.js 22.12+, can type-check cleanly:

  ```ts
  // vitest.setup.ts, on Vitest 3 or 4
  import { expect } from "vitest";
  import { registerA11yMatchers } from "@real-a11y-dev/testing/matchers";
  import "@real-a11y-dev/testing/matchers/vitest4"; // instead of …/matchers/vitest

  registerA11yMatchers(expect);
  ```

  Import the entry for the Vitest you have, not both: each fails with TS2428 on the other's major. Switch back to `./matchers/vitest` when you upgrade to Vitest 5. Like the other types entries, it ships no runtime code. Nothing changes for an existing import.

- 69ef285: `recordTimeline` and `real-a11y timeline stop` flag a live region that arrived holding its text. When a region, or a container around it, is inserted already holding its message, its announce line ends in `{inserted}`, sharing the block with `{live=…}`:

  ```
  announce  status "Saved." {inserted}
  announce  generic "3 results" {live=polite, inserted}
  ```

  Most screen readers don't announce such a region, so the flag marks a message nobody may hear; write the message into a region already on the page instead. A region inserted empty and written in a later step prints no flag, nor does an `alert`, which is announced on arrival with what it holds, nor a region inside one, nor a region added to a live container already on the page (a toast container, a `log`), which announces it, nor a region revealed holding its text. Where a timeline snapshot carries the flag, check the message is heard before you commit it, or move the message into a region that is already there.

  In `cli`, `timeline stop` prints the same flag, and with `--format json` a flagged announce event carries `inserted: true`, and so does an `alert` that arrived on its own: the event states the fact, and only the line leaves it off for an alert. Under `--redact-input` an inserted region's text is still withheld (`announce  generic "[redacted]" {live=polite, inserted}`). `mcp`'s timeline tools print the same flag.

- d640358: Add `{ interactions: true }` to `recordTimeline`: the timeline also prints what the user did, among the lines for what the page did. Off by default.

  ```
  press     Tab
  focus     button "Delete draft"
  click     button "Delete draft"
  announce  status "Deleting…"
  type      textbox "Email"
  ```

  A `press` line is a key that types no text (`Tab`, `Shift+Tab`, `Escape`, an arrow, `Space` outside a text field, `Enter` outside a `<textarea>` or an editor, a `Ctrl` or `Meta` shortcut), one line per press. A `click` line is a `click` event the page received, named as a focus line names its node, so `fireEvent.click` prints a click with no focus move and a pointer click prints its focus line first. A `type` line is typing into a field, one line however many keystrokes, naming the field and never what was typed: no typed character, `input` data or clipboard content reaches a line, a click or type line builds its name as strict mode does, and a sensitive field prints its role and name alone.

### Patch Changes

- c29f2e6: The DOM producer now reports `autocomplete=list` for an authored `role="combobox"` on a color or range `<input>` whose `list` resolves to a `<datalist>`, as Chromium does. Saved DOM snapshots of such an input gain `autocomplete=list`. `mcp` reads Chromium's native tree, so its own output does not change; it ships the updated engine.
- 37a4a1b: An ARIA `role="combobox"` that cannot take focus (no `tabindex`, not editable, not an `<input>`) no longer reads its text as a value, and no longer lends that text to the name around it. `<h2>Sort by <div role="combobox">Date</div></h2>` is now `heading "Sort by"`, as Chromium and the native tree report it, instead of `heading "Sort by Date"`. Give the combobox `tabindex="0"` or `"-1"` and it reads "Date" again. A non-focusable `listbox` or `textbox` still lends its choice or text, and an `aria-labelledby` that points straight at the combobox still reads its text. DOM-producer trees, `tabs` output and saved snapshots of such markup will churn.
- 569cac3: Typing now sends its `input` and `beforeinput` events composed, as a browser does, so a listener on the document hears typing into a field inside a shadow root. `change` stays uncomposed, as it is natively.

  In `@real-a11y-dev/testing`, `dispatch(node, "type", …)` and `flow().type()` into a field inside an open shadow root now print a `type` line in a `recordTimeline(…, { interactions: true })` timeline without focus having been in that root first, and the step settles one debounce after the typing instead of waiting out `waitTimeout`. In `@real-a11y-dev/cli` and `@real-a11y-dev/mcp`, typing into a field inside a shadow root reaches the page's document-level `input` and `beforeinput` listeners, as a person's typing does. A document-level `beforeinput` listener that cancels the event now stops the text being written into a contenteditable inside a shadow root, as it would for a person's typing.

- d583a93: `heading-order` no longer drops a `role="heading"` that has no valid `aria-level` on the DOM path. The rule compares it at level 2, the level Chromium exposes, so `<h1>`, an unlevelled heading, then `<h3>` is no longer reported as a skip from h1, and a skip right after it reads "the previous heading was h2". This changes the findings of `collectFindings`, `assertHeadingOrder`, `toHaveValidHeadingOrder` and `attach(page)` on the DOM tree. `cli` and `mcp` re-release the bundled engine; their native-tree output is unchanged by this release. The missing `aria-level` itself is still reported by `toBeValidA11yTree`.
- 3b8b6af: The `image-alt` message now gives advice the element can follow. An unnamed `<svg>` is told to add a `<title>` or `aria-label`, or `aria-hidden="true"` if it is decorative, and an unnamed `role="img"` on another element is told to add `aria-label` or `aria-labelledby`. Only `<img>` keeps the `alt` advice, since `svg` and `span` have no `alt` attribute. Which nodes are reported does not change. The message shows in cli `audit`, `inspect` and `snapshot`, mcp `audit_page` and `inspect_page`, and testing's `collectFindings` and `assertRules`; saved snapshots that record the message for an `svg` or `role="img"` finding will churn.
- 3a9234b: Stop widening a tree to the whole page for a live region the page renders in place beside the root. Extraction widens to `document.body` when an overlay sits outside the root, so that a portaled toast or menu joins the tree, but it took any visible live region with text for one: a `<p role="status">Loading…</p>` in the same `<main>` as the form under test turned `treeSnapshot(form)` into a page snapshot and put the page's links into `tabSequenceSnapshot(form)`. A live region (`status`, `alert`, `log`, or `aria-live="polite"`/`"assertive"`) now widens only when it sits in a different child of `<body>` from the root, which is where portals mount:

  ```html
  <main>
    <h1>Page</h1>
    <p role="status">Loading…</p>
    <form aria-label="Zone">
      <input aria-label="Radius" /><button>Save</button>
    </form>
  </main>
  <!-- treeSnapshot(form) before: main, heading "Page", status "Loading…", form "Zone"…
                          after:  form "Zone" with its textbox and button -->
  ```

  A toast portaled to `<body>` still widens, and so does a menu, listbox or dialog the page renders in place: only live regions are exempt. A live region in another child of `<body>` from the root (a status in `<header>` with the root in `<main>`, or both directly under `<body>`) still widens, because nothing in that markup tells it from a portal. The trade: a toaster that renders in place inside the app's container rather than portaling to `<body>` (react-hot-toast's and Sonner's `<Toaster />` do), or a toast portaled into a host element inside that container, no longer brings its toasts into a tree rooted at a component beside it; pass a root that contains the toaster or the host to see them. Saved a11y snapshots of a component that sat beside such a live region shrink to the component and need re-recording. The Storybook panel's change marks follow the same rule. `cli` and `mcp` change only in the tab order scoped to a root (`real-a11y tabs --root`, `get_tab_order` with `rootSelector`), the one output they build with the DOM producer.

- cd04d47: Stop jsdom 30 and earlier logging `Not implemented: Window's getComputedStyle() method: with pseudo-elements` in tests that fake `navigator.userAgent`. Under jsdom, names read from content skip the `::before` / `::after` style read: jsdom 30 and earlier do not implement it, and jsdom 31, which does, is skipped too, so a name is the same under every jsdom version. jsdom was recognised by finding "jsdom" in `navigator.userAgent` on every call. A test that fakes a phone's user agent, common when the code under test detects iOS or Android, defeated that, and jsdom 30 reported the call twice per name computed:

  ```js
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) …",
  });
  treeSnapshot(document.body); // logged "Not implemented" twice per name
  ```

  The check now reads the user agent through `Navigator.prototype`'s own getter, which an own property on `navigator` does not reach. Where a test replaces `navigator` whole (`vi.stubGlobal("navigator", …)`), it recognises jsdom by the error jsdom's getter throws for the stand-in. Once a window is found to be jsdom's, that answer is kept, and every bundled copy of the engine in the page shares it. Names and snapshots are unchanged: jsdom 30 returned the element's own style for those calls, which has no generated content.

  - **In a browser** nothing changes: the getter returns the browser's own user agent, as before.
  - **`cli` and `mcp`** re-release the bundled engine; their output is unchanged by this release, since they never run it under jsdom.

- 90eb69b: Stop widening a tree to the whole page for a menubar outside the root. Extraction widens to `document.body` when an overlay sits outside the root, so that a portaled menu or toast joins the tree, and it counted `role="menubar"` as one. But a menubar is a bar the page keeps showing, usually the site's top navigation: on a page with one, `treeSnapshot(form)` became a page snapshot and `tabSequenceSnapshot(form)` took in the bar's links, wherever the form was. A menubar now never counts as an overlay:

  ```html
  <header>
    <nav>
      <ul role="menubar" aria-label="Site">
        <li role="none"><a role="menuitem" href="/">Home</a></li>
      </ul>
    </nav>
  </header>
  <main>
    <form aria-label="Zone">
      <input aria-label="Radius" /><button>Save</button>
    </form>
  </main>
  <!-- treeSnapshot(form) before: the whole page, menubar "Site" included
                          after:  form "Zone" with its textbox and button -->
  ```

  A menu the bar opens (`role="menu"`) is still an overlay, wherever it mounts, so while one is open the tree still widens to take it in. A menubar that carries `aria-live="polite"` or `"assertive"` is a live region like any other: it widens from a different child of `<body>` than the root, and not from the root's own. Saved a11y snapshots of a component on a page with a menubar shrink to the component and need re-recording. The Storybook panel's change marks follow the same rule. `cli` and `mcp` change only in the tab order scoped to a root (`real-a11y tabs --root`, `get_tab_order` with `rootSelector`), the one output they build with the DOM producer.

- cc31d63: The native tree reads an unlabeled `<input type="file">` as `button ""`, not Chromium's own "Choose File" ("Choose Files" with `multiple`). HTML-AAM gives the input no name and the DOM producer already read it that way; Chromium's button text had hidden the input from `no-unlabeled-interactive`, so `real-a11y audit`, the MCP audit tool and `@real-a11y-dev/testing` with `{ tree: "native" }` reported nothing, and `--redact-input` printed `[redacted]`. Both audit paths now report one `no-unlabeled-interactive` finding for it, a title-only file input included (Chromium makes its `title` the description). The built-in name is found by Chromium's name trace, so it works in any locale; names from `aria-label`, a `<label>` or `aria-labelledby` are untouched. Saved native snapshots, and any native-tree lookup that matched "Choose File", change: the normalized vocabulary version moves from 13 to 14.
- 9030df5: The native tree now keys a node's popup property as `haspopup`, not `hasPopup`. `a11y.properties.hasPopup` was Chromium's own spelling, and every other key, and the printed `{haspopup=menu}`, is the ARIA attribute name without `aria-`, in lowercase. Code that reads a native tree's `a11y.properties` as data, such as a `@real-a11y-dev/testing` helper that takes a native tree from Playwright, now finds `haspopup`; read that key where you read `hasPopup`. The key was never documented, so this is a patch. The printed tree text that `cli` and `mcp` return, and the text of saved snapshots and contracts, is unchanged, except for the whitespace-only `roledescription` case below.

  A native node whose `aria-roledescription` is empty or only whitespace no longer carries a `roledescription` property, and so no longer prints one in the tree text: WAI-ARIA 1.2 says user agents must not expose one. `@real-a11y-dev/testing`'s validator now reads a property back under its real attribute name, so a node with `haspopup` validates with `aria-haspopup` and one with the media `captions` flag no longer gets a stray `aria-captions`.

  `inspector`, `react` and `storybook-addon` also bundle the engine and take a size-budget increase, but they read no native tree and the DOM tree they build is unchanged, so they take no entry.

- 1b072e9: The snapshot report's records no longer say which option of a sensitive field is chosen, and keep an editor's tab stops in place.

  - **A sensitive choice:** the tree withholds which option of a sensitive field's popup is chosen (a card-expiry month, say), and the tab order names its one stop `[redacted]`. A record still said which: the chosen option kept its `tabindex="0"` beside the others' `-1`, and focus on it; and where the tree marks only the chosen item (a pressed button among buttons in a dialog), the mark said so too. Every option of such a popup now reads alike in a record. A list box's or a date grid's options have no `tabindex` and aren't focusable, and elsewhere in the popup the chosen item reads as the others do. Focus on any of them shows on what the choice is made in: the list box, the grid, or the popup, never a date grid's cell, which would say the day. A tab sequence that printed such a stop as `[redacted]` opens on the tree. This applies to every boxed tree snapshot's record, not only a tab sequence's.
  - **An editor's tab stops:** a record leaves out what is inside a rich-text editor, and that took a tab stop inside one with it, such as a mention chip's link. The TAB view then listed one stop fewer than the text. Each such stop now stays in its place, named `[redacted]` and carrying no text or state.

- d4d685b: The DOM producer's tab sequence now lists a focusable frame. An `<iframe>`, and an `<object>` showing an HTML or SVG document, are one stop where Tab enters them, as in Chromium; before, `real-a11y tabs`, `get_tab_order`, `getTabSequence` and `toHaveTabSequence` left them out. A frame with a negative `tabindex`, `visibility: hidden`, `inert` or `display: contents` stays out. Side effects: an `iframe` in the inspector, react and storybook-addon trees gains a focusable mark and a FOCUS action, and an `<object>` showing a document appears as an unnamed `generic` node. `isFocusable()` is unchanged, so roles and states do not move. Saved snapshots and tab-order assertions over pages with frames will churn.
- 5c357db: The timeline view's recorder (ADR-0002) is injected into a page only while a timeline records, as a second bundle beside the page bundle, so the default page bundle is unchanged. Each run of events leaves the page as it settles, so a navigation keeps what came before. The CLI's `timeline` command, the MCP server's timeline tools and `testing`'s Playwright adapter inject it, and carry the bundle in their own builds.

  `recordTimeline` in `testing` runs the same recorder in the page it tests, so they record the same events. A block that removes more children than the engine's argument limit (clearing a container of about 125 000 nodes) keeps its announcement rather than throwing out of the recorder, and a page element named `activeElement` (`<img name="activeElement">`) never stands in for a focus move.

- da68cf8: Internal, no behaviour change: `recordTimeline`'s recorder lives in the internal `core` package and its line format in `serialize`, so every surface with the timeline view records it and prints it the same way (ADR-0002). The recorder records events, a focus stop or an announcement, and `serialize` writes them as lines.

## 0.1.0-beta.24

### Minor Changes

- 898d2db: A paragraph that mixes text with links now keeps its reading order. The tree used to fold the paragraph's own text into its name and list the links after it, so `<p>You accept our <a href="/terms">terms</a> and have read our <a href="/privacy">privacy policy</a>.</p>` printed `paragraph "You accept our and have read our ."`: no sentence, and no way to tell where a link sits. Each run of text is now a `text` row between the children, in the order a browser's accessibility tree has them:

  ```
  paragraph
    text "You accept our"
    link "terms"
    text "and have read our"
    link "privacy policy"
    text "."
  ```

  This applies to the prose roles whose text is their content (`paragraph`, `listitem`, `blockquote`, `term`, `definition`, `caption`, `code`, `strong`, `emphasis`, `mark`, `deletion`, `insertion`, `subscript`, `superscript`, `time`), in both producers: the in-page tree (`treeSnapshot`, the matchers, the inspector, React and Storybook panels) and Chromium's tree (`real-a11y tree`, `inspect`, `snapshot`, the MCP tree tools, the Playwright adapter's `tree: "native"`).

  `text` is not an ARIA role. A row has no element of its own, takes no action, and holds no children. Each run is trimmed, and a run of only white space prints no row. A role-less inline wrapper (`<b>`, `<span>`) stays part of the run around it.

  ## Breaking change

  Snapshots of an element that mixes its own text with a link, a `<code>`, a `<strong>` or another child with a role need re-recording: the element loses its name and gains `text` rows. A test that read such an element's `a11y.name` now finds `""`, and its text on the `text` children.

  What does not change: an element with only text (`paragraph "Sent"`, `<p>Pure <b>bold</b> text.</p>`), one its author named with `aria-label`, `aria-labelledby` or `title`, and every role named from its content (a heading, link, button or cell keeps its whole content as its name).

- 332fe26: Add the **snapshot report**: `@real-a11y-dev/testing/reporter` for Vitest and `@real-a11y-dev/testing/reporter/jest` for Jest, reporters that draw every boxed snapshot of a run the way the Semantic Navigator panel draws a tree, in one HTML page.

  A snapshot's text leaves much of the tree out, by design: it prints a short list of states, and nothing about what an element takes. The report shows the rest. Add the reporter, and after every run `a11y-snapshots/index.html` lists each `boxedTreeSnapshot()` and `a11yDiff()` snapshot by test file and test:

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

  - **A tree snapshot** is a tree you can open and close, with each row's states and what it takes, the panel's filters, and the TAB view.
  - **A diff** opens on its after tree with what changed marked: new rows, changed rows with the field that changed, and a count of rows removed. The before tree is one click away.
  - **The snapshot's text** sits beside it, its `+`, `-` and `~` lines coloured.

  The page is one self-contained file that opens from disk, so it also works as a CI artifact. A rerun in watch mode replaces only the records of the files it ran. `outputDir` moves it (default `"a11y-snapshots"`, relative to Vitest's `root` or Jest's `rootDir`). The reporters need Vitest 3 or later, or Jest 29 or later, and Node 20.16 or later.

  What this changes for you:

  - **Nothing, unless you add the reporter.** It changes no `.snap` text, which is still what a test asserts. The report never fails a run.
  - **A record carries nothing typed into the page.** It carries the tree's states, as the text does, but no field value, even where the snapshot printed one with `values: true` (the text beside the tree still shows it), and nothing inside a rich-text editor. Sensitive fields stay masked, `redactInput: true` withholds every value as it does from the text, and a snapshot's `redact` patterns apply to everything in a record the page supplied (names, descriptions, text and attribute values), never to its node ids, roles, `tabindex`, heading levels or states.
  - **Only boxed snapshots appear.** A snapshot of a plain string, such as `expect(treeSnapshot(el)).toMatchSnapshot()`, has no tree behind it; snapshot `boxedTreeSnapshot(el)` instead. A record is named after its test, which the reporter reads from the `expect` given to `registerA11yMatchers(expect)`, or the runner's own. Concurrent tests aren't recorded: their shared `expect` can't say which of them took a snapshot.
  - **The report deletes only what it wrote.** Pointed at an `outputDir` whose `records/` folder it didn't make, it leaves that folder alone and records nothing. An `index.html` it didn't write stays as it is, and the run says so.
  - **`REAL_A11Y_TREES_DIR`** is the switch the reporter sets for its run: while it is set, each boxed snapshot also writes the tree behind it to that directory as JSON. Set it yourself only to keep those records without the reporter.

- 23f6e95: Tree and tab text print each node's states, description and announced properties in a `{…}` block, on by default. A checked and an unchecked checkbox no longer read the same:

  ```
  checkbox "Subscribe" {checked}
  checkbox "Subscribe" {checked=false}
  button "Menu" {expanded=false, haspopup=menu} [focused]
  textbox "Email" = "a@b.c" {required, invalid, description="We never share it"}
  link "Docs" {current=page}
  ```

  The block follows the name, the value and `(level N)`, and comes before `[focused]`. It prints an allowlist, in a fixed order, and only values that carry information: `checked` and `pressed` (set, `false` or `mixed`), `expanded` (set or `false`), `selected`, `disabled`, `readonly`, `required` and `invalid` only when set, `current` and `haspopup` as tokens, and `roledescription` and `description` JSON-quoted and run through `redact`. Nothing else prints (`focusable`, `editable`, `busy`, `modal`, …). The outline and the `~` lines of a tree diff are unchanged. See [What a line carries](https://real-a11y.dev/packages/testing/snapshots#what-a-line-carries).

  - **`@real-a11y-dev/testing`:** `treeSnapshot` and `tabSequenceSnapshot` take `states` (default `true`), and so do the Playwright adapter's `treeSnapshot()` and `tabSequenceSnapshot()` (its options type is the new `TabSequenceSnapshotOptions`). `flow().expectTree(expected, options)` takes `treeSnapshot`'s options. `states: false` prints the text without blocks, byte for byte.
  - **A `generic` that carries a state prints** in the tree view, so a `<details>` summary reads `generic "Shipping" {expanded=false}` where the DOM tree folded it away. `aria-haspopup="true"` prints as `haspopup=menu`, the popup ARIA says it means.
  - **`toMatchA11yContract`:** a contract line's `{…}` block is now checked against a DOM Element's tree, where it threw before. A token the tree text never prints (`checked=true`, `disabled=false`, `current="false"`, a key such as `Checked` or `focusable`) is an error that names the form that prints, since it could never match. Against a DOM Element, `haspopup` and `roledescription` throw too: the DOM producer doesn't read them, so they could only fail, and pass under `.not`.
  - **`@real-a11y-dev/cli` and `@real-a11y-dev/mcp`:** every tree and tab view carries the block: `real-a11y tree`, `tabs` and `inspect`, a `snapshot` artifact's tree, and the MCP `get_semantic_tree`, `get_tab_order` and `inspect_page` tools and findings checkpoints. In a structural diff summary, a state change to a renamed tab stop is reported under the tab view, where it was reported under the tree view. `real-a11y interact --step` takes a tree line pasted with its block and `[focused]` marker, which it ignores: a step targets role and name.
  - **A sensitive list box's selection stays withheld.** In Chromium's tree, a `<select size="3" autocomplete="cc-exp-year">` holds no value of its own, so its options kept `selected` and would have printed which one was chosen. They no longer carry it, as a sensitive drop-down's options already didn't. Nor does a disabled sensitive select's option keep its markup `selected` attribute on the `dom` facet of `nativeTree()`'s result, where Chromium leaves the state off a disabled option; in strict mode (`redactInput`), no select's option does.

  ### Breaking change

  Every committed tree or tab snapshot holding a node with a state or a description changes once.

  - **Snapshots** (`treeSnapshot`, `tabSequenceSnapshot`, `boxedTreeSnapshot`): re-record them (`vitest -u`, `jest -u`) to take the states in. To keep comparing with a baseline committed before this release, pass `states: false`, which undoes the block alone: a snapshot this release's other changes reach, such as a paragraph's `text` rows, still needs re-recording.
  - **New lines for stateful generics:** a `generic` that carries a state, such as a `<details>` summary, now prints as a line of its own, so its subtree sits one level deeper in snapshots and `expectTree` expectations. `{ states: false }` keeps it folded away. `toMatchA11yContract` only shows it to a contract that writes a block, so a strict contract without one compares as before.
  - **`flow().expectTree()`:** a hand-written expectation compares against text with blocks now. Add the blocks, or pass `{ states: false }` as its second argument.
  - **Contracts:** a line that writes an unprintable token now throws, and so does a `haspopup` or `roledescription` token checked against a DOM Element. Write the printed form, such as `{checked}` for `{checked=true}`, or drop the token: a line without a block says nothing about states.
  - **CLI and MCP baselines:** `real-a11y diff` against a `snapshot` artifact captured before this release, and `diff_checkpoints` against an older exported checkpoint, report each stateful line once, as `States changed: checkbox "Subscribe": (none) → checked`, and say why (a warning on stderr, a note in `diff_checkpoints`). Capture the baseline again with this release, or capture the new side with `--no-states` (`states: false` in MCP). `diff_findings` against an imported older artifact already compares without blocks.

### Patch Changes

- b633149: Add `real-a11y show-report`, which opens the snapshot report of your tests in the browser and keeps it current. The page redraws as tests write new snapshots, so it follows a watch-mode run in another terminal without a reload:

  ```sh
  npx vitest --watch          # in one terminal
  npx real-a11y show-report   # in another
  ```

  It reads the records `@real-a11y-dev/testing/reporter` writes (`./a11y-snapshots`, or the folder you name), runs no tests itself, and serves the page on `127.0.0.1` only. `--port` picks the port and `--no-open` leaves the browser closed.

- 0248468: `toMatchA11yContract` checks a `{…}` states block written on a contract line, for tree text that prints one (`checkbox "Subscribe" {checked}`).

  - **Containment** (the default): the received node must carry at least the block's tokens, in any order. A quoted value is compared decoded, with typography folded as in names. `checkbox "Subscribe" {checked}` fails against an unchecked box, and the failure names the missing tokens.
  - **`{ strict: true }`:** a block must hold exactly the received node's tokens, in any order, byte for byte. The failure shows each side's block as written.
  - **`{}`** asserts that the node has no states, in both modes.
  - **A line without a block** says nothing about states, in both modes, so existing contracts match as before.
  - **Against a DOM Element**, the block is checked against the Element's own tree text, which prints states too. A `haspopup` or `roledescription` token throws there, with or without `.not`, rather than pass on a check it can't make: the DOM producer reads neither.
  - **Field values:** a line's `= "value"` is read as the value, not as part of the name, so `textbox "Email"` matches a received `textbox "Email" = "a@b.c"`, where it failed before; a contract that writes `= "value"` asserts it, and against a DOM Element is checked against the tree with values on. A name the serializer prints with ` = "` inside it stays the name.

- 23f6e95: The in-page tree no longer gives an element a description that only repeats its own text. `<a href="#setup" title="Setup">Setup</a>` read as link "Setup" described by "Setup"; Chromium exposes no such description, so a screen reader hears none, and the native tree already printed none. It now reads as link "Setup" with no description, in `treeSnapshot`, `tabSequenceSnapshot`, `real-a11y tabs`, the MCP `get_tab_order` tool and the inspector, React and Storybook panels. A `title` that differs from the text, even only in case or spacing, still describes the element, and so does one beside a name from `aria-label` or `alt`, as in Chromium.

  `inspector`, `react` and `storybook-addon` bundle the extractor, so they ship the change too; their panels show the description.

- 64eacb6: Read CSS generated content and `text-transform` into the names the DOM producer computes from content. A button that reads "before label after" on screen was named `label`, and an uppercase heading kept its source casing, so a jsdom or in-page name differed from the one Chromium exposes to assistive technology. accname 1.2 step 2F says `::before` content is prepended and `::after` content appended without a space:

  ```html
  <style>
    .x::before {
      content: "before ";
    }
    .alt::before {
      content: "★" / "Favourite ";
    }
  </style>
  <button class="x">label</button>
  <button class="alt">item</button>
  <h2 style="text-transform: uppercase">Call us</h2>
  ```

  ```
  before: button "label"           button "item"             heading "Call us"
  after:  button "before label"     button "Favourite item"   heading "CALL US"
  ```

  - **Generated content** counts for the host, its descendants, `aria-labelledby` targets and label elements. Strings and `attr()` count; `counter()`, `url()` and quote marks add nothing, and in the alternative-text form `X / Y` only `Y` counts. Inline generated text joins with no space; a pseudo-element laid out as a box (`inline-block`, `block`) is spaced like any box, as in Chromium.
  - **`text-transform`** `uppercase`, `lowercase` and `capitalize` apply to the text they transform.
  - **Under jsdom** generated content still contributes nothing, because jsdom does not implement pseudo-element styles; `text-transform` applies there too.
  - **Snapshots:** a saved snapshot, diff or baseline recorded from a page that uses either will churn, and needs re-recording.
  - **`cli` / `mcp`:** only the tab order from `real-a11y tabs` and `get_tab_order` is built with the DOM producer. Everything else they print reads Chromium's own tree, which already included both.

- 80c6714: Read lists, list items, cells, grid cells, column and row headers and visible tooltips into the name of the button, link or heading that holds them, and name a grid row from its cells. The DOM producer stopped at every one of those roles, so `<button><ul><li>One</li><li>Two</li></ul></button>` was `button ""` where Chromium says `"One Two"`, and `no-unlabeled-interactive` reported it as unlabeled. A row is named from its content only in a `grid` or `treegrid`, as in Chromium, so an orphan `role="row"` or a row in a `role="table"` that held direct text no longer takes it as a name:

  ```html
  <button>
    <ul>
      <li>One</li>
      <li>Two</li>
    </ul>
  </button>
  <!-- before: button ""      after: button "One Two" -->
  <button>Save<span role="tooltip">Saves the file</span></button>
  <!-- before: button "Save"  after: button "SaveSaves the file" -->
  <table role="grid">
    <tr>
      <th>H</th>
      <td>C</td>
    </tr>
  </table>
  <!-- before: row ""         after: row "H C" -->
  ```

  Saved a11y snapshots and diffs of such markup change and need re-recording. Item widgets nested in item widgets, and tables, stay barriers. `cli` and `mcp` change only in the tab order (`real-a11y tabs`, `get_tab_order`), the one output they build with the DOM producer; everything else they print reads Chromium's own tree, which already had these names.

- 398887c: The native tree now reads the content of the page's iframes. It read only the top frame's document, so every `Iframe` row in `tree`, `audit`, `inspect`, `outline`, `snapshot`, the MCP tools and the testing package's native mode was empty: an embedded form, payment frame or widget was never printed or audited, and nothing said so. Each frame Chromium runs in the page's own process now sits under its `Iframe` row, one level deeper, as a screen reader reads it, and `audit` checks the controls inside it. Its fields follow the same value policy as the page's: a card number or password inside a payment frame reads `[redacted]`, and `--redact-input` / `redactInput` withholds every value. A finding inside a frame is located from the frame's own `<iframe>`, then `>>>`, then its path inside the frame (`#checkout >>> body > form > button`), so it never takes the fingerprint of one of the page's findings. `heading-order` and `landmark-structure` (and `assertHeadingOrder()` / `assertLandmarkStructure()`) judge the page's own document only, so an embedded widget's `<h1>` or `<main>` is not reported as a second one of the page's. On a session pinned to origins (`--storage-state` with its target and `--audit-origin`, `REAL_A11Y_MCP_ALLOWED_ORIGINS`), a frame whose document comes from any other origin is not read either, and its row stays empty: the pin checks the page's own URL, and the frame would carry the same cookies into the output. A `srcdoc`, `about:blank` or `data:` frame holds the page's own markup and is read. Saved native snapshots and baselines of pages with iframes will churn: re-record them.
- 0cec72e: The native tree now reads iframes Chromium runs in a process of their own. Under site isolation — the Chrome for Testing `real-a11y install` fetches, and any Chrome reached over `--cdp` — a cross-site or `sandbox`ed `<iframe>` runs in its own renderer process, so its row in `tree`, `audit`, `inspect`, `outline`, `snapshot`, the MCP tools and the testing package's native mode still came back empty after iframes were first read. Each such frame is now read over a session of its own and sits under its `Iframe` row like any other: its fields follow the same value policy (a card number in a cross-site payment frame reads `[redacted]`, and `--redact-input` / `redactInput` withholds every value), its nodes are located from the frame's own `<iframe>` (`… >>> body > form > button`), and a session pinned to origins still reads only frames from them. Node ids in such a frame carry the frame (`ax-dom-8@<frameId>.<documentId>`), since element ids restart in every process. Saved native snapshots and baselines of pages with cross-site or sandboxed iframes will churn: re-record them.
- 55f3445: A sensitive field's popup no longer says which option is chosen. An ARIA combobox for a payment or credential field (`<input role="combobox" autocomplete="cc-exp-month">`) withholds its value as `[redacted]`, but the listbox it opens is not its descendant, so the option there kept `selected`, and since tree text prints a `{…}` states block by default, `option "03" {selected}` said what the field held. Now no option carries `selected` inside a sensitive field, or anywhere in what one controls (`aria-controls`) or owns (`aria-owns`), in either producer:

  - **Chromium's tree** (`real-a11y tree`, `inspect`, `snapshot`, the MCP tree tools, the Playwright adapter's `tree: "native"`): Chromium leaves an owned listbox where it is under an `<input>`, so both relations are followed from the field.
  - **The in-page tree** (`treeSnapshot`, the matchers, `real-a11y tabs`, `get_tab_order`, and the inspector, React and Storybook panels): the same rule, which also closes an older gap where an authored `aria-selected` on a sensitive `<select>`'s option still printed.

  The relations count on the field or on an ARIA 1.1 combobox wrapped around it (`<div role="combobox" aria-controls="…"><input autocomplete="cc-number"></div>`), the field in its shadow root or slotted into it included, and everything such a wrapper holds counts as its popup too, whether or not Chromium relates the field to it. So does the listbox a sensitive field points `aria-activedescendant` into, and one behind a wrapper Chromium leaves out of its tree (`aria-controls` naming a `role="presentation"` element, which Chromium reports with no target): the native producers find that one in the document they already read. The live panels keep it withheld when a field gains its relation, becomes sensitive, or arrives after the first read, and when a choice is made, cleared or added in such a popup. An ordinary combobox's popup keeps `{selected}`.

  The chosen option no longer reaches a name either. A name built around the popup reads it in, as a field's value: `<label>Expiry month <input role="combobox" autocomplete="cc-exp-month" aria-controls="lb"> <ul role="listbox" id="lb">…</ul></label>` printed `combobox "Expiry month 03"` in both trees, and so did a name or description that names the listbox by `aria-labelledby` / `aria-describedby`, or a cell around it. Such a name now reads `"[redacted]"` and such a description is dropped, as for a sensitive field's own value; so does one that reads the chosen option itself, a drop-down `<select>`'s included, or a multi-row `<select size="3" autocomplete="cc-exp-year">`. No node in such a popup keeps a description, wherever it comes from (`aria-describedby`, `aria-description`, `title`): one only the chosen option carries would say which it is. A popup with nothing chosen lends nothing, so its names and descriptions are kept. Strict mode (`redactInput`) withholds the selection inside every choice field, as before, and now also in what a sensitive one controls or owns; an ordinary combobox's popup outside it still shows its selection there.

  `toBeValidA11yTree` no longer fails a sensitive popup with "missing required aria-selected": where the tree withholds an option's `selected`, the attribute counts as supplied, so a failure can't say which option is chosen by naming every other one.

- 905de3b: A sensitive field's popup no longer says which item is chosen by a state other than `selected`. A page can mark the chosen item with `aria-checked` (a menu's `menuitemradio`, an option or tree item, a radio in a dialog popup), `aria-pressed` (a date picker's day button) or `aria-current`, and since tree text prints a `{…}` states block by default, `menuitemradio "03/31" {checked}` said what the field's `[redacted]` value holds. Now, wherever a sensitive field's choice is made (inside it, or in what it controls, owns or points `aria-activedescendant` into, or what a combobox around it holds), no node prints `selected`, `pressed` or `current`, and no option, tree item, menu item or radio prints `checked`, in either producer:

  - **Chromium's tree** (`real-a11y tree`, `inspect`, `snapshot`, the MCP tree tools, the Playwright adapter's `tree: "native"`).
  - **The in-page tree** (`treeSnapshot`, the matchers, `real-a11y tabs`, `get_tab_order`, and the inspector, React and Storybook panels), including the `aria-checked` its nodes record, and the live panels when such a choice is made, cleared or added.

  A checkbox or switch in such a popup keeps its own `checked`: it is a control of its own. So does a toggle inside a field Chromium's tree reads as sensitive only because it holds one (a rich-text editor around a card input): there only an option's choice states, and any node's `selected`, are withheld, as before. A menu or radio group now counts as a popup a choice is made in, so a name that references the chosen item (`aria-labelledby`) reads `"[redacted]"`, and no node in such a popup keeps a description. Chromium's tree carries no `current`, and no `pressed` on an option, so the native producers read those marks from the document they already walk. Chromium's tree also withholds a name built around a popup whose choice is marked this way (a `<label>` around the field and its listbox), though Chromium reads only a `selected` choice into such a name; the in-page tree keeps it. An ordinary combobox's popup keeps all of these states. Strict mode (`redactInput`) withholds an option's choice states in every choice field.

  `toBeValidA11yTree` counts `aria-checked` as supplied where the tree withholds it, as it does `aria-selected`, so a valid sensitive menu passes and a failure can't say which item is chosen.

- d099139: The tab order no longer says which item a sensitive field's popup has chosen. Under a roving `tabindex` a popup's one tab stop is its chosen item, so although its `selected` was withheld, `real-a11y tabs` printed `option "03"` for a payment combobox's list box, and `button "31"` for a date grid's pressed day. Now a tab stop that is one of the items such a popup's choice is made among (a choice item, anything inside one of its list boxes, grids, trees, menus or radio groups, or anything there whose `pressed`, `selected` or `current` is withheld, as a toolbar's pressed button or a selected tab) reads `"[redacted]"`, with no description or value, in every surface that reads the tab order: `real-a11y tabs`, the MCP `get_tab_order` tool, `tabSequenceSnapshot` and the Playwright adapter's, `toHaveTabSequence`, `getTabSequence`, and the inspector, React and Storybook TAB views, whose search no longer finds it by its text. The popup's other controls (a dialog's `Cancel`) and the popup itself keep their names, and the tree still names every item, the chosen one beside the others. Strict mode (`redactInput`) does the same for an option in any list box.

  The DOM producer marks such a node with a new optional `a11y.choiceWithheld: true`, which is what `getTabSequence` reads, so the tab order withholds the same stops wherever a tree is read, a panel's included. It appears on those nodes in JSON output.

- 5957ead: Every reader of tree and tab text understands a line's `{…}` states block, such as `checkbox "Subscribe" {checked=false}`, which tree and tab text now print by default:

  - **`toMatchA11yContract`:** reads a block on a received tree line instead of failing with `cannot parse`; a contract line without a block matches it as before.
  - **`real-a11y diff` and MCP `diff_findings` / `diff_checkpoints`:** in the structural summary, a line whose only change is its block reads as one statement, `States changed: checkbox "Subscribe": checked=false → checked`, where it read as `Interactive element removed: checkbox (no accessible name)` plus the same element added. A baseline without blocks against one with them reads `(none) → checked`.
  - **`--ignore-view-line`** (and `ignoreViewLine`): a pattern also matches a tree or tab line without its block, so one written before lines carried states keeps working.
  - **Two changes to today's structural summary**, with or without blocks: added or removed interactive elements, landmarks and tab stops that share a role and name make one `(×N)` statement, where lines differing only in their `(level N)` made separate statements that read the same; and removing or adding a heading several times no longer also counts the extra copies under "Other content changed".

## 0.1.0-beta.23

### Minor Changes

- 0bdaf44: `redactInput` works with the DOM tree too. `attach(page, { redactInput: true })` used to throw unless you also passed `tree: "native"`. It now runs the same strict mode on the in-page tree: no node carries a field value, and a name that would carry text typed into a rich-text editor (a heading around a composer, a button labelled by one, a heading inside one) reads `"[redacted]"` whole, as the native tree reads it. It holds for every method of the handle, the tab sequence and the `assert*` messages included, which the native tree never offered. The jsdom serializers take the same option: `treeSnapshot(root, { redactInput: true })`, and `outlineSnapshot` and `tabSequenceSnapshot` likewise. Given an already-extracted tree, they throw unless it was read in strict mode. Without the option nothing changes.

### Patch Changes

- 3400a78: Record a field's invalid state as `a11y.states.invalid`, from `aria-invalid` and from the field's own validity. The DOM producer read neither, so a field marked `aria-invalid="true"`, or one failing its `pattern`, looked valid, and `a11yDiff` reported `(no changes)` when it became invalid. Chromium's own tree reports both, so the same page read differently in a jsdom test and in a Playwright run:

  ```ts
  const before = capture(main);
  document.getElementById("zip")!.setAttribute("aria-invalid", "true");
  a11yDiff(before, main).text;
  // before: (no changes)
  // after:  ~ textbox "Postal code": a11y.states.invalid (unset) → true
  ```

  **`aria-invalid`** reads as it does in Chromium 153's own tree, except for `grammar` and `spelling`. None of the values is trimmed, so `" false"` is not `"false"`:

  - `false` in any case is `false`.
  - An empty value or a lowercase `undefined` leaves the state unset.
  - `grammar` and `spelling` in any case are kept as `"grammar"` and `"spelling"`, on every role, as WAI-ARIA 1.2 defines them. Chromium reads both as `true` on a textbox and drops them on other roles.
  - Anything else is `true`, including `TRUE`, `yes`, `UNDEFINED` and `" false"`.

  **A field's own validity** decides the state when `aria-invalid` doesn't. An `<input>`, `<select>`, `<textarea>` or `<button>` is `invalid: true` when it fails HTML constraint validation: a `pattern` mismatch, a bad email or URL, a number out of range, or an error set with `setCustomValidity()`. Two cases follow HTML-AAM where Chromium doesn't:

  - **A required field that is only empty** becomes invalid only after the user has interacted with it or tried to submit its form, which is when `:user-invalid` matches. HTML-AAM says it must not start out invalid. jsdom never matches `:user-invalid`, so in jsdom an empty required field never becomes invalid. Chromium never marks an empty text field invalid, and marks an empty required `<select>`, checkbox or radio invalid from the start.
  - **A disabled or readonly field**, a plain button, or anything else HTML leaves out of validation is never invalid, even with a custom error. Chromium marks those invalid when they have one.

  `aria-invalid="false"` keeps a field that fails validation valid. A valid field gets no `invalid` state at all.

  What this changes for you:

  - **Tree diffs:** `a11yDiff`, `diffTrees` and `flow().expectChanges` now report a field turning invalid or valid as a change to `a11y.states.invalid`, whether `aria-invalid` changed or the value did. A committed diff snapshot that covers one now has an extra line, and needs re-recording.
  - **Panels:** the tree in `inspector`, `react` and `storybook-addon` shows an `invalid` badge beside an invalid field's name, or `invalid=spelling` for that token, and marks the field changed when its state flips. The live tree also catches a value or custom error that script changed, the next time anything else on the page changes.
  - **Snapshots:** an a11y snapshot prints roles and names, not states, so it does not change.
  - **Still different from Chromium's tree:** besides the cases above, Chromium reports `invalid: false` on every valid form control, and reads a form-associated custom element's validity, which page script can't.
  - **`cli` / `mcp`:** they re-release the bundled engine; their output is unchanged by this release. The tab order from `real-a11y tabs` and `get_tab_order` is the only output they build with the DOM producer, and it prints no states. Everything else they print reads Chromium's own tree, which already reported the state.

- fae6fd6: Make DOM extraction linear on pages that use `aria-owns` at scale. An orphaned `listitem`, `option` or `treeitem` looks for an `aria-owns` owner that supplies its required context (WAI-ARIA 1.2 §5.2.7), and each lookup rescanned every `[aria-owns]` element in the id scope, several times per element, so extraction time grew with the square of the page. Each extraction now builds one id → owner index per id scope and every lookup reads it. Roles, names and the tree are unchanged, so saved snapshots do not churn. The first owner in document order still decides, and an owner in one shadow root still gives no context to an element in another. Affects the DOM producer only: the inspector, React and Storybook panels, `testing`, and the `cli` `tabs` and `mcp` tab-order paths.
- 1404e08: The DOM producer no longer reports an authored `aria-selected` or `aria-checked` on a role that does not support it. `<button aria-selected="true">` and `<a href aria-checked="true">` used to come out `selected` or `checked`; Chromium exposes neither, so assistive technology never announced them and the native tree (CLI, MCP) already showed none. `selected` is now kept on `option`, `row`, `tab`, `treeitem`, `gridcell`, `columnheader` and `rowheader`, and `checked` on `checkbox`, `radio`, `switch`, `menuitemcheckbox`, `menuitemradio`, `option` and `treeitem`. Panel badges, `findByRole(..., { selected })` and `{ checked }`, and `serializeTreeDiff` state changes can differ on markup that used these attributes on other roles.

  `@real-a11y-dev/cli` and `@real-a11y-dev/mcp` bundle the same engine but read Chromium's own tree, so their output does not change.

- 06f845a: An element styled `visibility: collapse` is now hidden from the DOM-producer tree, as `visibility: hidden` already was. AccName 1.2 lists both as hidden, and Chromium drops them. Before, `<p style="visibility:collapse">x</p>` showed as `paragraph "x"` and a cell in a collapsed table row showed as a `cell`; they no longer appear, and their text no longer feeds a parent's name. Saved snapshots of pages that use `visibility: collapse` will churn.

  `cli` and `mcp` bundle the same engine and read Chromium's own tree, which already hid these elements, so their tree output is unchanged; only the `tabs` walk, which runs in the page, shares the new check.

- 238f323: Give a submit, reset or image input its default name in the DOM producer. HTML-AAM names `<input type="submit">` "Submit" and `<input type="reset">` "Reset" when they have no `value` attribute, ahead of `title`, and an `<input type="image">` with neither `alt` nor `title` "Submit". The DOM producer left all three nameless, so every DOM surface printed `button ""` and the `no-unlabeled-interactive` rule reported errors on forms that assistive technology announces correctly:

  ```html
  <input type="submit" />
  <!-- button "Submit" (was "") -->
  <input type="reset" />
  <!-- button "Reset" (was "") -->
  <input type="image" src="data:," />
  <!-- button "Submit" (was "") -->
  <input type="submit" title="Go" />
  <!-- button "Submit" (was "Go") -->
  ```

  `value=""` is still a stated empty name, and `<input type="button">` has no default. Chromium's own tree (which `cli` and `mcp` read) already gave these names. The strings are fixed English. What this changes for you:

  - **Names:** the DOM producer's name for such an input changes from empty (or from its `title`) to `Submit` or `Reset`. `getByRole("button", { name })` queries written against the old name need updating.
  - **Snapshots:** a11y snapshots produced by the DOM producer for forms with these inputs churn, so a saved one needs re-recording.
  - **Audit:** `toHaveNoUnlabeledInteractive` and `no-unlabeled-interactive` no longer fail on these inputs.
  - **`cli` and `mcp`:** only `tabs` and `get_tab_order` use the DOM producer, so only the names they list change.

- c4073fd: Add a `childIds: false` option to `a11yDiff`, to leave out a container's `childIds` line when its `+`/`-` lines already explain it. When a node is added or removed, the diff also prints a count line for its container, and in a committed diff snapshot that line is mostly noise:

  ```ts
  a11yDiff(before, after);
  // + alert "Phone is missing."
  // ~ main: childIds 1 child → 2 children

  a11yDiff(before, after, { childIds: false });
  // + alert "Phone is missing."
  ```

  The line is left out only when every child the container gained or lost has its own `+`/`-` line and the children it kept stay in order. It still prints for a child that moved in from another container, which has no `+`/`-` line, for a reorder, and for a change that also reorders the children the container kept.

  It is off by default, so nothing changes unless you pass it. The count line is also the only one that says which container a node joined: with two lists each gaining an item, only the count lines tell you which item went where.

  `cli` and `mcp` re-release the bundled engine; their output is unchanged by this release. Their `interact` and checkpoint diffs use the same renderer, but never pass the option.

- 2b32d6f: Extract a deeply nested page faster with the DOM producer. Each element's `descendantText` preview walked down to the bottom of its own subtree, so a chain of nested elements cost roughly the square of its depth (429 ms at 1,000 levels on one measured machine). A preview is now built from its children's, once per extraction, and the cost grows with the depth. Output is unchanged: the same roles, names, states and previews, so saved snapshots do not churn. `tabs` in the CLI and the injected page bundle that `mcp` uses carry the same change.
- c3f091d: The DOM producer leaves text under `visibility: hidden` and `visibility: collapse` out of accessible names and descriptions, as AccName 1.2 §2A and Chromium do. A heading `visible <span style="visibility:hidden">hidden</span> more` was `heading "visible hidden more"` and is now `heading "visible more"`; the same goes for labels, wrapping labels, `aria-labelledby` and `aria-describedby` targets. A descendant that sets `visibility: visible` again still counts, and a hidden node that is itself the `aria-labelledby` or `aria-describedby` target keeps its whole subtree. This changes names and descriptions in DOM-produced trees (`inspector`, `react`, `storybook-addon`, `testing` with its default `tree: "dom"`) and in `cli` `tabs` and `mcp` `get_tab_order`, so saved snapshots of such nodes will churn. The native producer is unchanged.
- d86fc3c: The in-page tree now reads a form control's value into the name around it, as Chromium does (AccName step 2C). `<label><input type="checkbox"> Flash the screen <input value="3"> times</label>` used to name the checkbox "Flash the screen times"; it is now "Flash the screen 3 times", like Chromium's own tree. A heading around a `<select>` reads its chosen option ("Sort by Date"), a button labelled by a text field reads what it holds, and a slider, spinbutton, progress bar or meter lends its value. A control never lends its own `aria-label` or an option nobody chose, and is never named after its own value. This reaches every surface built on the in-page walk: the inspector panel, `@real-a11y-dev/react`, the Storybook addon, `@real-a11y-dev/testing`'s DOM tree and snapshots, the CLI's `tabs` and the MCP server's `get_tab_order`. Snapshots of such markup change. A password, one-time code or payment field that holds anything makes the whole name built from it read `[redacted]` and drops a description built from it; strict mode (`redactInput`) does the same for any value a user entered, while a progress bar's or meter's value, the page's own state, stays. A live panel renames the checkbox or heading as you type.
- 491e802: The native tree no longer shows a payment card, password or other sensitive field's value in that field's own name. Chromium reads a field listed in its own `aria-labelledby` by value, so `<input id="card" aria-labelledby="card-label card" autocomplete="cc-number">` was printed as `textbox "Card 4111111111111111"` and a password field as `textbox "PIN ••••"`. Such a name now reads `[redacted]`, as any other name built from a sensitive field already did, and a description that reaches the field's own value (an `aria-describedby` pointing at the field, or at an element around it) is dropped. The same goes for an `aria-labelledby` pointing at an element around a date or month input, where Chromium reads the input's parts into the name. In strict mode (`redactInput`) this holds for every field and rich-text editor, which also covers a select-only combobox named by its own text (`combobox "Age Ten"`). Names Chromium builds without the value, such as a `<label>` around the field, are unchanged.
- 632cc57: Fix the DOM producer's heading level. `aria-level` on `h1`–`h6` now wins over the tag number (`<h2 aria-level="3">` is level 3, as WAI-ARIA 1.2 §8.4 allows), and `0` or a negative `aria-level` reads as level 1 (Core-AAM §3.6.3). A value that does not parse (`abc`, a blank string) or overflows 32 bits reads as level 1, and a level of 10 or more is ignored, all as in Chromium, so `(level NaN)` can no longer appear. Saved snapshots of pages that set `aria-level` on a heading may churn.
- 249824e: Read the whole subtree of a hidden `aria-labelledby` or `aria-describedby` target. When the directly referenced node is hidden, AccName 1.2 §2B has user agents include every node in its subtree, hidden descendants too. The DOM producer dropped them, so the name came out short, or fell back to `aria-label` when all of the target's text sat in hidden children:

  ```html
  <span id="l" style="display:none"
    >foo <span style="display:none">bar</span></span
  >
  <button aria-labelledby="l">x</button>
  <!-- button "foo bar" (was "foo") -->

  <button aria-labelledby="s" aria-label="foo">
    <span id="s" style="display:none"
      ><span style="display:none">label</span></span
    >x
  </button>
  <!-- button "label" (was "foo", from aria-label) -->
  ```

  A hidden child of a visible target is still dropped, and Chromium's own tree (`cli` and `mcp` read it) already gave these names. What this changes for you:

  - **Names and descriptions:** the DOM producer's name or description for a widget labelled or described by a hidden element changes from the truncated text to the full text. `getByRole("button", { name })` queries and assertions written against the old name need updating.
  - **Snapshots:** a11y snapshots produced by the DOM producer for such widgets churn, so a saved one needs re-recording.
  - **`cli` and `mcp`:** only `tabs` and `get_tab_order` use the DOM producer, so only the names they list change.

- df6636d: Keep the image Chromium draws inside an `<input type="image">` out of the native tree. The control is a `button` whose descendants are presentational, and its user-agent image showed as an unnamed `img` under a correctly named button, so `image-alt` warned about an element at `#alttext-image` that the page's author cannot edit. `real-a11y audit`, `tree` and `snapshot`, the MCP tools and `collectFindings` over a native tree no longer show it; an authored `<img>` or `role="img"` is still reported. The native vocabulary version moves to 11, so saved native snapshots of a page with an image input will churn: the `img` line under the button goes.
- 427cf83: **Accessible names keep a non-breaking space (U+00A0).** Both tree producers folded it to an ASCII space, and dropped it at the start or end of a name, because they normalised with JavaScript's `\s` and `trim()`. AccName defines no collapse for text and trims only ASCII whitespace, and Chromium keeps U+00A0 (the WPT `comp_text_node` cases). So `<button>button&nbsp;label</button>` is now `button "button label"` with the U+00A0 intact, from the DOM producer (`inspector`, `react`, `storybook-addon`, `testing`, `cli tabs`, `mcp get_tab_order`) and the native producer (`cli tree`, `mcp`) alike. The DOM producer's descriptions keep it too. Tabs, line breaks and runs of ASCII spaces still fold to one space, and a blank `aria-label` is still skipped.

  Name matching is unchanged: matchers and `findByRole` still fold U+00A0 to a space, so a name typed with a plain space still matches. A saved snapshot or baseline whose name carries a non-breaking space will change once, so regenerate it.

- 1bc65bc: The in-page tree now reads a form control that `aria-labelledby` or `aria-describedby` points at by its own name, as Chromium does. `<button aria-labelledby="c">Toggle</button>` over `<label for="c">Checkbox Label Text</label><input type="checkbox" id="c">` used to be named "Toggle", the button's own text; it is now "Checkbox Label Text", like Chromium's own tree. A referenced field gives its value, else its `aria-label`, its labels, its `title` and its placeholder, and a submit button input its value; any referenced element gives its `title` when nothing else names it. The same rule reaches a field inside a name: an empty field now lends its own name, so `<h2>Save <input placeholder="Draft"> now</h2>` is "Save Draft now", not "Save now". An empty single `<select>`, or an empty `textbox`, `searchbox` or `combobox` that isn't an `<input>` or `<textarea>`, still lends nothing, as in Chromium. This reaches every surface built on the in-page walk: the inspector panel, `@real-a11y-dev/react`, the Storybook addon, `@real-a11y-dev/testing`'s DOM tree and snapshots, the CLI's `tabs` and the MCP server's `get_tab_order`. Snapshots of such markup change. A value still never reaches a name unchecked: a sensitive field that holds anything makes the whole name `[redacted]`, and so does any entered value in strict mode (`redactInput`), including one in the label of a control a reference names. A live panel renames such a button when the control's label, `title` or placeholder changes.
- f9392b3: The `landmark-structure` rule now reports a page with no `main` landmark as a `warning`, not an `error`. No spec requires a `main` landmark (WAI-ARIA 1.2 only says to mark no more than one, and axe treats it as best practice), so `real-a11y audit` no longer exits 1 by default for that alone; use `--fail-on warning` to keep the old gate. The message now reads `Missing <main>: a page should have one main landmark.` and the SARIF rule default is `warning`. `assertLandmarkStructure` still throws on a missing `main`. A saved snapshot taken before this change will show `severity error → warning` and the reworded message for this finding in `real-a11y diff`; the finding keeps its identity, so existing baselines still match.
- 3fe4d64: Name `option`, `optgroup`, `output`, `meter`, `progress` and `aria-placeholder` inputs as HTML-AAM does, in trees the DOM producer builds.

  `<option label="Lab">Text</option>` is now `option "Lab"` and `<optgroup label="EU">` is `group "EU"`. A `<label>` (by `for` or by wrapping) now names an `<output>`, `<meter>` or `<progress>`; an unlabelled one is unchanged. `<input aria-placeholder="Ph">` is `textbox "Ph"`, after `title` and `placeholder`, so it is no longer reported as unlabeled, and `real-a11y tabs` / `get_tab_order` list it by that name. Native (CDP) trees already carried these names and are unchanged. Saved DOM-producer snapshots that contain these elements will churn.

- ffdb2b1: The native tree no longer reports a list item's nesting depth as a level. Chromium computes `level` for every `<li>`, so `tree`, `audit`, `inspect`, `snapshot`, the MCP tools and the testing package's native mode printed `listitem "Item 1" (level 1)` (and `(level 2)` on a nested item) although no author set `aria-level` and the DOM producer prints none. A `listitem` now carries no `level` property and prints with no `(level N)`, so it matches the DOM producer; `heading`, `treeitem` and `treegrid` `row` levels are unchanged. Saved native snapshots and baselines containing list items will churn: re-record them. An authored `aria-level` on a list item is also dropped, as it already was in the DOM producer.
- 70dc9b9: The native tree no longer shows a field's value that Chromium reads into a name through another control's `<label>`. When a control has no value of its own to lend, Chromium reads its labels into any name that takes it in, field values and all. So `<label for="c">Code <input autocomplete="one-time-code" value="482913"></label><input type="checkbox" id="c">` made `<button aria-labelledby="c">` print as `button "Code 482913"`, even without strict mode, and an `aria-describedby` pointing at the checkbox carried the code into a description. Such a name now reads `[redacted]` and such a description is dropped, through a `<label for>` or a label around the control, for a hidden control, for a control labelled inside another control's label, and for a cell, link or heading named from content that holds the control. In strict mode (`redactInput`) this holds for any entered value or editor text in such a label. Names from markup alone are unchanged: a label's own text, an `aria-label` on the control (which Chromium reads first), and a label that holds no value. One case is withheld though Chromium skips the label: a reference to a `<select>` or a meter whose label holds a sensitive value, where Chromium reads the control's own value instead.
- cc004ee: The native tree no longer prints Chromium's internal popup node for a drop-down `<select>`. Chromium puts a `MenuListPopup` between the `combobox` and its options, a role that is not in ARIA, so `tree`, `audit`, `inspect`, `snapshot`, the MCP tools and the testing package's native mode printed `combobox "Sel" = "B"` > `MenuListPopup` > `option "A"`, `option "B"`, and `validate` rejected the role. The popup is now flattened: the options (and an `<optgroup>`'s `group`) sit directly under the combobox, which is the shape the DOM producer already prints for the same `<select>`. Saved native snapshots and baselines that contain a drop-down select will churn: re-record them. `NATIVE_AX_VOCABULARY_VERSION` goes to 12.
- 5ce2ed8: The outline a selected or hovered row draws on the page shows over an open popover or a modal `<dialog>`. It had the highest z-index there is, which nothing paints over except what is in the browser's top layer, so an element inside a menu shown as a popover was outlined under the menu, out of sight. The outline is now in the top layer itself, where the browser has one, and goes back on top of whatever the page shows there on each draw; it closes none of the page's popovers, brings no backdrop with it, and a page's `[popover]` rules no longer reach it. Its 2px border now sits inside the element's own rect on every page, where a page without a `box-sizing: border-box` rule drew it 4px wider and taller. The DOM observer behind the live trees, and behind `testing`'s `waitForMutations`, doesn't count the outline's own showing as a change to the page; for `testing`, which draws no outline, nothing else changes.
- 6b0a711: Report which option of a native `<select>` is selected. The DOM producer gave `<option>` no `selected` state, so panels drew no selected badge, `findByRole(tree, "option", { selected: true })` matched no native option and diffs couldn't show a selection moving. Each option of a drop-down or `<select multiple>` now carries `selected: true` or `selected: false` from its selectedness, as HTML-AAM maps it and as Chromium's own tree reports it; an authored `aria-selected` still wins, as in Chromium. A select whose value is withheld (for example `autocomplete="cc-exp-month"`) shows no `selected` on its options. Live trees refresh the state when a script sets `option.selected`. Saved DOM-producer snapshots that include a `<select>` will churn: each option gains a `selected` state.
- b6b0560: Snapshot an `a11yDiff` or `boxedTreeSnapshot` as its text even when the snapshot serializer isn't registered. Both return a box that prints as plain text only through the serializer `registerA11yMatchers` installs. Without that setup, `toMatchSnapshot()` stored the box object itself, brand key and all, and nothing failed:

  ```
  // before
  {
    "@real-a11y-dev/a11y-snapshot": true,
    "text": "~ textbox "Phone": a11y.states.invalid (unset) → true",
  }
  // after
  "~ textbox "Phone": a11y.states.invalid (unset) → true"
  ```

  The box now has a `toJSON()` that returns its text. Vitest and Jest call it on any value no snapshot serializer claims, so the snapshot holds the text as a quoted string, the way a `treeSnapshot` string does. With the serializer registered, nothing changes: it still prints the text plain. Two boxes with the same text are still `toEqual`.

  What this changes for you:

  - **Snapshots taken without the serializer:** a committed snapshot in the object form above no longer matches, and needs re-recording once. Registering the serializer gives the plain, unquoted form instead.
  - **Setup docs:** the README now shows the setup next to `a11yDiff`, and says that `@real-a11y-dev/testing/matchers/vitest` only adds types: importing it registers nothing.

- 3328d6c: Report an SVG `<a>` that carries only `xlink:href` as a `link`. SVG-AAM maps an `a` with a valid `href` or `xlink:href` to `link`, and Chromium does. The DOM producer checked only `href`, so such an element was `generic`, though its own focus logic already counted it as a tab stop:

  ```html
  <svg>
    <a xlink:href="/"><text>y</text></a>
  </svg>
  <!-- before: generic "y"   after: link "y" -->
  ```

  An `<a>` with neither attribute is still `generic`, and an HTML `<a href>` is unchanged. What this changes for you:

  - **Queries:** `findByRole("link")` now matches such an element in a DOM-produced tree, and the element offers `click` and `navigate`.
  - **Tab order:** `cli tabs` and the MCP tab-order tool, which use the DOM producer, list the stop as `link "y"` instead of `generic "y"`.
  - **Snapshots:** an a11y snapshot produced by the DOM producer for a page with such a link changes from `generic` to `link`, so a saved one needs re-recording. `cli` and `mcp` read Chromium's tree for everything else and already showed `link`.

- 3a4c7c8: Out-of-range and `display: contents` tab stops no longer appear in the DOM producer's tab sequence.

  A `tabindex` outside the signed 32-bit range (for example `tabindex="2147483648"`) is now ignored as if absent, and an element with `display: contents` is no longer reported focusable, matching the Tab order Chromium produces. This changes the output of `real-a11y tabs`, the MCP `get_tab_order` tool, `toHaveTabSequence` / `tabSequenceSnapshot`, and the TAB view. Saved tab-sequence snapshots of markup using either pattern will churn.

- 7a137ee: Keep a table's `caption` node in the DOM producer's tree when its text is also the table's name. HTML-AAM maps `<caption>` to a `caption` node of its own, and Chromium (so the native producer) keeps it; the DOM producer used to drop it, so `<table><caption>Sales</caption>…` printed `table "Sales"` with no `caption` child. It now prints `table "Sales"` followed by `caption "Sales"`, and a non-interactive child of the caption, such as a heading, stays in the tree. A caption under a `role="none"` or `role="presentation"` table is still not exposed, per WAI-ARIA 1.2. The table's own name is unchanged. Saved DOM-producer snapshots of captioned tables will churn by one `caption` line. `cli` and `mcp` read Chromium's tree, so their output does not change; they release only because they bundle the same engine.
- 43b29e6: Stop reporting an authored `role="region"` or `role="form"` with no accessible name as a landmark. The DOM producer kept the role on any element, so `region ""` and `form ""` appeared in trees where assistive technology exposes nothing; Core-AAM says an unnamed region or form is not exposed as a landmark and the element keeps its host-language role. The producer now skips the unnamed token and tries the next one, as Chromium's own tree does:

  ```html
  <div role="region">x</div>
  <!-- generic -->
  <div role="region group">x</div>
  <!-- group -->
  <div role="form navigation">x</div>
  <!-- navigation -->
  <nav role="form">x</nav>
  <!-- navigation -->
  <div role="form" aria-label="Search">x</div>
  <!-- form "Search" -->
  ```

  A name from `aria-label`, a resolving `aria-labelledby` or `title` keeps the landmark. What this changes for you:

  - **Queries:** `findByRole("region")` and `findByRole("form")` no longer match an unnamed element.
  - **Panels:** the Landmarks filter in `inspector`, `react` and `storybook-addon` no longer lists it.
  - **Snapshots:** an a11y snapshot or diff produced by the DOM producer changes for such an element (a `region` or `form` line becomes `generic`, `group` or `navigation`), so a saved one needs re-recording. `cli` and `mcp` ship the engine too, but they read Chromium's tree and already behaved this way: only their `tabs` output uses the DOM producer, and it does not list landmarks.
  - **Required context:** an unnamed `role="region group"` parent now counts as the `group` it is, so a `role="listitem"` child inside it keeps its role.

- dc10991: `toBeValidA11yTree` now follows the WAI-ARIA 1.2 role tables where aria-query 5.3.2 differs. A focusable `separator` without `aria-valuenow` is an error (`missing required aria-valuenow`), and the discard error for an orphaned `option` ends in `(group / listbox)`. Context warnings now follow 1.2 too: `option` belongs in a `listbox` or a `group`, `rowheader` only in a `row`, and `caption` may sit in a `treegrid`. A native `<select>`'s options are unaffected, and a `treeitem` still requires `aria-selected`.
- a100f4e: `toBeValidA11yTree()` no longer reports DPUB-ARIA (`doc-*`) and Graphics-ARIA (`graphics-*`) roles as `not a valid ARIA role`. Markup such as `<nav role="doc-toc">` now passes, and the other per-node rules (for example the required accessible name on `graphics-document` and `doc-pagebreak`) now apply to these roles. Deprecated `doc-biblioentry` and `doc-endnote` are valid roles, with no deprecation warning. Abstract roles, `video` and other invented tokens are still errors.
  Because these roles are now known, the context and owned-element rules apply to them as warnings (for example `doc-biblioentry` outside `doc-bibliography`); `toBeValidA11yTree()` only fails on errors.

## 0.1.0-beta.22

### Minor Changes

- 8032e8c: **Breaking: the `@real-a11y-dev/testing/matchers/vitest` types entry now needs Vitest 5 or newer.**

  Vitest 5 changed its `Assertion` interface from `Assertion<T = any>` to `Assertion<R extends void | Promise<void> = void, T = unknown>`. The entry augments that interface, and an interface merge must repeat the original's type parameters, so the entry now declares the Vitest 5 shape. On Vitest 3 or 4, importing it reports `TS2428: All declarations of 'Assertion' must have identical type parameters`.

  Nothing changes at runtime: `registerA11yMatchers` and every matcher behave as before on any Vitest version. If you are on Vitest 3 or 4 and can't upgrade yet, stay on the previous `@real-a11y-dev/testing` release, or skip the types import and cast `expect`. Vitest 5 itself requires Node.js 22.12 or newer.

### Patch Changes

- d01a942: Stop reporting an unnamed `<aside>` inside sectioning content as a `complementary` landmark. The DOM producer mapped every `<aside>` to `complementary`; HTML-AAM maps one inside `article`, `aside`, `nav` or `section` to `complementary` only when it has an accessible name, and to `generic` otherwise, as Chromium's own tree does:

  ```html
  <article><aside>x</aside></article>
  <!-- generic -->
  <section><aside aria-label="Related">x</aside></section>
  <!-- complementary "Related" -->
  <main><aside>x</aside></main>
  <!-- complementary -->
  ```

  An `<aside>` directly under `<body>` or `<main>` is unchanged, and so is an explicit `role="complementary"`. What this changes for you:

  - **Known difference from Chromium:** `<aside title="">` in sectioning content is `generic` here, as the spec says, but Chromium 153 still reports `complementary`. An `aria-labelledby` that points at an element with no text still counts as a name here.
  - **Queries:** `findByRole("complementary")` no longer matches an unnamed nested `<aside>`.
  - **Panels:** the Landmarks filter in `inspector`, `react` and `storybook-addon` no longer lists it.
  - **Snapshots:** an a11y snapshot or diff produced by the DOM producer drops the `complementary` line for such an `<aside>`, so a saved one needs re-recording. `cli` and `mcp` ship the engine too, but they read Chromium's tree and already behaved this way: only their `tabs` output uses the DOM producer, and it does not list landmarks.

- 8367543: Stop naming an `article`, `group`, `feed`, `note`, `tabpanel`, `doc-toc`, `graphics-document` or `graphics-symbol` after the text inside it. WAI-ARIA 1.2, DPUB-ARIA 1.1 and Graphics-ARIA 1.0 let only the author name these roles (`aria-label`, `aria-labelledby`), and Chromium leaves them unnamed. The native producer gave a text-only one its text as a name, and the DOM producer did the same for `doc-toc` and `graphics-document`:

  ```html
  <article>a</article>
  <!-- was: article "a"   now: article -->
  <nav role="doc-toc">x</nav>
  <!-- was: doc-toc "x"   now: doc-toc -->
  ```

  What this changes for you:

  - **Native producer** (`cli`, `mcp`, `testing`'s `producer: "native"`, and the extension's side panel): the text hung directly on such an element is no longer printed. `<address>` is a `group` in Chromium, so it is covered too. `NATIVE_AX_VOCABULARY_VERSION` goes to 10.
  - **DOM producer** (`inspector`, `react`, `storybook-addon`, `testing`): `doc-toc`, `graphics-document` and `graphics-symbol` are unnamed. `article`, `group`, `note` and `tabpanel` already were.
  - **Snapshots and queries:** a saved native snapshot that holds `article "…"` or `group "…"` needs re-recording, and a query by role and name for one no longer matches. A name given by the author is unchanged.
  - **Unchanged:** `alert`, `status`, `listitem`, `code`, and roles named from content such as `comment` and `doc-noteref`.

- 2a96d11: Fix the native tree read failing on pages nested about 150 or more levels deep. `tree`, `audit`, `list` and every MCP tree read rejected with `CBOR: stack limit exceeded` (and `audit` reported the page as failed to load), because the DOM was read as one nested `DOM.getDocument` response that Chromium cannot serialize past that depth. The DOM is now read flat, with the nested read kept as a fallback. No role, name or state changes, so saved snapshots do not churn; only pages that previously failed now succeed.
- 6b915cc: Keep the element an `aria-describedby` points at in the DOM-produced tree. The DOM producer used to drop a visible, text-only description target (a hint paragraph, a heading, a list, a tooltip) on the grounds that its text already shows as the referrer's description. WAI-ARIA 1.2 §7.2 requires an accessible object for a non-hidden element whose id another element references, and Chromium and the native producer keep it, so the DOM tree now has a `paragraph`, `heading` or `list` where it had none. The referrer's description is unchanged, and a hidden target is still left out of the tree while it keeps feeding the description.

  The panel, `getOutline` (so the `heading-order` audit now sees a referenced heading), matchers and `toMatchA11ySnapshot` baselines gain these nodes, so saved DOM-produced snapshots of pages with description targets will churn: regenerate them. Native-produced trees (`cli`, `mcp`) are unchanged.

- 9ab986d: The DOM producer names an `input`, `select` or `textarea` from every label associated with it, joined with spaces in document order, as HTML-AAM and Chromium do. It read one label only, so a control with two labels was `textbox "First"` where Chromium gives `textbox "First Second"`. This changes names in DOM-produced trees (`inspector`, `react`, `storybook-addon`, `testing` with its default `tree: "dom"`) and in `cli` `tabs` and `mcp` `get_tab_order`, so saved snapshots of such controls will churn. The native producer is unchanged.
- 1056767: Extract long forms in linear time. The DOM producer rescanned the whole page for every `aria-describedby` hint it folded and again for every field's `<label for>`, so a form with a hint under each field took about 30× longer when it grew 5×. It now indexes the `aria-describedby`, `aria-labelledby` and `label[for]` references of each tree once per extraction. Names, descriptions and which hints fold are unchanged, so saved snapshots do not churn.
- 4c89079: Keep a `<form>` and its controls when one of the controls is named `tagName` or `getAttribute`. A form lets a control shadow the form's own members, so in

  ```html
  <form><input name="tagName" aria-label="Field" /><button>Go</button></form>
  <button>Sibling</button>
  ```

  `form.tagName` is the input, and reading it as a string threw. The DOM walk's per-element boundary then skipped the form together with the field and the button, so the page looked like it held only `Sibling`. The walk now reads the tag and the attributes of the element it builds through the prototype, which a named control cannot shadow, so the form is folded as a generic node and its textbox and `button "Go"` are kept, as they are for any other control name.

  What this changes for you:

  - **Snapshots and tree diffs:** a tree from such a page gains the form's controls. A committed baseline from one changes, so re-record it.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` walk the page themselves, so on such a page they now list the form's fields and buttons as tab stops. Native trees are unaffected.
  - **Audits:** controls inside such a form are now audited, so an unlabeled field there is reported.
  - **jsdom:** jsdom doesn't shadow a form's members, so a suite running on jsdom is unaffected. These pages broke in a real browser.

- b346565: Read a long list through the native producer in linear time. Locators were computed for every element by rescanning its parent's children, so a container with k children cost O(k²): a 10,000-item list spent about 5.9 s on locators on top of Chromium's own read. The native read now records each element's position among its same-tag siblings once, in the walk it already makes, and builds every locator from that record.

  Output is unchanged: every locator, and so every fingerprint, baseline, SARIF, JUnit and markdown report, is byte-identical.

  The inspector, react and storybook-addon carry the same shared locator code and pass it no index, so their output and cost are unchanged.

- 837483e: The DOM producer no longer exposes `rowgroup`, `row`, `columnheader`, `rowheader` or `cell` for the parts (`thead`, `tbody`, `tfoot`, `tr`, `th`, `td`) of a `<table role="presentation">` or `role="none"`. WAI-ARIA 1.2 removes those implicit roles with the table's; the parts are flattened and their text stays in the tree, as Chromium's tree already shows. `aria-label` or `tabindex` on the table, an authored role on a part, and focus or a global ARIA attribute on a part still keep the implicit role, and a nested data table stays intact. Saved DOM-produced snapshots of layout tables will churn: the table-part lines disappear. The CLI and MCP read Chromium's tree and their output is unchanged; they release because they bundle the same core.
- 891816b: The DOM producer now reports `readonly` for an `<input>` or `<textarea>` that carries the HTML `readonly` attribute, as HTML-AAM maps it to `aria-readonly="true"` (and the attribute wins over an `aria-readonly` on the same element). Before, only an authored `aria-readonly` was read, so a read-only field showed as an editable textbox with no `readonly` badge. Toggling the attribute on a live tree now updates the state. Saved snapshots and baselines that contain a read-only field will churn: those nodes gain `readonly`.

  `cli` and `mcp` bundle the same engine but read the native tree, which already reported `readonly`, so their output does not change.

- b2c0c7c: Report a `<td>` in a `role="grid"` or `role="treegrid"` table as `gridcell`, not `cell`. HTML-AAM maps such a cell to `gridcell`, and so does Chromium; only a `<td>` of a plain table is a `cell`. The DOM producer used to say `cell` for every `<td>`, so a `gridcell` query or assertion missed these cells and saved snapshots recorded the wrong role. Saved DOM-producer snapshots of grids will churn. The cell still reports no expanded state unless the author wrote `role="gridcell"`. The native producer (CLI `tree`, `audit`, MCP) already reported `gridcell`; the CLI change is the `tabs` command's in-page walk.
- 8ffcbec: The DOM producer now names a link, button, heading, cell, summary or option from its content, and uses `title` only when nothing else names it. AccName 1.2 §4.3.2 step 2I puts the Tooltip step last ("only if nothing else, including subtree content, has provided results"), so `<a href="/" title="Tooltip">Home</a>` is `link "Home"` — as Chromium and screen readers report it — instead of `link "Tooltip"`. A `title` on an element with no content still names it, and still wins over `placeholder`. Names of titled elements change in the DOM-based surfaces (the inspector, `react`, the storybook addon, the `testing` matchers, `cli tabs`, `mcp` `get_tab_order`), so saved a11y snapshots of such elements will churn.
- c6355e5: The DOM-produced tree now exposes an element's `title` as its accessible description when the `title` was not its name (HTML-AAM §4.2). `<button aria-label="AL" title="Ti">` is `button "AL"` with description `"Ti"`, as in Chromium and the native producer; before, its description was empty. `aria-describedby` and `aria-description` still win over `title`, and a `title` that is the name stays out of the description. Saved DOM-produced snapshots, searches and diffs that read `a11y.description` will see the new text. `cli` and `mcp` bundle the same code but read Chromium's own tree, so their output is unchanged.
- 088193b: `validateTree` (bundled into `testing`) no longer warns that an empty `listbox`, `list`, `tablist` or other required-owning container "should contain" its owned roles when it or an ancestor is marked `aria-busy="true"`, which WAI-ARIA 1.2 §5.2.6 prescribes for a widget that is still loading. `toBeValidA11yTree` output is unchanged, because the matcher never fails on warnings.
- eb38ffa: Keep a child that sets `visibility:visible` inside a `visibility:hidden` element. The DOM-produced tree used to drop the whole subtree of a `visibility:hidden` element, so a rendered paragraph or control inside it never appeared, which Chromium and the native tree do show. The hidden element itself still leaves the tree, a child that inherits `visibility:hidden` still stays out, and `aria-hidden`, `display:none`, `hidden` and `inert` still hide their whole subtree. An `aria-describedby` target whose only control sits in such a child now keeps that control. Saved DOM-produced snapshots of pages that re-show content this way will churn.

  The CLI's `tabs` command reads the in-page walk, so its tab sequence includes such a control now. `cli` and `mcp` otherwise read Chromium's own tree, whose output is unchanged.

## 0.1.0-beta.21

### Patch Changes

- 0301ba1: Treat a mutation anywhere inside one of the panel's own overlay elements as internal, not just one on the overlay's root element.

  The live observer ignores the elements it injects itself — the focus highlight and the screen curtain — so that drawing them cannot trigger the re-extract → re-render → re-redraw loop the filter exists to break. It recognised them by id, and only a text change consulted the ancestor chain. An attribute change was matched against the changed element alone, and a child being added or removed was matched against the moved nodes alone, so neither saw that the element it happened on sits _inside_ an overlay:

  ```js
  // Both of these read as a page mutation and schedule a re-extraction.
  curtainLabel.className = "visible"; // attributes, inside #__sn-curtain
  highlightFrame.appendChild(corner); // childList, inside #__sn-highlight
  ```

  All three mutation kinds now climb from the changed node, so an overlay's whole subtree is internal.

  Nothing changes for a panel that uses the built-in overlays as they are. The curtain does have inner elements, but they are built before it is attached — so the observer never sees those records — and nothing mutates them afterwards. What this does fix is `DomObserver`'s fourth argument, the caller's own set of sentinel ids: an element registered there was only shielded at its root, and any attribute or child change below it still re-armed the observer against the overlay the caller registered to be ignored.

  `cli` and `mcp` are left out: they read Chromium's own accessibility tree over CDP and never construct a `DomObserver`.

- 8e6e736: Name a paragraph, list item, code block or status message with the words inside its plain inline wrappers, the way Chromium does. Chromium gives a role-less inline element — a `<span>`, a `<b>`, a custom or unknown element — no node of its own, so its text is the line's. The DOM producer read only the element's own text nodes, and since a tree prints no `generic`, the wrapped words vanished from every printed tree:

  | Markup                                                                  | Before                         | Now                                   |
  | ----------------------------------------------------------------------- | ------------------------------ | ------------------------------------- |
  | `<p>Drop in <b>the panel</b> now.</p>`                                  | `paragraph "Drop in now."`     | `paragraph "Drop in the panel now."`  |
  | `<p>Drop in <semanticnavigator>and it appears.</semanticnavigator></p>` | `paragraph "Drop in"`          | `paragraph "Drop in and it appears."` |
  | `<p><span>Only text</span></p>`                                         | `paragraph`                    | `paragraph "Only text"`               |
  | `<p>A<span>B</span>C</p>`                                               | `paragraph "AC"`               | `paragraph "ABC"`                     |
  | `<li>Item <span>text</span></li>`                                       | `listitem "Item"`              | `listitem "Item text"`                |
  | `<pre><code><span>import</span><span> x</span></code></pre>`            | `code`                         | `code "import x"`                     |
  | `<p>Line one<br>Line two</p>`                                           | `paragraph "Line oneLine two"` | `paragraph "Line one Line two"`       |

  The second row is what VitePress's `v-html` makes of a literal `<SemanticNavigator />` in a `details:` string.

  - **What counts as a wrapper** is what Chromium leaves out of its tree: an element with no role (or `role="none"`, or an empty or unknown one), drawn inline (`inline`, `inline-block`, `inline-flex`, `display: contents`), with nothing that could name, focus or point at it. A class, a style, a `data-*` or a `dir` keeps it a wrapper, and so does an `<a>` with no `href`.
  - **Text that stays out**, because its element has a node of its own that shows it: a link, a `<code>`, `<strong>` or `<em>`, a `<label>` or `<abbr>`, a `<canvas>` or `<object>` (whose children are fallback), and a wrapper with an `id`, a `lang`, a `title`, an `aria-` attribute, a `tabindex`, an `onclick`, an explicit `role="generic"` or a box of its own (`block`, `flex`, `inline-table`, a float). A hidden wrapper adds nothing.
  - **A `<div>` is unchanged.** A `generic`'s name decides whether the tree keeps it, so reading through its wrappers would add a node for every `<div><span>…</span></div>`. The wrapper still keeps its own node and name, as it does under a heading.
  - **Inside an editor** nothing changes: what a user typed never names an element.
  - The live tree re-names the paragraph when text inside its wrapper changes, or when the wrapper gains or loses what gives it a node of its own.

  What this changes for you:

  - **Snapshots and diffs:** the names of paragraphs, list items, code blocks, block quotes, definitions and live regions that hold inline wrappers change, and a syntax-highlighted code block is now named with its code. Re-record those snapshots. A DOM-produced tree now agrees with a native one on all of these.
  - **Queries:** `findByRole("paragraph", { name: "Drop in the panel now." })` now finds the first row's paragraph.
  - **Panels:** `inspector`, `react` and `storybook-addon` show the new names.
  - **`cli` / `mcp`:** only `real-a11y tabs` and `get_tab_order` read the in-page tree, and a tab stop changes name only if it is itself a focusable paragraph, list item or code block. Everything else they print comes from Chromium's own tree, which already read these.

## 0.1.0-beta.20

### Patch Changes

- 2682040: Name links, buttons and headings from what their children say about themselves, the way Chromium does. When an element was named from its content, the DOM producer read only its children's text, so an image's `alt`, a child's `aria-label` and an SVG's `<title>` never reached the name:

  | Markup                                                                | Before                  | Now                    |
  | --------------------------------------------------------------------- | ----------------------- | ---------------------- |
  | `<a href="/"><img alt="Home"></a>`                                    | `link`                  | `link "Home"`          |
  | `<button><span aria-label="Close">×</span></button>`                  | `button "×"`            | `button "Close"`       |
  | `<a href="/kb"><img alt="Help"> center</a>`                           | `link "center"`         | `link "Help center"`   |
  | `<button><span role="img">★</span> Favourite</button>`                | `button "★ Favourite"`  | `button "Favourite"`   |
  | `<textarea placeholder="Your reply"></textarea>`                      | `textbox`               | `textbox "Your reply"` |
  | `<button aria-label=" ">Save</button>`                                | `button`                | `button "Save"`        |
  | `<h2><input type="checkbox" id="c"><label for="c">Agree</label></h2>` | `heading "Agree Agree"` | `heading "Agree"`      |

  Each child now lends its own text alternative before its content, as accname §2F.iii and Chromium's own tree do:

  - **An image** lends its `alt`, an `<svg>` its first `<title>`, and either one its `title` when it has nothing else, never its content. `<svg><text>Go</text></svg>` inside a button lends nothing, as in Chromium. An empty `alt`, `aria-hidden` and `role="presentation"` still lend nothing.
  - **Any child** lends its `aria-label`, and its `aria-labelledby` unless it sits inside another reference.
  - **`aria-labelledby` and `aria-describedby`** borrow the referenced element's own `aria-label` or `alt` before its content, and images inside it lend their `alt`.
  - **A `<label>`** that holds an image names its field from the image's `alt`.
  - Text an attribute lends is spaced off even inline: `<a><img alt="Help">center</a>` is "Help center", and a link named by `aria-label` inside a heading is spaced the same way.
  - An `<svg>` with a `<title>` is named by it, an `<input type="image">` by its `alt` (after a label), and a `<textarea>` falls back to its `placeholder` as an `<input>` does.
  - A `<select>`'s options are still named by their text alone.
  - A blank `aria-label`, only spaces, is skipped as if absent, on the element and on a child, so the name falls through to the next source.
  - Each element counts once in a name, as in Chromium. A heading that holds a checkbox and its label reads the label once, and an icon labelled by the text beside it lends that text in its place: `<a href="/"><svg aria-labelledby="t"></svg><span id="t">Docs</span></a>` is "Docs". Each IDREF of an `aria-labelledby` still reads its whole target, so two overlapping targets repeat what they share, as they do in Chromium.

  What this changes for you:

  - **Assertions and audits:** `assertNoUnlabeledInteractive` and the unlabeled-control findings stop flagging logo links and icon buttons whose image has an `alt`, `image-alt` stops reporting an `<svg>` its `<title>` names, and `label-title-only` stops warning about a field that a `<label>` or an `aria-labelledby` names through an image. A button whose only content is an unlabelled `role="img"` glyph, or SVG `<text>`, is now unnamed and flagged, as it is in Chromium.
  - **Queries:** `findByRole("link", { name: "Home" })` now finds `<a href="/"><img alt="Home"></a>`.
  - **Snapshots and diffs:** the names of links, buttons, headings, cells and labelled fields that hold images, labelled children or SVG titles change. Re-record those snapshots.
  - **Panels:** `inspector`, `react` and `storybook-addon` show the new names.
  - **`cli` / `mcp`:** only `real-a11y tabs` and `get_tab_order` change, because only they read the in-page tree. Everything else they print comes from Chromium's own tree, which already named these.

## 0.1.0-beta.19

### Patch Changes

- d40365c: Follow a `<dialog>` that opens or closes outside the root a live tree observes. A panel scoped to part of the page — `inspector`'s `root`, React's `<SemanticNavigator root>` and `useSemanticTree`, the Storybook addon's story root — re-roots its tree onto a dialog opened with `showModal()`, wherever on the page that dialog sits. But a dialog mounted once beside the root, which is the usual shape:

  ```html
  <main id="app">…</main>
  <dialog id="confirm">…</dialog>
  ```

  opens and closes without mounting anything. `showModal()` and `close()` change only its `open` attribute, outside the root, and nothing the live tree watches reported that. So the tree stayed on the page while the modal was open, and on the dialog after it closed, until some unrelated change inside the root refreshed it.

  The live tree now watches the `open` attribute of every `<dialog>` outside the root and refreshes in full when one changes, so it follows a modal dialog in and out within one debounce. While such a dialog is open as a modal, a change inside it — content swapped in, a field typed into — refreshes the tree too, as it already did for a dialog mounted into `<body>` after the panel started. One opened with `show()` gets no new watch, since it never becomes the tree's root. One mounted into `<body>` after the panel started keeps the watch it got then, since a `role="dialog"` or `role="alertdialog"` brings it into the tree.

  What this changes for you, on a page with such a dialog:

  - **Panels:** `inspector`, `react` and `storybook-addon` show the dialog as the tree's root while it is open, and the page again once it closes.
  - **`useActiveModal()`:** returns the dialog's node while it is open and `null` once it closes. It returned `null` while the dialog was open, and could keep returning it after it closed.
  - **`waitForMutations()` and `flow()`:** a step whose action only opens or closes such a dialog now settles one debounce after it, instead of waiting out its `timeout` / `waitTimeout`.
  - **Unmounting while open:** a modal dialog removed from the page while still open, as `{open && createPortal(<dialog …/>, modalRoot)}` does when `open` turns false, now hands the tree back to the page too. Still not heard: one that leaves with an ancestor other than its parent or a child of `<body>`, which the tree catches up with on the next refresh anything else causes. A dialog inside a shadow tree, beside a root in the same shadow tree, is not watched either, since it never takes the scope.

  The Chrome extension observes the whole document, so it already followed these dialogs. `cli` and `mcp` don't keep a live tree, so nothing they print changes.

- a26d4e6: `DomObserver.start()` is now idempotent, instead of stranding a whole set of observers on every call after the first.

  `start()` builds the primary `MutationObserver`, the portal and popover observers, and the `input`/`change`/`toggle` listeners, assigning each to a field it overwrites unconditionally. Calling it again on an already-armed observer therefore left the previous set connected with nothing holding a reference to it:

  - **`stop()` could not stop it.** It only ever disconnects the set from the most recent `start()`, so the earlier observers kept recording mutations and re-arming the shared debounce — firing `onTreeChange` after the consumer had torn the observer down, for the life of the document, unreachable.
  - The stranded `input`/`change` listeners stayed on the root for the same reason: `stop()` removes the listener identity it currently holds, and the later `start()` had already replaced it.
  - While armed, every stranded set recorded the same mutation into the same `pendingMutations` buffer, so one DOM mutation arrived as **duplicate entries in `change.mutations`**. The callback still fired once per batch — the sets share one debounce timer, and each reset it — so the symptom is a payload describing one change N times, not N callbacks.

  `start()` now returns early when it is already armed. A consumer that starts once is unaffected, and re-arming after a real `stop()` behaves as before.

  It is a no-op rather than an internal restart on purpose: `root` is fixed at construction, so a restart has nothing new to pick up, while tearing down first would drop the deep observers for overlays that are **already open** — the portal observer adopts an overlay only on the `childList` record that mounts it, so an open one would never be re-adopted, and clearing the portal map also loses the identity-keyed teardown that an overlay emptied by an exit animation relies on.

- 547a1a8: Internal: `DomObserver`'s default debounce (300 ms) and ceiling (1000 ms) are now named constants, shared with the Chrome extension's native auto-refresh. The values, and when the tree refreshes, are unchanged.
- 1e2ff32: Internal: the native producer reads which choice states it withholds inside a sensitive field (an option's `selected`) from one list in core, shared with the Chrome extension. The output is unchanged.
- eae10a5: The native tree no longer names what holds a field after the field's value when the field has no node of its own. A `role="none"` or `"presentation"` on a disabled field takes the field's node out of Chromium's tree. Chromium still names the cell, link, button or `<label>` holding the field from what it holds, and still names or describes a node whose `aria-labelledby` or `aria-describedby` points at the field, or at what holds it. The value policy looked for the field's node and found nothing to withhold:

  - `<td><input disabled role="none" autocomplete="cc-number" value="4111…"></td>` read `LayoutTableCell "4111111111111111"`;
  - a password inside a button gave its length away as `button "•••••••"`;
  - a disabled card-expiry `<input type="month" role="none">` printed `spinbutton "Month" = "April"` and `spinbutton "Year" = "2030"`, in MCP's default output too, and a region it labelled read `region "April 2030"`.

  What stands in for such a field in the tree, its inner box or its parts, is now classified by the field's own markup, as the field would be. Around a sensitive field, those names read `[redacted]`, and so do the parts' values. A description that points at one is left out. A field masked by CSS (`-webkit-text-security`) counts as a password, since what Chromium names after it is a bullet, circle or square per character. In strict mode (`--redact-input`, `REAL_A11Y_REDACT_INPUT`) every such field counts: `<label><input type="checkbox"> Use <input disabled role="none" value="…"></label>` no longer names the checkbox after the value. An empty field still gives nothing away, so a cell Chromium names after its placeholder keeps that name.

  A text box the DOM walk never saw, because the page replaced it between the two reads, may be such a field's, and is withheld the same way: a name built around it reads `[redacted]` for that read.

  **Expect snapshot changes** only on pages with such fields.

- 555a3a0: The native tree no longer names a node after a hidden sensitive field. An `aria-hidden` (or otherwise ignored) card or password input still labels whatever points at it with `aria-labelledby`, and Chromium names that node after the field's value, so `<div role="region" aria-labelledby="card">` around a hidden `<input id="card" autocomplete="cc-number">` read `region "378282246310005"`. Chromium sends no value for an ignored field, so it was taken for empty and its name left alone; it now reads `[redacted]`, as a visible field's already did.
- f7d2c3a: In the native tree, a `<div>` of text no longer vanishes when something sits beside it. It is kept as a `generic` named from its own text, the line the DOM producer already prints for it.

  Chromium names no `generic`, so it hangs a `<div>`'s text on a text run beneath it, and the native normalizer dropped both. As the only content of the element around it, the text still named that element: `<li><div>Alpha</div></li>` reads `listitem "Alpha"`, as before. Anywhere else it was lost. Each card on the APG patterns page is `<li><a><h2>Window Splitter</h2></a><div>A window splitter is a moveable separator…</div></li>`, and the description printed nowhere. It now reads `generic "A window splitter is a moveable separator…"` in the list item, after the link.

  The same goes for:

  - a sentence beside a button in `<main>` or in a dialog;
  - a `<main>`, `<nav>` or dialog holding nothing but a `<div>` of text, which never took that text as its name;
  - a second `<div>` of text in a list item, an alert or a status message, such as a job title under a name. The item was named after the first, and the second was lost. It keeps that name, and the second is kept inside it: `listitem "Alice"` holding `generic "Engineer"`. The same goes for a `<div>` beside the label, the flex item or the item's own text it is named after;
  - a byline in a bare `<header>` inside a list item or an article;
  - a `<div>` of text straight inside a table row, outside any cell;
  - text outside every landmark.

  A link inside the `<div>` nests beneath it: `<div>See the <a>docs</a> for more.</div>` reads `generic "See the for more."` with `link "docs"` under it.

  Keeping them changes no name. A dialog's message isn't its name, so `<div role="dialog"><div>Delete this project?</div><button>Cancel</button></div>` is still an unnamed `dialog`, and the `dialog-labeled` audit still reports it.

  Text that is already said somewhere, or must not be, is left out:

  - **Named from their content.** A link, a button, a heading, a table cell, an option, a tab or a `<summary>` takes its name from everything inside it, so its `<div>`s would only repeat it.
  - **Labels.** A `<label>`'s text names its field, and a `<legend>`'s its fieldset.
  - **Values.** Nothing inside a text field, an editor, a select, a slider, a progress bar or a date or time input becomes a node, not even the `/` between a date's parts. What was typed stays out of the tree.
  - **Images and media players.** What is inside them is presentational, or the player's own controls.

  This also fixes a leak of what a field holds. A `role="none"` or `"presentation"` on a disabled field takes the field's own node out of Chromium's tree, and leaves the text box inside it holding the value, which reads like any `<div>` of text. As a list item's only content it named the item, so `<li><input disabled role="none" value="…"></li>` printed the value as the item's name. The native tree now reads the document to find each field's own text box and keeps its text out, in strict mode too.

  A `generic` prints only with `--include-generic`, or the MCP tools' `includeGeneric`. So the default text of `real-a11y tree`, a snapshot artifact and the MCP tree tools changes in one case: a page whose tree had a single top-level node, with a block of text outside it, now gets a `document` root around both, so every line moves one level in. The blocks are in the tree itself, though. The diff an action reports lists them like any other node: a status message in a `<div>` that changes after a click now shows in the click's diff. And the node count an empty `list` / `list_elements` answer gives (`matched 0 of N nodes`) counts them too.

  This affects the native tree only: `real-a11y tree` and the other native CLI commands, the MCP tools, and `testing`'s native producer. `NATIVE_AX_VOCABULARY_VERSION` goes to 9.

  **Expect snapshot changes** in native trees printed with generics, and in a native tree whose page has a block of text outside its only top-level node. A tree checkpoint exported before this release diffs against a new read with these blocks as added.

## 0.1.0-beta.18

### Minor Changes

- d3bcc06: Give the `form` landmark the same naming condition `region` already had, and make that condition mean a name that can actually resolve.

  A `<form>` came out of the in-page walk as the `form` landmark whether or not it had an accessible name. WAI-ARIA in HTML makes it a landmark only when it is named — the condition the walk already applied to `<section>` → `region`. Chromium agrees so firmly that it does not expose an unnamed form at all, so the DOM producer was reporting a landmark the native producer never does, and a landmark list carried an entry assistive technology never announces.

  The shared gate behind both roles asked only whether a naming attribute was _present_. `aria-label="   "` states nothing, and an `aria-labelledby` whose every IDREF resolves to no element names nothing, yet both made a landmark with an empty name. Naming attributes are trimmed now, and `aria-labelledby` has to resolve to at least one element. A reference that resolves still counts even if the element it points at renders no text: that much is the accessible-name computation, which runs after role resolution.

  **Breaking change.** Trees built by the in-page walk change shape for this markup, so a committed baseline or an assertion that names those roles can go red:

  - **Snapshots:** the row for an unnamed `<form>` goes, as does the `region` row for a `<section>` whose only naming attribute is blank or dangling. In a default a11y snapshot it disappears entirely — an unnamed generic is flattened, which is what Chromium's own tree does with that form too — so its children move up one level. With `includeGeneric: true`, or in the DOM view, it reads `generic` and carries the element's own loose text, as any generic does: `<form>Search: <input></form>` snapshots as `generic "Search:"`. Re-record those baselines (`--update-snapshots`, or your snapshot runner's equivalent). A named form's row does not move.
  - **Queries and assertions:** `findByRole` / `listByRole(root, "form")` and the `landmark` group no longer return an unnamed `<form>`, nor one whose only naming attribute is blank or points at a missing id. Migration: give the form the name it needs to be a landmark — `<form aria-label="Search">` — which is what AT needs to announce it anyway.
  - **`cli` / `mcp`:** only the tab sequence changes (`real-a11y tabs`, the `get_tab_order` tool), because it is the one view built by the in-page walk. A `<form>` is focusable only when it carries `tabindex`, and such a form prints as `generic "<its text>"` instead of `form` unless it is named. Every other view reads Chromium's own tree, which already withheld the unnamed form.
  - **Panels:** the tree in `inspector`, `react` and `storybook-addon` follows the same rule.

  **One wrinkle worth knowing.** The role now follows the name, and resolving `aria-labelledby` needs the referenced id to be findable — so a `<form>`/`<section>` named _only_ by `aria-labelledby`, sitting in a container that is not in the document, resolves to `generic` rather than `form`/`region`. Its accessible name is empty in that state too, for the same reason, so role and name agree; what changed is that the role now says so. Rendering into `document.body`, as Testing Library does by default, is unaffected.

### Patch Changes

- 7e425fb: Read every ARIA state value the way Chromium does. The DOM producer copied `aria-disabled`, `aria-checked` and the other states literally: `"true"` became `true`, `"false"` became `false`, and anything else stayed a string. So `aria-disabled="TRUE"` reported `a11y.states.disabled: "TRUE"`, and `aria-disabled=""` reported `""`, where Chromium reports disabled, and not set:

  ```html
  <div role="group" aria-disabled="TRUE">…</div>
  <button aria-pressed="MIXED">Bold</button>
  <a href="/" aria-current="PAGE">Home</a>
  <span aria-hidden="yes">★</span>
  ```

  Each rule matches Chromium 151's own tree, value by value. None of them trims whitespace, so `" true"` is not `"true"`:

  - **`disabled`, `hidden`, `busy`, `required`, `readonly`, `expanded`, `selected`:** `false` in any case is `false`. An empty value or `undefined` in any case leaves the state unset. Anything else is `true`, including `TRUE`, `yes`, `0`, `mixed` and `" false"`.
  - **`checked`, `pressed`:** as above, except that `mixed` in any case is `"mixed"`, and only a lowercase `undefined` leaves the state unset (`UNDEFINED` is `true`). A `radio`, `switch` or `menuitemradio` has no mixed state, so its `aria-checked="mixed"` is `false`.
  - **`current`:** `page`, `step`, `location`, `date` and `time` in any case come out lowercase. `false` in any case is `false`, an empty value or a lowercase `undefined` leaves it unset, and anything else is `true`.
  - **`<optgroup>`** is never marked disabled, even with `aria-disabled="true"`, as in Chromium. Its options still inherit the state from it.
  - **`aria-hidden`** hides for every value that reads as `true` above, not only for `"true"`. `<span aria-hidden="yes">` now leaves the tree, and its text leaves the accessible name of whatever contains it, as `aria-hidden="true"` always did.

  What this changes for you:

  - **Queries:** `findByRole` / `findAllByRole` with `{ checked: true }`, `{ disabled: true }` and the other state options now match `aria-checked="TRUE"`, `aria-disabled="yes"` and the like. A node inside `aria-hidden="TRUE"` is now left out, as one inside `aria-hidden="true"` already was.
  - **Tree diffs:** `a11yDiff` prints these states as booleans, and `aria-current` in lowercase. A committed diff snapshot that shows one of them as a string, such as `a11y.states.disabled "TRUE"`, needs re-recording. Changing only the case of a value, such as `aria-expanded="true"` to `"TRUE"`, no longer prints a change.
  - **Panels:** the tree's state badges in `inspector`, `react` and `storybook-addon` show `disabled` for `aria-disabled="TRUE"`, where they showed `disabled=TRUE`, and `current=page` for `aria-current="PAGE"`.
  - **Snapshots:** an a11y snapshot prints roles and names, not states, so it changes only on a page that uses a value like `aria-hidden="TRUE"`, whose content now leaves the snapshot and the names that included it. A `<header>` or `<footer>` inside a `<section>` that is kept only for an `aria-busy=""` also drops out now, as it does from the native tree.
  - **`cli` / `mcp`:** the tab order from `real-a11y tabs` and `get_tab_order` now leaves out a control inside `aria-hidden="TRUE"` or `aria-hidden="yes"`, as it already did inside `aria-hidden="true"`. Nothing else they print changes, because their other output reads Chromium's own tree.

- 0b723a9: Keep building the tree on a page that names an image or a form control after a DOM method. A `<form>` lets a control shadow any of the form's own members, methods included, and the document does the same for a named `<img>`, `<form>`, `<embed>` or `<object>`. On this page

  ```html
  <main>
    <img name="getElementById" alt="" />
    <span id="lbl">Save draft</span>
    <button aria-labelledby="lbl"><svg aria-hidden="true"></svg></button>
  </main>
  ```

  `document.getElementById` is the image, so calling it throws. The walk resolves every `aria-labelledby` and `aria-describedby` that way, so it dropped the button, and every other labelled or described element on the page, along with everything inside it. `treeSnapshot()` printed a bare `main`, and now prints `button "Save draft"`.

  What else broke, and now works:

  - **`<label for>`:** an `<img name="querySelector">` dropped every form control with an `id` the same way.
  - **Whole extractions:** an `<img name="querySelectorAll">`, or an `<img name="contains">` while a modal `<dialog>` is open, made every extraction on the page throw. So did a `<form role="search">` holding a control named `getAttribute` (or after another method the overlay scan calls), when it sits outside a root narrower than `<body>`: a `rootSelector`, or a Storybook story's root.
  - **Live panels:** in `inspector`, `react` and `storybook-addon`, adding, removing or changing a form with a control named `getAttribute`, `tagName`, `contains`, `matches`, `querySelectorAll` or `ownerDocument`, or changing anything inside it, made the refresh throw, so the panel kept showing the old tree. With `getAttribute`, the mutation observer also lost the whole batch the change arrived in, unrelated changes elsewhere on the page included. Such a refresh now falls back to a full extraction, which gives the tree a fresh extraction would. Outside production it logs a console warning the first time it does, as a skipped element already does.
  - **Portals:** a form mounted straight into `<body>`, outside the root being watched, whose control is named `matches` or `getAttribute`, hid any dialog or menu inside it from the observer. It now triggers a full re-extraction.
  - **Form roots:** extracting a `<form>` whose control is named `querySelectorAll`, or a detached one whose control is named `ownerDocument`, now gives its tree instead of throwing or coming back empty.

  What this changes for you:

  - **Pages without such names** are unaffected.
  - **jsdom** doesn't implement this shadowing, so suites on jsdom never hit it. A real browser does, including through the Playwright adapter.
  - **A form that shadows what the walk reads on every element** (`getAttribute`, `tagName`) is still left out of the tree with its contents, as before. It just no longer takes anything else with it.
  - **Snapshots and tree diffs:** a tree that lost labelled controls, or came back empty, now has them, so re-record a baseline taken from such a page.
  - **`cli` / `mcp`:** only `real-a11y tabs` and `get_tab_order` walk the page themselves, so only they change, and only on such a page.

- 191f363: Keep a `<form>` in the tree when one of its controls is named `hasAttribute`. A form lets a control shadow the form's own members, methods included, so in

  ```html
  <form aria-label="Signup">
    <input name="hasAttribute" aria-label="Nickname" />
    <button>Join</button>
  </form>
  ```

  `form.hasAttribute` is the input, and calling it throws. The DOM walk asks every element whether it carries a few attributes (the inspector panel's marker, `inert`, `onclick`, `tabindex`), so the throw dropped the form from the tree along with everything inside it. It now extracts as `form "Signup"` holding `textbox "Nickname"` and `button "Join"`.

  The other questions asked of any element, whatever its tag, now survive such a form too:

  - **Overlays outside the root:** a menu or dialog inside a form whose control is named `hasAttribute`, or a `<form role="dialog">` whose control is named `contains`, never widened the tree to take it in, so a component's or story's tree left it out while it was open.
  - **Live panels:** in `inspector`, `react` and `storybook-addon`, a change in or around a form whose control is named `contains` or `matches` fell back to a full extraction, with a console warning outside production. It now updates in place. A plain form with a control named `matches`, mounted straight into `<body>`, no longer triggers a full re-extraction, since it can now be asked whether it is an overlay.
  - **A form as the root:** watching a `<form>` whose control is named `contains`, through `react`'s `useSemanticTree` or `testing`'s `waitForMutations`, threw as the observer started.

  What this changes for you:

  - **Pages without such names** are unaffected.
  - **Snapshots and tree diffs:** a tree from such a page gains the form and its contents. A committed baseline from one changes, so re-record it.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` run the DOM walk in the page, so on such a page they now list the form's controls.
  - **jsdom:** jsdom doesn't shadow a form's members, so a suite running on jsdom is unaffected. These pages broke in a real browser, which includes the Playwright adapter.

- 84392f0: Keep a `<form>` in the tree when one of its controls is named `nodeType`. A form lets a control shadow the form's own members, so in

  ```html
  <main>
    <form aria-label="Pay">
      <input type="hidden" name="nodeType" />
      <label>Card <input /></label>
      <button>Pay</button>
    </form>
  </main>
  ```

  `form.nodeType` is the hidden input, not `1`. The DOM walk keeps an element's children by testing that number, so it took the form for something other than an element and dropped it with everything inside it: `treeSnapshot()` printed a bare `main`, and `tabSequenceSnapshot()` printed `(nothing focusable)`. The tree now has `form "Pay"` with `textbox "Card"` and `button "Pay"` in it, and the tab sequence lists both controls.

  Other walks dropped such a form the same way, and now read through it:

  - **Names and text:** a heading, link, button or cell named from its content left out the text inside such a form, so `<h2>Checkout <form>…<span>now</span></form></h2>` was `heading "Checkout"` and is now `heading "Checkout now"`. So did a wrapping `<label>`'s text, the text preview of an element with no name, and the value of a contenteditable editor holding one.
  - **Live panels:** in `inspector`, `react` and `storybook-addon`, adding or removing such a form left any element named or described through `aria-labelledby` or `aria-describedby` from inside it with its old name or description.
  - **Portals:** a form mounted straight into `<body>`, outside the root being watched, was never checked for a dialog or menu, so opening one left the tree as it was. It now triggers a full re-extraction.

  What this changes for you:

  - **Pages without such a name** are unaffected.
  - **A form that also shadows `getAttribute`**, which the walk calls on every element, is still left out of the tree with its contents, and out of the names around it, as before. One that also shadows `tagName` is still left out of the tree, but its text now counts toward the names around it.
  - **Snapshots and tree diffs:** a tree from such a page gains the form and its contents. A committed baseline from one changes, so re-record it.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` run the DOM walk in the page, so on such a page they now list the form's controls. Native trees are unaffected.
  - **jsdom:** jsdom doesn't shadow a form's members, so a suite running on jsdom is unaffected. These pages broke in a real browser, which includes the Playwright adapter.

- 58fcb39: Walk up past a `<form>` with a control named `nodeType`. A form lets a control shadow the form's own properties, so on

  ```html
  <main>
    <form>
      <input type="hidden" name="nodeType" />
      <fieldset>
        <header>Order summary</header>
        <button>Pay</button>
      </fieldset>
    </form>
  </main>
  ```

  `form.nodeType` is the hidden input rather than `1`. The walks up the page read each parent clobber-safely, then checked that it was an element with a plain `nodeType` read, which took the form for no element at all: a walk from anywhere inside the form stopped below it. Nothing threw; the answers were wrong.

  - **A tree rooted inside such a form**, such as a matcher on the `<fieldset>` above or a panel whose root is inside the form, read as if nothing were above its root, and so did its refreshes. The `<header>` came out a `banner` landmark although `<main>` scopes it, `aria-disabled` on an ancestor of the form no longer disabled the controls in it, and in a `contenteditable` form a link counted as a tab stop.
  - **Element picker:** hovering or clicking inside such a form highlighted and picked nothing, rather than the nearest node above it.
  - **Audit locators:** an in-page audit finding inside such a form had its locator cut short at the form's child, such as `fieldset > button`, which can match elsewhere on the page.

  What this changes for you:

  - **Trees, picks and locators inside such a form** now take the form and what is above it into account, so a finding's locator there can get longer. A page with no form control named `nodeType` is unaffected.
  - **jsdom** doesn't shadow a form's properties, so a suite running on it never hit this, and its output doesn't change.
  - **`cli` / `mcp`:** their trees are Chromium's own and don't change. Tab order is the one in-page walk they run, and it can: with `tabs --root`, or `get_tab_order`'s `rootSelector`, inside a `contenteditable` form holding such a control, a link in it is no longer listed as a tab stop.

- cda9aef: Stop freezing the page when something changes inside a `<form>` with a control named `parentElement`. A form lets a control shadow the form's own properties, so on

  ```html
  <form>
    <input type="hidden" name="parentElement" />
    <p>Total: <span>$10</span></p>
  </form>
  ```

  `form.parentElement` is the hidden input, and the input's parent is the form again. Extracting such a page already works, but the walks that run after it went round that pair forever, freezing the tab with nothing thrown. Each now reads the form's real parent:

  - **Live panels:** a refresh after a change inside such a form froze the `inspector`, `react` and `storybook-addon` panels, walking up from the change for the name, the description and the field value it moved.
  - **Mutation observer:** the panels' observer, and `testing`'s `waitForMutations`, froze on a text change inside a form with a control named `parentNode` — and on a text change anywhere on a page with an `<img>`, `<form>`, `<embed>` or `<object>` named `parentNode`, which the document lets shadow its own properties the same way.
  - **Element picker:** with pick mode on, hovering inside such a form froze the page when the form itself was not in the tree.
  - **Portal visibility:** in browsers without `checkVisibility()`, the check that a portal overlay is visible walked up the same way.

  What this changes for you:

  - **Pages that froze** now refresh, observe and pick. A page with no such form, and nothing named `parentNode`, is unaffected.
  - **jsdom** doesn't shadow a form's or the document's properties, so a suite running on it never froze, and its output doesn't change. These pages froze in a real browser.
  - **`cli` / `mcp`:** nothing they print changes. The page walk that ships inside them has the fix, but none of their commands runs the walks above.

- 63e9628: Keep what surrounds a `<form>` whose control is named `tagName`. A form lets a control shadow the form's own members, so in

  ```html
  <table>
    <tr>
      <td>
        Ready
        <form><input name="tagName" aria-label="Tag name" /></form>
      </td>
    </tr>
  </table>
  ```

  `form.tagName` is the input, and `form.tagName.toLowerCase()` throws. The DOM walk skips such a form, with what is inside it, as before. But the walk also read the form's tag while working out _other_ elements, and the throw was charged to them:

  - **Hosts that hold such a form:** a heading, link, button or table cell whose name comes from its content walked into the form and was dropped with everything in it, so the table above lost its `Ready` cell. A field's `aria-describedby` text that held such a form was dropped the same way, along with any link beside it. These now keep their nodes and names. Help text whose only control sits inside such a form folds into the field's description, as any help text with nothing reachable in it does, since that control never makes the tree.
  - **An extraction rooted inside such a form** dropped everything focusable in it, because whether it is disabled is read up its ancestors, and every `<header>` and `<footer>`, whose landmark role is read the same way. They are now kept.
  - **Findings:** a finding's locator reads the tag of every sibling it counts on its way up, so a finding with such a form beside it, or beside one of its ancestors, threw and took the whole audit with it. In `testing`'s Playwright adapter, which audits in the page by default, the call failed with a `TypeError` instead of reporting the findings.
  - **Live panels:** in `inspector`, `react` and `storybook-addon`, a change inside such a form, or to the form itself, now updates the tree in place. It used to make the refresh throw and fall back to a full extraction of the page, with a console warning outside production.

  What this changes for you:

  - **Snapshots and tree diffs:** a tree from such a page gains the hosts above. A committed baseline from one changes, so re-record it.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` walk the page themselves, so on such a page they now list the stops those hosts hold, and a `--root` inside such a form lists its controls. Native trees are unaffected.
  - **jsdom:** jsdom doesn't shadow a form's members, so a suite running on jsdom is unaffected. These pages broke in a real browser, which includes the Playwright adapter.

- 5016dd2: Keep a `<form>` in the tree when one of its controls is named `getRootNode`. A form lets a control shadow the form's own members, methods included, so in

  ```html
  <h2 id="pay-title">Payment</h2>
  <form aria-labelledby="pay-title">
    <input type="hidden" name="getRootNode" />
    <button>Pay</button>
  </form>
  ```

  `form.getRootNode` is the hidden input, and calling it throws. The DOM walk calls it to find the tree an ID reference resolves in, so the throw dropped the form from the tree along with everything inside it:

  - **Named by `aria-labelledby`:** the form above and its `Pay` button were missing. They now extract as `form "Payment"` and `button "Pay"`.
  - **A description target:** a form that another field's `aria-describedby` points at was dropped the same way, even when it held a control. It is now kept, like any other target that holds a control.

  A finding's locator walks up from the element it names, too. It read a control named `parentElement` as the form's parent, and ran round the form and that control until its depth cap, giving a selector like `form > input > form > input > form > button` that matches nothing. It now follows the form's real ancestors, so for an unlabeled button in `<div id="app"><section><form>` it reads `#app > section > form > button`. A control named `children` also cost the path its `nth-of-type`, which it now keeps.

  What this changes for you:

  - **Snapshots and tree diffs:** a tree from such a page gains the form and its contents. A committed baseline from one changes, so re-record it.
  - **Findings:** a locator inside such a form now matches the element.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` run the DOM walk in the page, so on such a page they now list the form's controls.
  - **jsdom:** jsdom doesn't shadow a form's members, so a suite running on jsdom is unaffected. These pages broke in a real browser, which includes the Playwright adapter.

- ffc1ec0: Make an `<input>` whose `list` names a `<datalist>` a `combobox`. Typing in one offers the datalist's suggestions in a popup, and HTML-AAM and Chromium both make it a combobox. The DOM producer ignored `list`, so it reported a `textbox` (or a `searchbox` or `spinbutton`) where Chromium's own tree reports a `combobox`:

  | Markup                                                | Was          | Now        |
  | ----------------------------------------------------- | ------------ | ---------- |
  | `<input list="fruits">` with `<datalist id="fruits">` | `textbox`    | `combobox` |
  | `<input type="search" list="fruits">`                 | `searchbox`  | `combobox` |
  | `<input type="number" list="fruits">`                 | `spinbutton` | `combobox` |

  The text, search, email, tel and url types become a combobox, and so do number, date, datetime-local, month, week and time, as in Chromium. A password, range or color input keeps its role. The `list` has to name a `<datalist>` in the input's own document or shadow root. A missing id, another element, or a datalist across a shadow boundary leaves the role unchanged. An empty or hidden datalist still counts. Each case matches the role in Chromium 151's and 153's own accessibility trees.

  - **Queries:** `findByRole("textbox")` / `findAllByRole` no longer find such an input. Query it as `combobox`. Its actions are unchanged: `.type(value)` still writes into it, and a number input still steps.
  - **Snapshots and contracts:** a DOM-mode snapshot, tab sequence or `toMatchA11yContract` contract naming such an input changes from `textbox "Fruit"` to `combobox "Fruit"`. Re-record those baselines.
  - **`toBeValidA11yTree`:** a combobox requires `aria-expanded` and `aria-controls`, but the browser runs a datalist's popup and tells the page nothing about it. So neither attribute is required on such an input, even under a redundant `role="combobox"`. An `<input role="combobox">` without a datalist is still reported for both.
  - **Live trees:** panels in `inspector`, `react` and `storybook-addon` re-read an input's role when its `list` changes, or when the datalist it names is added or removed.
  - **`cli` / `mcp`:** only the tab sequence changes (`real-a11y tabs`, the `get_tab_order` tool), because it is the one view the in-page walk builds. Such an input now prints as `combobox` there, as the native `tree` already did.

- e502e40: Resolve `role` the way Chromium does. The DOM producer took the first token of `role` whatever it said, so it kept roles Chromium's accessibility tree throws away. Each rule below was measured over CDP in Chromium 151 and 153, which agree:

  - **An unknown or abstract token is skipped** for the next token, and with none left the element keeps its own role. `role="foo"` and `role="widget"` on a `<div>` are a `generic`, `<button role="foo">` is a `button`, and `role="foo button"` is a `button` named by its content. Tokens are read ASCII-case-insensitively — `role="BUTTON"` is a button — and the deprecated `directory` is a `list`.
  - **`listitem`, `option` and `treeitem` need their container.** Outside `<ul>`/`<ol>`/`<menu>` or `role="list"`, `<select>` or `role="listbox"`, `role="tree"` — or a `role="group"` — the role is dropped for the next token or the element's own: a lone `<div role="listitem">` is a `generic`, `<details role="treeitem">` a `group`, `<li role="option">` in a list a `listitem`. Role-less `div`/`span`/custom-element wrappers and presentational elements may sit in between, and an `aria-owns` owner counts; anything else, such as a `<section>`, breaks the context. No other role is dropped for its context.
  - **An `<li>` whose list carries a role other than `list` is presentational**, so `<ul role="none">` strips its items as well as itself.

  Everything that follows the role follows too: an element's name from content, whether it folds out of the a11y view, the actions offered on it (a `role="foo button"` clicks; an option the browser discarded doesn't), a heading's `aria-level` (`role="HEADING" aria-level="4"` is in the outline at 4), and whether its text reaches an ancestor's name — `<button><span role="option">Apple</span> pie</button>` is now "Apple pie", as Chromium names it.

  - **Snapshots:** a DOM-mode snapshot changes wherever one of these appears. `foo "x"` becomes the element's own role (for a `<div>`, the same `generic` a role-less one gives), an item outside its container loses its role, and the items of a `<ul role="none">` drop out. Re-record those baselines.
  - **`toBeValidA11yTree`** still reports the role that was written, even once the element has folded out of the view: `"foo" is not a valid ARIA role`. A role the browser drops for its missing container is now an error — `role "listitem" is discarded outside its required context (directory / list)` — where it was at most an advisory warning, so markup like a lone `role="listitem"` or an `option` with a `<section>` between it and its listbox now fails. Put the item in its container, or remove the role. An uppercase role Chromium accepts (`role="BUTTON"`) is no longer reported as invalid. The matcher also checks the nodes the a11y view folds away, so a bad role inside a `<label>`, `<legend>` or `<summary>`, whose text only names its owner, is reported now too. The audits (`collectFindings` and the `assert*` helpers) judge the corrected roles too.
  - **`cli` / `mcp`:** only the tab sequence (`real-a11y tabs`, the `get_tab_order` tool) changes, as the one view built by the in-page walk. Native trees already reported Chromium's roles and are untouched.

- abb9f8c: Give a `<select>` the role of the widget it renders as. The DOM producer made every `<select>` a `combobox` unless it had `multiple`, but a select's role depends on how many rows it shows. Chromium reports a `listbox` when more than one row shows, and a `combobox` (a drop-down) when one row does:

  | Markup                       | Was        | Now        |
  | ---------------------------- | ---------- | ---------- |
  | `<select size="3">`          | `combobox` | `listbox`  |
  | `<select multiple size="1">` | `listbox`  | `combobox` |

  The row count is the `size` attribute when it parses to a positive integer, as HTML parses one: `" 3"`, `"+3"`, `"3.5"` and `"2abc"` all count, while `"0"`, `"-1"` and `"abc"` do not. Without a usable `size`, a `multiple` select shows 4 rows and any other select shows 1. HTML-AAM maps every `multiple` select to `listbox`, but HTML allows a `multiple` select with one row to render as a drop-down, and Chromium does. Each case matches the role in Chromium 151's and 153's own accessibility trees.

  - **Queries:** `findByRole("combobox")` / `findAllByRole` no longer find a `<select size="3">`. Query it as `listbox`. A `<select multiple size="1">` is now found as `combobox`. The select's actions are unchanged: `.select(value)` works on it under either role.
  - **Snapshots and contracts:** a DOM-mode snapshot, tab sequence or `toMatchA11yContract` contract naming such a select changes from `combobox "Plan"` to `listbox "Plan"`, or the reverse for `multiple size="1"`. Re-record those baselines.
  - **`toBeValidA11yTree`:** an authored role counts as redundant only when it matches the select's role, and `size` now decides that role. `role="listbox"` on `<select size="3">` is redundant. `role="combobox"` on that select, or on a `multiple` select with no `size`, is authored, so its options are reported as `option` nested inside `combobox`. The matcher used to count both as redundant, because `multiple` was never recorded on the node.
  - **`dom.attributes`:** now records `size` and `multiple`. Panels in `inspector`, `react` and `storybook-addon` also re-read the tree when either one changes, so the role updates live.
  - **`cli` / `mcp`:** only the tab sequence changes (`real-a11y tabs`, the `get_tab_order` tool), because it is the one view the in-page walk builds. A focusable `<select size="3">` now prints as `listbox` there, as the native `tree` already did.

- 78d054e: Read an editor's `a11y.value` the way Chromium does. The DOM producer left `aria-hidden` text and any popup out of every non-native field's value. Chromium does that only for a combobox you can't type into. It reads an editor's value, and any ARIA textbox's or searchbox's, as the text the field renders, which knows nothing of ARIA:

  ```html
  <div contenteditable="true" role="textbox" aria-label="Message">
    Hello <span aria-hidden="true">[x]</span>world
  </div>
  ```

  The DOM producer read `"Hello world"`, and Chromium's own tree, which the native producer reads, says `"Hello [x]world"`. Both now say `"Hello [x]world"`.

  The same rule covers a role-less or `plaintext-only` editor, an editable combobox or searchbox, a `role="textbox"` or `role="searchbox"` that isn't editable, and a popup inside any of them: `Apple` followed by a `role="listbox"` holding `Pear` reads `"Apple Pear"`. Each case matches the `value` in Chromium 151's tree over CDP. A combobox you can't type into still reads `"Apple"` in both cases, as before.

  What stays out is unchanged: `display:none` and `hidden` text, `visibility:hidden` text, a closed `<details>`'s body, and the text of a nested `<select>`, `<textarea>` or `<datalist>`. So a sensitive control inside an editor still adds nothing to the editor's value, even inside `aria-hidden`, and it still reads `"[redacted]"` itself.

  - **Snapshots and diffs with values on:** `treeSnapshot(root, { values: true })` and `a11yDiff(…, { values: true })` print the longer value for these fields. Re-record a committed snapshot that holds one. Snapshots without values don't change.
  - **Panels:** a checkpoint diff in the `inspector`, `react` or `storybook-addon` panel now marks such a field as changed when `aria-hidden` text or a popup inside it comes or goes.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` read the tab order from this page walk, so an editor's tab stop now prints the value that `real-a11y tree` and `get_semantic_tree` already print for it: `textbox "Message" = "Hello [x]world"`. Under `--redact-input` / `REAL_A11Y_REDACT_INPUT=1` they still print no values. Nothing else they print changes, because their other output reads Chromium's own tree.

- 5d498f5: Report `expanded` only on a role Chromium gives the state. The DOM producer copied `aria-expanded` onto an element whatever its role, so each of these reported `a11y.states.expanded: true`, where Chromium's tree, which `cli` and `mcp` read, has no expanded state at all:

  ```html
  <button role="radio" aria-checked="false" aria-expanded="true">Small</button>
  <button role="heading" aria-expanded="true">Shipping</button>
  <div role="listbox" tabindex="0" aria-label="Sizes" aria-expanded="true">
    …
  </div>
  <input type="text" aria-label="Search" aria-expanded="true" />
  ```

  The rule, as measured against Chromium 151 and 153, which agree on every case:

  - **Roles with the state:** `application`, `button`, `checkbox`, `columnheader`, `combobox`, `gridcell`, `link`, `listitem`, `menuitem`, `menuitemcheckbox`, `menuitemradio`, `row`, `rowheader`, `switch`, `tab` and `treeitem` read `aria-expanded` as before.
  - **Every other role ignores it**, including `listbox`, `option`, `radio`, `heading`, `textbox`, `searchbox`, `dialog`, `menu`, `tree`, `grid`, `cell` and `generic`. An element with no `role` goes by its own: a `<div>`, a `<span>`, an `<a>` without `href`, a text `<input>` or `<textarea>`, and a table's `<td>` have none. Neither does a `<td>` in a `role="grid"` table, which Chromium calls a gridcell; only an authored `role="gridcell"` has the state.
  - **`<details>`:** it no longer has an expanded state of its own. The DOM producer set one from `open`, which Chromium never does: the summary carries the state. A `<details>` with one of the roles above, such as `role="button"`, reads `aria-expanded`, and `open` doesn't change it.
  - **`<select>` under an author role:** reads `aria-expanded` only in one of the roles above, so `role="tab"` does and `role="menu"` doesn't.

  What this changes for you:

  - **Queries:** `findByRole` / `findAllByRole` with `{ expanded: true }` or `{ expanded: false }` no longer match an element whose role has no expanded state, such as a `listbox` with `aria-expanded`, or a `<details>`. Query what carries it: the `combobox` that opens the list box, or the details' `<summary>`.
  - **Tree diffs:** `a11yDiff` no longer prints `a11y.states.expanded` changes on those elements. Toggling a `<details>` prints a change on its summary only.
  - **Panels:** the `expanded` badge in `inspector`, `react` and `storybook-addon` no longer shows on those elements.
  - **`toBeValidA11yTree`:** unaffected. Of the roles ARIA gives `aria-expanded`, only `combobox` requires it, and a combobox keeps the state.
  - **Snapshots:** unaffected. An a11y snapshot prints roles and names, not states.
  - **`cli` / `mcp`:** nothing they print changes. `real-a11y tabs` and `get_tab_order` print roles and names, and their other output reads Chromium's own tree.

- 5496d93: Fix image map areas going missing from the tab sequence and the DOM tree. Since Chromium 153, which Playwright 1.63 installs, Chromium's UA stylesheet gives every `<area>` `display: none`, as jsdom's always has. The in-page walk skips anything `display: none`, so it dropped every area, although Chromium still tabs to one. On this page:

  ```html
  <button>Before</button>
  <img src="map.png" alt="Site map" usemap="#nav" />
  <map name="nav"><area href="/home" alt="Home" coords="0,0,10,10" /></map>
  <button>After</button>
  ```

  `real-a11y tabs` printed, on Chromium 153:

  ```
  01. button "Before"
  02. button "After"
  ```

  and now prints the stops Chromium tabs through, as it did on 151:

  ```
  01. button "Before"
  02. link "Home"
  03. button "After"
  ```

  An area now follows its image, the way Chromium decides it. Each rule was checked against Chromium 151 and 153 with a Tab walk, scripted `focus()` and Chromium's accessibility tree:

  - **Rendered:** an area is in the tree while the first image whose `usemap` names its map is rendered: not `display: none` or `hidden`, itself or through an ancestor, and not `visibility: hidden` or `inert`. The area's own `display`, `hidden` and `visibility` don't count. An image inside a shadow root gives a map's areas nothing.
  - **Order:** an area is a stop at its own place in the document, not at its image's.
  - **Hidden map:** an area in a hidden or `inert` `<map>` stays out. Chromium tabs to one, but its accessibility tree leaves it out, and the walk follows the tree.
  - **Accessibility:** an area whose image is `aria-hidden`, or which is `inert` itself, is hidden from AT, as Chromium's accessibility tree has it. Like an `aria-hidden` button, it then stays out of the a11y view and every tab list read from it, although Chromium tabs to it; the DOM view keeps it focusable. An area adds nothing to the name of the element its map sits in.
  - **`tabindex`:** it makes an area focusable without an `href`, but only while an image uses its map, and a negative one leaves the area unfocusable even from script.

  Where it shows:

  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` only. Every other view reads Chromium's own tree, which kept the areas.
  - **Snapshots and assertions:** `tabSequenceSnapshot` and `toHaveTabSequence` list the areas again on Chromium 153, and for the first time in jsdom, whose stylesheet always hid them. Any area whose image isn't rendered stays out, on every version. A DOM-mode a11y snapshot gains a `link` per area. Re-record those baselines.
  - **Panels:** the Tab Sequence view and the tree in `inspector`, `react` and `storybook-addon` show each area where its `<map>` sits, and drop or restore a map's areas when its image is hidden or shown.

- c8ff10a: Separate a name-from-content child that has a box of its own with a space, instead of gluing it to the text beside it.

  The DOM extractor appended each element child's contribution with no separator at all, so a label split across two blocks came out as one word: `<button><div>Save</div><div>now</div></button>` was named `"Savenow"`, and `<h1><p>One</p><p>Two</p></h1>` `"OneTwo"`. Chromium — and the screen reader reading it — announce "Save now" and "One Two". accname-1.2 §4.3.2 step 2F appends each descendant's result "with a space".

  The rule is the one Chromium applies: **a child that has a box of its own separates the text either side of it, whether or not it lends the name any text.** Spacing therefore follows the child's computed `display`, and every case below matches what Chromium 141 computes for the same markup:

  - **Spaced:** blocks, list items, table parts, and the atomic inline-level boxes (`inline-block`, `inline-flex`, `inline-table`), which Chromium separates even though they sit on the line. Flex and grid items, floats and absolutely positioned children come along with them, because CSS blockifies their computed `display`. A `<br>` now separates the text either side of it (`<a>Read<br>more</a>` is `"Read more"`, not `"Readmore"`), and so does an empty block (`<button>Save<div></div>now</button>`).
  - **Spaced even though they lend no text:** a child that name-from-content skips but that still renders — a form control or other name-barrier element (`<h1>Save<input>now</h1>` is `"Save now"`), and a rendered `aria-hidden="true"` child.
  - **Not spaced, so unchanged:** the inline boxes text really does flow into — `display: inline` (including a `<div>` an author styled that way), `inline list-item`, and the `ruby` family. `<button><span>Sa</span><span>ve</span></button>` is still `"Save"`, not `"Sa ve"`. A child with no box at all — `display: none`, `[hidden]` — separates nothing, and `display: contents` generates no box, so its children decide their own spacing.

  The existing whitespace normalization collapses the padding, so no name gains a leading, trailing or doubled space.

  **Expect snapshot changes in both directions.** A name whose label is split across children with boxes of their own _gains_ the spaces assistive technology announces. A name with an inline nested widget _loses_ a space it should never have had: `<h2>Signed in as<a href="/u">Ada</a></h2>` was `"Signed in as Ada"` and is now `"Signed in asAda"`, which is what Chromium reads for markup with no space in it. The same goes for an inline name-barrier child. This PR's own website baselines show both: 164 lines gain a space, 13 lose one (`cell "Tree ( treeSnapshot )"` → `cell "Tree (treeSnapshot)"`). Re-record the affected baselines; a `toHaveAccessibleName` that breaks is showing you what a screen reader actually announces.

  `cli` and `mcp` only change in the tab sequence (`real-a11y tabs`, the `get_tab_order` tool), the one view built by the in-page walk. Native trees are untouched.

  Because the rule reads computed `display`, a name computed in jsdom can differ from the same markup in a browser where jsdom's CSS engine differs: jsdom does not blockify flex or grid items, floats or absolutely positioned children, and it gives `<select>` / `<textarea>` `display: inline` where Chromium gives `inline-block`. Those cases keep their old unspaced names under a jsdom-based matcher while a real browser spaces them.

  Four differences from Chromium remain, all pre-existing and none of them closed here:

  - An `<img alt="…">` and an `<iframe title="…">` inside a name-from-content element still contribute nothing, where Chromium reads the `alt` / `title` and spaces it: `<button>Save<img alt="icon">now</button>` is `"Savenow"` here and `"Save icon now"` there. A replaced element that contributes nothing (`<svg>`, an empty `alt`) already matches Chromium, spacing included.
  - `inert` and `content-visibility: hidden` hide a child from AT but still **render** it, so Chromium spaces across them where this does not. Telling the two kinds of hidden apart is a different question from how a child's box spaces its neighbours, and it predates this rule, so it is left as its own change.
  - A `<wbr>`, which Chromium treats as a word separator, does not separate.
  - `visibility: hidden` descendant text still reaches the name at all (`"Save x now"` where Chromium reads `"Save now"`) — a hidden-text question rather than a spacing one, and untouched here.

- a70ad18: Report `aria-busy="true"` as `busy: true` in a native tree. Chromium sends the `busy` state over CDP as a number under a boolean type, `{"type":"boolean","value":1}`, where every other boolean state arrives as `true` or `false`. The native producer turned that into the string `"1"`, so a native tree carried `a11y.states.busy: "1"` for the same element the DOM producer reports as `busy: true`.

  The native producer now decodes a state by its CDP value type. A boolean-typed value is a boolean whatever its JSON type, and `0` reads as `false`. The tristate strings `"true"` / `"false"` still read as booleans, and `"mixed"` or a token such as `invalid`'s `"grammar"` stays a string. `busy` is the only property that arrives as a number in Chromium 151 and 153, checked across every ARIA state and property.

  - **`cli` / `mcp` tree diffs:** after a step that sets `aria-busy`, `real-a11y interact` (and `click` / `type` / `focus`) and the `diff_tree` tool printed `~ region "Results": a11y.states.busy (unset) → "1"`. They now print `→ true`, the same line `a11yDiff` prints for a DOM tree. The `diff` string in `--format json` changes the same way.
  - **Queries:** unaffected. `findByRole` has no `busy` filter, and `list` / `list_elements` don't read states.
  - **Snapshots:** unchanged. An a11y snapshot prints roles and names, not states.
  - **`testing`:** nothing it prints changes. `attach(page, { tree: "native" })` bundles the fixed producer, but its snapshots and assertions don't read `busy`.

- 5fc5848: Let an element's own semantics decide its `checked`, `expanded` and `pressed` states, as Chromium does, instead of an ARIA attribute on it. The DOM producer copied the attribute, so an unchecked `<input type="checkbox" aria-checked="true">` reported `a11y.states.checked: true`, a `<select aria-expanded="true">` reported `expanded: true`, and an indeterminate checkbox reported no `mixed` at all:

  ```html
  <input type="checkbox" aria-checked="true" aria-label="Terms" />
  <select aria-expanded="true" aria-label="Size">
    …
  </select>
  <details>
    <summary aria-expanded="true">Shipping</summary>
    …
  </details>
  ```

  Each rule matches Chromium 151's own tree:

  - **`<input type="checkbox">` and `<input type="radio">`:** `checked` is the control's checkedness, whatever its `aria-checked` says. An indeterminate checkbox (`.indeterminate = true`) is `"mixed"`, checked or not, even with `role="switch"`. A radio is never mixed. In its own role, or as a `switch`, `radio`, `menuitemcheckbox` or `menuitemradio`, the state is always set: an unchecked one reports `checked: false`, where it reported nothing. As an `option` or `treeitem` it has the state only while `aria-checked` is set. With `role="button"` and `aria-pressed` it is a toggle button, so the checkedness is `pressed` instead, and under any other role it has neither state. Any other `<input>` type with a checkable role, such as `<input type="text" role="checkbox">`, still reads `aria-checked`.
  - **`<select>`:** a drop-down, one whose display size is 1 (`<select multiple size="1">` included), ignores `aria-expanded`. Its `expanded` is whether its picker is open, so it reports `expanded: false`, where it reported nothing. A list box (`multiple`, `size` above 1, or `role="listbox"`) has no `expanded` state, unless the author gives it `role="combobox"`, which reads `aria-expanded` as before. Neither has `pressed`. A `<select>` with another author role, such as `role="button"`, reads `aria-expanded` and `aria-pressed` as before.
  - **`<summary>`:** any `<summary>` child of a `<details>` takes `expanded` from whether the details is open, whatever its `aria-expanded` says. It reported nothing, or the attribute's value. That holds in its own role and under a role with an expanded state, such as `button`, `link`, `tab` or `checkbox`. Under a role without one, such as `heading` or an explicit `generic`, it has no `expanded` state at all. It ignores `aria-pressed` too, unless `role="button"` makes it a toggle button.

  A live tree now also re-reads every checkbox, radio and `<select>` when it refreshes. A click on one radio unchecks its sibling, and a change handler can make a "select all" box indeterminate. Neither fires an event or changes an attribute on that other control, so its state went stale in a panel until something else re-extracted it. Opening a `<select>`'s picker fires nothing either, so it shows on the next refresh, whatever causes it. A change to a `<select>`'s `size` or `multiple` now refreshes it too, since they decide whether it is a drop-down.

  What this changes for you:

  - **Queries:** `findByRole` / `findAllByRole` with `{ checked: false }` now match an unchecked native checkbox or radio. They matched none, because the state was unset. The `checked` and `pressed` options now take `"mixed"`, too, so `{ checked: "mixed" }` finds an indeterminate checkbox. An indeterminate checkbox that is also checked no longer matches `{ checked: true }`, and a native checkbox no longer matches through its `aria-checked`. `{ expanded: false }` now matches a closed drop-down `<select>` and the summary of a closed `<details>`.
  - **Tree diffs:** `a11yDiff` prints a checkbox or radio as `a11y.states.checked false → true` when it is checked, where it printed `(unset) → true`. Toggling a `<details>` now prints a change on its summary.
  - **Panels:** the state badges in `inspector`, `react` and `storybook-addon` show `checked=mixed` on an indeterminate checkbox. A native checkbox no longer shows `checked` for `aria-checked="true"`, and a summary no longer shows `pressed`. A radio its sibling unchecked, or a box a handler made indeterminate, now updates on the next refresh.
  - **`toBeValidA11yTree`:** unaffected. It checks that required attributes are present, and a native checkbox or `<select>` never owed them.
  - **Snapshots:** unaffected. An a11y snapshot prints roles and names, not states.
  - **`cli` / `mcp`:** nothing they print changes. `real-a11y tabs` and `get_tab_order` print roles and names, and their other output reads Chromium's own tree.

- 6b24b4c: Report a popover invoker's `expanded` state the way Chromium does: whether its popover is showing, whatever its `aria-expanded` says. The DOM producer copied the attribute, so a button whose popover was closed reported `a11y.states.expanded: true` if its `aria-expanded` said so, and one with no `aria-expanded` reported no state at all, open or closed:

  ```html
  <button popovertarget="menu" aria-expanded="true">Menu</button>
  <div id="menu" popover>…</div>
  ```

  The rule, as measured against Chromium 151 and 153:

  - **Which controls:** a `<button>`, or an `<input>` of type `button`, `submit`, `reset` or `image`, with a `popovertarget` that names a popover (any `popover` value), whatever its `popovertargetaction`. A `<button>` with a `commandfor` and a `command` of `toggle-popover`, `show-popover` or `hide-popover` (in any case) takes its state from the element `commandfor` names instead, which outranks `popovertarget`. That element decides even when it isn't a popover, which reports `expanded: false`.
  - **Which don't:** a disabled control, including one in a disabled `<fieldset>`, and a submit button with a form, which submits it instead. A `<button>` with no `type` or an invalid one is a submit button, unless it has a `commandfor`. An id resolves only in the invoker's own tree, so a button outside a shadow root can't name a popover inside it. Each of these reads `aria-expanded` as before.
  - **Inside its own popover:** a control inside the popover it invokes, like a close button, reads `aria-expanded` as before. A popover that invokes itself doesn't count as inside.
  - **Roles:** only a role Chromium gives an expanded state takes the popover's: `button`, `link`, `menuitem`, `menuitemcheckbox`, `menuitemradio`, `tab`, `checkbox`, `switch`, `combobox`, `treeitem`, `row`, `gridcell`, `columnheader`, `rowheader`, `listitem` and `application`. An invoker with another author role, such as `role="radio"`, reads `aria-expanded` as before.

  A live tree now also refreshes when a popover opens or closes. Neither changes an attribute, so nothing re-extracted, and a panel kept the invoker's old state and the popover's old content until something else changed. It now listens for the popover's `toggle` event, including for a popover outside the observed root, and re-reads every invoker on refresh. The event doesn't cross a shadow root, so a popover inside a component's shadow tree still updates only on the next refresh something else triggers. It also watches `popovertarget`, `commandfor`, `command`, `popover` and `form`.

  What this changes for you:

  - **Queries:** `findByRole` / `findAllByRole` with `{ expanded: false }` now match an invoker whose popover is closed, with or without `aria-expanded`, and `{ expanded: true }` one whose popover is showing. An invoker no longer matches through an `aria-expanded` that disagrees with its popover.
  - **Tree diffs:** `a11yDiff` prints `a11y.states.expanded false → true` on an invoker when its popover opens. It printed nothing, since the attribute never changed.
  - **Panels:** the `expanded` badge in `inspector`, `react` and `storybook-addon` follows the popover, and updates when it opens or closes.
  - **`toBeValidA11yTree`:** a `role="combobox"` button that invokes a popover no longer fails with `missing required aria-expanded`. The browser supplies the state, as it does for a `<select>`.
  - **Snapshots:** unaffected. An a11y snapshot prints roles and names, not states.
  - **`cli` / `mcp`:** nothing they print changes. `real-a11y tabs` and `get_tab_order` print roles and names, and their other output reads Chromium's own tree.

- 4604812: Find the audit root on a page that names an image `querySelector`. The document lets a named `<img>`, `<form>`, `<embed>` or `<object>` shadow its own members, and the in-page lookup that finds the root called `document.querySelector`. So on a page with `<img name="querySelector">` it threw before the tree was built — even with no `rootSelector`, since the default is the selector `"body"`.

  - **`testing`:** every `attach(page)` call — `treeSnapshot()`, `outlineSnapshot()`, `tabSequenceSnapshot()` and every `assert*` — rejected with `TypeError: document.querySelector is not a function`. They now audit the page.
  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` reported the same failure as `Invalid rootSelector: "body"`, naming a selector nobody passed, and `tabs` exited 2. They now list the tab stops.

  Pages without such a name are unaffected, and a `rootSelector` that matches nothing still fails loudly. `attach(page, { tree: "native" })` and the other `cli` / `mcp` commands never ran this lookup.

- 6d3971a: Stop reading a decorative `clip-path: inset(...)` as the visually-hidden idiom.

  The DOM extractor flags an element `dom.isHidden` when it carries the sr-only signature, one half of which is a `clip-path` that clips the box away to nothing. It recognised that by the string the value starts with — `inset(5` or `inset(1` — so it matched `inset(50%)` and `inset(100%)`, but equally `inset(10px)`, `inset(1em)`, `inset(50px)`, `inset(15%)` and anything else whose first component begins with a 1 or a 5. Those crop an edge off an element that stays fully visible.

  So a `position: absolute` or `position: fixed` element with a decorative crop — a non-interactive one without a `tabindex`, which is all this signature ever looks at — read as content that is announced but not drawn.

  The insets are now parsed, and the element counts as hidden only when they provably clip the box away: an opposing pair meets (`top + bottom >= 100%`, `left + right >= 100%`), or one inset of `100%` crosses the box on its own — the latter only when the edge opposite it is not negative, since a negative inset grows the shape instead (`inset(100% 0 -50% 0)` clips to a strip below the box, where overflowing content still paints). A length can't prove a collapse without the box's size, so it never counts — while a zero counts in any unit. A `calc()` on an edge the answer depends on is left alone rather than guessed at, and a nested function keeps its own parentheses, so `inset(50% calc(50% + 1px))` is read as the two components it is rather than cut at the `calc`'s own `)`.

  What this changes for you, on a page with such a crop:

  - **`dom.isHidden` is now `false`** on those elements, and a tree diff reports the change against a tree recorded before this release.
  - **Snapshots and outlines:** such an element that is _not_ exposed to AT on its own — an unnamed `<div>` wrapper, say — was skipped by the tree walk on the strength of `isHidden` alone, and is now included. **A committed baseline from such a page changes, so re-record it.** An AT-exposed element was kept either way, so its presence is unchanged.
  - **Cross-link inference** (`controls` / `controlledBy`) considers those elements as candidates again.

  And in the other direction, because the rule now recognises collapses the prefix match missed — `inset(0 100%)`, `inset(60%)`, `inset(0px 40% 0px 60%)`, and in Chromium `rect(0 0 0 0)` / `xywh(0 0 0 0)`, which compute to `inset(0px 100% 100% 0px)`:

  - **`dom.isHidden` is now `true`** on those, all correct per CSS. An unnamed wrapper carrying one **drops out** of snapshots and outlines, the mirror image of the bullet above — so a re-recorded baseline can lose nodes as well as gain them.

  `cli` and `mcp` bundle `core`, so they are released with it and carry the fix in the one DOM-produced surface they have (`tabs` / `get_tab_order`). Nothing there changes in practice: this signature never looks at an interactive element or one with a `tabindex`, which is all a tab stop can be, and the tab sequence does not read `isHidden`.

  Unchanged: the genuine idiom still reads as hidden, both halves of it — `clip-path: inset(50%)` / `inset(100%)`, and the classic `clip: rect(0, 0, 0, 0)` on a 1px box. Bootstrap's `.visually-hidden` and Tailwind's `sr-only` use exactly those, so neither is affected.

- 82e3d40: Keep a `<textarea>`'s markup text out of the tree. That text is the field's default value, not something the page renders — the browser shows what the field holds now — and for a sensitive field (`autocomplete="one-time-code"`, `cc-number`, `cc-csc`…) it is the secret itself. Every text the tree builds read it as page text anyway. On this page

  ```html
  <input aria-labelledby="otp" />
  <textarea id="otp" autocomplete="one-time-code">902114</textarea>
  ```

  `treeSnapshot()` printed `textbox "902114"`, the one-time code as the name of the field it labels, with no option asking for values. It now prints `textbox`.

  Where else the text reached, and no longer does:

  - **Descriptions:** an element whose `aria-describedby` points at a textarea was described with its text.
  - **Names from content:** a textarea given a role that takes its name from text (`<textarea role="generic">`) was named after it, and so was a heading or button around it: `heading "Pay 737"` is now `heading "Pay"`.
  - **Panel labels:** the Tab Sequence view and the filtered lists in the `inspector`, `react` and `storybook-addon` panels label an unnamed node with its own text, so an unlabeled textarea was listed as its contents, the secret included. It is now listed by its tag: `<textarea>` in the Tab Sequence view, `(textarea)` in a list.
  - **The `dom` facet:** the textarea's own `dom.textContent` and `dom.descendantText`, and the `dom.descendantText` of every element around it, carried the text, as did each panel's text previews.

  What this changes for you:

  - **A textarea's value is unaffected.** `a11y.value` still reads what the field holds now, `[redacted]` for a sensitive one, and `treeSnapshot({ values: true })` prints it as before.
  - **An ordinary textarea's default text is gone from these places too.** It goes stale as soon as the user types, and Chromium's own accessibility tree never has it. A panel search for that text no longer finds the field; search for its label.
  - **Snapshots and tree diffs:** a baseline that recorded a textarea's text in a name or description changes. Re-record it, and if the text it held was real rather than a fixture's, treat it as exposed.
  - **`cli` / `mcp`:** only `real-a11y tabs` and `get_tab_order` walk the page themselves, so only they change. Every other command reads Chromium's tree, which never had the text.

## 0.1.0-beta.17

### Minor Changes

- b27960e: The DOM extractor now walks what the browser renders, **including open shadow roots**, so web components are no longer empty hosts.

  Before, it read only light-DOM children. Anything inside a custom element's shadow root was invisible: a Lit or Shoelace control, a design-system button, the SkipTo.js button on the W3C APG pages. That affected the panel, the inspector, the React and Storybook panels, and every `testing` matcher and assertion. An unlabeled button inside a component was never seen, so checks like the unlabeled-control assertion passed without looking at it. Chromium's native tree (used by the CLI and MCP) always had these nodes.

  Now:

  - **Shadow content** appears under its host, and **slotted children** appear at their `<slot>`. A slot with nothing assigned shows its fallback content. Light children that no slot takes aren't rendered, so they're left out.
  - **`aria-labelledby`, `aria-describedby` and `<label for>` resolve inside the component's own shadow root**, not against the document. A same-id element elsewhere on the page no longer supplies the wrong name.
  - **Name-from-content, text previews and `<header>`/`<footer>` landmark scoping** all follow the rendered tree too.
  - **Closed shadow roots stay unreadable**, by design; the host remains a leaf.

  **Expect snapshot changes on pages that use web components.** Trees gain the nodes that were missing, and assertions may now report real issues inside components.

  The inspector marks its own `container` with `data-real-a11y-panel`, and extraction skips any element carrying it. The panel mounts in an open shadow root, and in `mount: "light"` its UI was already in the page, so without the marker a panel inside the inspected root would list its own controls.

  Not yet covered: live views (the panel and the extension) don't re-extract when something changes inside a shadow root, because their mutation observer doesn't reach into shadow trees. Refresh picks the change up.

- 4ec846c: feat(core): a node now carries the value a screen reader announces for a field, as `a11y.value`, per ADR-0001 ("Field values: withhold what is sensitive, show what a screen reader reads").

  - **What it holds.** A text field's or rich-text editor's text; a `<select>`'s selected option **label** (`"Spain"`, where the DOM producer's `dom.attributes.value` keeps the raw `"es"`); a range widget's `aria-valuetext`, else `aria-valuenow`; a file input's file names. A checkbox, radio or button has none. Whitespace collapses and a value is capped at 240 characters. An empty field has no value.
  - **Sensitive fields.** A `type="password"` field, or one whose `autocomplete` names a credential or payment field (`current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month`, `cc-exp-year`), reads `"[redacted]"` when it holds anything. The token list is unchanged and is now exported for reuse, with `isSensitiveFieldAttributes` for callers that hold a field's markup but no live element.
  - **Printing it is opt-in.** The tree, tab-sequence, list and diff serializers gain a `values` option, default **off**, so every existing snapshot is byte-identical. With it on, a field prints as `textbox "Email" = "jane@x.com"`, and a diff reports `~ textbox "Search": a11y.value (unset) → "hello"`. In testing: `treeSnapshot(root, { values: true })`, `boxedTreeSnapshot`, the Playwright adapter's `sn.treeSnapshot({ values: true })`, and `a11yDiff(before, after, { values: true })`.
  - **`expectChanges({ exact: true })`** now sees field-value changes, since diffs model them, but never counts a change made only of `a11y.value` as unexpected: typing into a field changes that field, which is the step itself. Assert it explicitly with `changes: ["a11y.value"]`.

  - **A role-less editor is no longer named after what was typed into it.** `<div contenteditable>draft</div>` read `generic "draft"` and now reads an unnamed `generic` whose value is `"draft"`. It stays in the accessibility view as a field, and serializers print it as `generic = "draft"` with `values: true`. Chromium leaves it unnamed too.
  - **Diff views see value changes.** A panel diff (inspector, storybook-addon, extension) now marks a field you typed into as changed.

  A hostile page whose `.value` getter throws no longer costs the field its node; the value is simply absent.

  `cli` and `mcp` re-release the bundled engine; their output is unchanged by this release.

- 3bab2a7: Visually hidden content that screen readers still read (the "sr-only" pattern) now counts: it appears in snapshots, outlines, queries and audits, as it does in Chromium's own tree.

  The DOM extractor flags sr-only elements `dom.isHidden` because they aren't visible, while keeping them exposed to assistive technology. Every query built on the tree walk skipped anything flagged `isHidden`, so content a screen reader announces was silently dropped. For example, GitHub's visually hidden `h2 Navigation Menu` was missing from the DOM heading outline but present in the native one. Now only content that is hidden from sight **and** from AT is skipped.

  What changes on a page with sr-only content:

  - **Tree and outline snapshots** (`toMatchA11ySnapshot`, `treeSnapshot`, `outlineSnapshot`, the extension's export) include the sr-only nodes. **Expect snapshot changes.**
  - **`findByRole` / `findAllByRole`** return sr-only matches by default, the way Testing Library's `getByRole` does.
  - **Audit rules** see them too. The heading-order rule no longer reports "Missing <h1>" on a page whose only `h1` is visually hidden.

  Unchanged: `visibility: hidden` and `aria-hidden` content is still left out, and `includeHidden: true` still brings it back. Native form controls, links and anything with a `tabindex` were never flagged sr-only, so the tab sequence is effectively unaffected.

  In a DOM-less runtime (no computed styles), an inline `visibility: hidden` now counts as hidden from AT too, matching how it already counted as not visible. Without that, such an element would have looked like sr-only content and been kept.

  Two related fixes to what counts as hidden from AT when you query a DOM-view tree (`extractDomTree`), which keeps `aria-hidden` subtrees:

  - **Content inside an `aria-hidden` ancestor counts as hidden, too.** The tree walk now inherits `aria-hidden` down the subtree, because no descendant can override it. So an sr-only heading behind an `aria-hidden` wrapper stays out of outlines and snapshots. The a11y view (`extractA11yTree`) already pruned these subtrees.
  - **`findByRole` / `findAllByRole` now leave out nodes hidden from AT by default,** as `includeHidden`'s docs always said. On a DOM-view tree they used to return `aria-hidden` elements, and anything inside one. Pass `includeHidden: true` to get them back.
  - **The heading outline leaves out headings AT can't reach.** `getOutline`, `serializeOutline`, the heading-order audit and the extension's outline export no longer list an `aria-hidden` heading, or a heading inside an `aria-hidden` container, when given a DOM-view tree. The a11y view never contained them.

- 8348641: The DOM tree producer now decides modality the way Chromium's own accessibility tree does. Only a `<dialog>` opened with `showModal()` (the `:modal` pseudo-class) scopes the tree **exclusively** to itself. `aria-modal="true"` alone no longer does: the dialog joins the tree as an ordinary overlay, and the page behind it stays.

  `aria-modal` is a claim the author makes to assistive tech, not a state the browser enforces, and Chromium does not prune for it. Treating it as modal made the DOM producer disagree with the native one in two ways seen on a real site:

  - **A closed drawer blanked the whole page.** A mobile nav left mounted while closed, as `role="dialog" aria-modal="true" aria-hidden="true"` and translated off-screen, passed the CSS visibility check and won the modal scope. Everything inside it is `aria-hidden`, so the page extracted as an **empty tree**: the extension showed nothing, `tabs` printed `(nothing focusable)`, and `real-a11y tree` (native) showed the full page.
  - **A cookie bar took over an interactive page.** A bottom consent bar marked `role="alertdialog" aria-modal="true"`, with the page still fully usable, collapsed the tree and the tab order to the banner's four buttons.

  Relatedly, an overlay that assistive tech cannot reach (inside `aria-hidden="true"` or `inert`) no longer widens a component root to `document.body`. That closed drawer used to turn every component snapshot on the page into a whole-page snapshot, although nothing in it appears in the tree.

  Modal libraries still come out right, because they remove the background themselves: Radix and MUI set `aria-hidden` on the siblings, and Headless UI makes them `inert`. The walk already drops both, the same way Chromium does.

  ### Breaking change

  Tree, tab-order and snapshot output changes wherever an `aria-modal="true"` dialog is open **and** nothing hides the background. That is most common in jsdom tests that fake a modal with the attribute alone. jsdom has no `showModal()`, so it cannot open a native modal at all. Those trees now contain the page as well as the dialog.

  **Migration.** Make the fixture modal the way a real page is: set `inert` (or `aria-hidden="true"`) on the content behind the dialog when it opens. Then re-record your snapshots (`vitest -u`). If the component under test really does leave its background exposed, the new output is what a screen reader on Chrome gets, and that gap is in the component, not the baseline.

- ce0ab40: feat: the native tree shows what a field holds the way a screen reader announces it, withholding only what is sensitive — and a strict `redactInput` mode restores the old blanket rule (ADR-0001).

  - **Live reads show values.** The CLI's `tree`, `tabs`, `list`, `inspect` and the `interact` / `click` / `type` / `focus` diff (and their `--format json`), and the MCP server's `get_semantic_tree`, `inspect_page`, `list_elements`, `get_tab_order` and `diff_tree`, now print a field's value: `textbox "Email" = "jane@x.com"`, a `<select>`'s chosen option, a slider's `aria-valuetext` else its number, a file input's names, a rich-text editor's content. After `type`, the diff reads `~ textbox "Email": a11y.value (unset) → "hello"`. The text passed to `type` / `type_text` is still never echoed (`= ‹hidden›`).
  - **Sensitive fields stay withheld.** A `type="password"` field, or one whose `autocomplete` is `current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month` or `cc-exp-year`, reads `"[redacted]"` when filled — never Chromium's masking bullets, which give away the length — and so does anything inside one (a card-expiry input's month/year spinbuttons) or around one. This also fixes a leak that predates values: Chromium names a table cell, link or button from contents that include an embedded field, so `<td><input autocomplete="cc-number"></td>` printed the card number as the cell's name and a password cell printed its bullets. Such a container now reads `"[redacted]"`, a name or description pulled from one by `aria-labelledby` / `aria-describedby` is withheld, and a sensitive `<select>`'s options no longer say which one is `selected`.
  - **Persisted outputs are opt-in.** `real-a11y snapshot` artifacts leave values out unless `--values` (config `defaults.values`), which also records `meta.values: true`; `diff` warns when only one side carries values. MCP `checkpoint_findings` takes `values` (default `false`), and `export_checkpoint` refuses a checkpoint captured with values unless it is also passed `values: true`. Existing artifacts and baselines are unchanged. The opt-in covers each field's own value; a name Chromium builds from what a field or editor holds, such as a heading typed into an editor, stays unless `redactInput` is on.
  - **Strict mode: `redactInput`.** `--redact-input` (config `defaults.redactInput`) in the CLI, `REAL_A11Y_REDACT_INPUT=1` for the MCP server (any value other than `1`/`true`/`0`/`false` refuses to start), and `attach(page, { tree: "native", redactInput: true })` in testing withhold every field value and all rich-text editor content: inside a `contenteditable` or `designMode` region the structure is kept, a name Chromium computed from the typed text reads `"[redacted]"`, a text-only node reads unnamed, a name built from what any field or editor holds — from contents, a `<label>` or `aria-labelledby` — reads `"[redacted]"`, no `<select>` option says it is selected, and the `dom` facet drops `href` / `src` / `poster` / `id`, with locators anchored outside the editor. `tabs` (the in-page walk) prints no values under it but keeps a link's text inside an editor. `redactInput` on the DOM tree in testing throws rather than be ignored.
  - **A role-less editor is a node of its own.** `<div contenteditable>` is kept in the native tree as an unnamed `generic` — empty or not, so typing into it never adds a node — holding its text as its value, instead of being flattened away with its text unreachable; it prints as `generic = "…"` wherever values print. Its text never names it or its container.

  Heads-up for scripts and agents reading live output: field contents — ordinary fields and composer drafts — now reach stdout, CI logs and an MCP client's context by default. Use the strict mode where that is not acceptable, or mark secret fields up with `type="password"` / the right `autocomplete` token.

- daab90a: Implement ARIA's **Presentational Roles Conflict Resolution** in the DOM tree producer. `role="presentation"` / `role="none"` is now ignored — and the element exposed with its **implicit** role — when the element is focusable or carries a global ARIA state/property, and `<img alt="">` is presentational only when nothing else names it.

  Three elements that were wrong before:

  - `<a href="/about" role="presentation">` reported `role: "presentation"`. It was kept in the tree (a focusable carve-out already existed) but under the decorative role, so every consumer reading `role` saw a presentation node where a screen reader announces a link. It now reports `link` — likewise `<button role="none">`, and anything made focusable by `tabindex`.
  - `<h2 role="presentation" aria-label="Quarterly results">` dropped out of the tree entirely, taking the heading with it. A global ARIA property voids presentation, so it is a `heading` again — and visible to heading-order checks, which is where its absence actually hurt.
  - `<img alt="" title="Company logo">` dropped out. Per HTML-AAM an empty `alt` is presentational only absent other naming, so it is now an `img` named `"Company logo"`. The `title` fallback in accessible-name computation was being short-circuited by the empty `alt`, so the name had to be fixed alongside the role or the tree would have gained an exposed but nameless image. A bare `<img alt="">` is still decorative and still drops.

  Three deliberate limits, each one a way this could have gone wrong:

  - **`aria-hidden` does not void presentation.** It removes the element from the tree outright, so letting it restore a role would resurrect something nobody can reach.
  - **A global attribute counts only when it says something.** `aria-label=""` and `title="   "` state nothing and leave the decorative role alone — honouring them would expose a permanently nameless node.
  - **`<img alt="">` is gated on the _naming_ attributes** (`title`, `aria-label`, `aria-labelledby`) plus focusability, not on the full global set that voids an explicit `role="presentation"`. `<img alt="" aria-describedby="…">` stays decorative: exposing it would put a nameless `img` in the tree, and every "image has no accessible name" check would then flag markup that is correctly marked decorative.

  Focusability for this purpose is stricter than the `interaction.isFocusable` facet, which is tag-based and counts every `<a>` and `<input>`. An `<a>` without `href`, a `disabled` control and `<input type="hidden">` are not tab stops, so their decorative role stands and they flatten exactly as before. The facet itself is unchanged.

  ### Breaking change

  Tree output changes for pages containing any of the three shapes above, so committed snapshots and assertions that encode the old output will fail.

  **Migration.** Re-record your snapshots (`vitest -u`, or regenerate the CLI/MCP baseline you compare against) and read the diff: each changed line is a place where the tree now matches what assistive tech announces. Two patterns are worth fixing in the page rather than the baseline — a `role="presentation"` on a link or button does nothing and can be deleted, and an `<img alt="">` that turned out to have a `title` was never decorative. Assertions that relied on such a node being **absent** need inverting; assertions that matched `role: "presentation"` on a focusable element should match its implicit role instead.

- a695e13: Map a `<header>` / `<footer>` inside `main` or sectioning content (`article`, `aside`, `nav`, `section`) to the ARIA 1.3 `sectionheader` / `sectionfooter` roles, per HTML-AAM, instead of `generic`. Body-scoped ones are still `banner` / `contentinfo`.

  HTML-AAM lets user agents leave these roles unexposed when the element has no accessible name, isn't focusable and carries no other global ARIA attribute. Both producers now apply that rule the same way. These roles take their name from author attributes only (`aria-label`, `aria-labelledby`, `title`), as they do in Chromium, so a header is no longer named from its loose text (a byline such as `By Ada · <time>…</time>`).

  - **DOM producer** (`testing` matchers, `inspector`, `react`, `storybook-addon`): the a11y view still flattens a bare one, so **most a11y-view snapshots are unchanged**. A named, focusable or ARIA-annotated header/footer now appears as `sectionheader "…"` / `sectionfooter "…"` instead of `generic "…"`. The DOM view and DOM-mode serialization now show every such element as `sectionheader` / `sectionfooter`, where a bare one was previously hidden as `generic`.
  - **Native producer** (`cli`, `mcp`): Chromium exposes these roles even when bare. The normalizer now drops a bare one and re-parents its children, as the DOM producer does. Native trees and baselines lose a `sectionheader` / `sectionfooter` level on most real pages. `NATIVE_AX_VOCABULARY_VERSION` goes to 3.

### Patch Changes

- b3c3ff2: fix(browser): `BrowserSession.nativeAX()` now normalizes Chromium's accessibility tree with core's shared native vocabulary (`normalizeNativeAX` / `serializeNativeAX`), the same one `nativeTree()` uses, instead of a private copy of the tables that had drifted from it. Its return shape is unchanged (an indented `role "name"` tree plus flat role+name pairs), but its content now matches `nativeTree()` node for node:

  - a **named** `generic` container (e.g. `generic "YouTube Video Player"`) is kept instead of flattened; a bare one is still dropped
  - `Video` / `Audio` map to `video` / `audio`, and `ListMarker` / `Ignored` are dropped
  - sibling order follows Chromium's `childIds`, and a leaf with an empty name picks up its text from a dropped `StaticText` / `LabelText` descendant (`listitem "Alpha"` rather than a bare `listitem`)
  - that promoted name goes through the same redaction as `nativeTree()`, so an unlabeled field's typed value never becomes its name

  Future changes to the shared vocabulary now reach `nativeAX()` automatically.

- 37e82f8: Leave the body of a closed `<details>` out of the tree built from the page. Chromium renders a closed disclosure as its summary alone: the body sits in a slot the browser hides, so its accessibility tree omits it and Tab never reaches a control in it. The in-page walk read every child anyway, so it listed controls nobody can reach. On this page:

  ```html
  <main>
    <details>
      <summary>S</summary>
      <a href="/x">Hidden link</a>
      <button>Hidden button</button>
    </details>
    <a href="/y">Visible</a>
  </main>
  ```

  `real-a11y tabs` printed

  ```
  01. link "Hidden link"
  02. button "Hidden button"
  03. link "Visible"
  ```

  and now prints only `01. link "Visible"`, which is where Chromium's Tab goes after the summary.

  What the walk now reads, all checked against Chromium 151's tree and Tab order:

  - **Closed:** a `<details>` without `open` has only its summary: the first `<summary>` child, even after other content. A second summary, the loose text, and a `<details>` nested in the body, summary and all, are left out. The `<details>`' role does not matter, `role="none"` included.
  - **Shadow DOM:** content slotted into a shadow `<details>` is body, since the summary has to be a real child. A light `<summary>` slotted in is not its summary, and a slot inside the shadow `<details>`' own `<summary>` still renders.
  - **Descriptions:** an `aria-describedby` from inside a closed body reaches nobody, so the paragraph it points at stays in the tree as ordinary content instead of vanishing with it.
  - **Live trees:** the body appears when `open` is set, by a click on the summary or by find-in-page, and goes when it is removed.

  Where it shows:

  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` only. Every other view reads Chromium's own tree, which already left the body out.
  - **Snapshots, queries and assertions:** `treeSnapshot`, `outlineSnapshot`, `tabSequenceSnapshot`, the `findByRole` queries, the matchers and the audit assertions no longer see a closed body. A heading, button or link in one drops out of them, so re-record those baselines, and open the `<details>` first in a test that reaches for its content.
  - **Panels:** the tree and the Tab Sequence view in `inspector`, `react` and `storybook-addon` follow the same rule.
  - **Text previews:** a closed `<details>`' `dom.textContent` and `dom.descendantText` hold only what its summary renders.

- d0cb634: A heading, button or link that contains a `<details>` now includes the disclosure's summary in its accessible name, the way Chromium does.

  The DOM extractor treated `<details>` like any other `group` and skipped everything inside it when naming an ancestor. So a GitHub comment header, `user commented • <details><summary>edited by bot</summary>…</details>`, was named "user commented •", while Chromium (and a screen reader) reads "user commented • edited by bot". Now:

  - **A closed `<details>`** contributes its summary (the first `<summary>`) and nothing else, because the rest is hidden until it opens.
  - **An open `<details>`** contributes all of its content.
  - **An explicit `role="group"`** on the `<details>` still blocks it, as it does in Chromium.
  - **A closed `<details role="none">`** no longer leaks its hidden body into the name. It used to, with the words glued together ("SBody").

  Live views (the inspector, the React and Storybook panels, the extension) keep that name current. Editing the summary, or opening and closing the `<details>`, now updates the enclosing heading or button without a full refresh.

  Descriptions built from `aria-describedby` are now whitespace-collapsed like names, so a description no longer carries a doubled space where the walk padded a link or summary.

  **Expect snapshot changes** where a named element contains a `<details>`: its name gains the summary text.

  One remaining difference: a `<details>` with no `<summary>` gets its name from Chromium's built-in, localized "Details" label. That label isn't reproduced here.

- a6d9e15: Stop naming a dialog, image, landmark or text field from its loose text. The DOM producer's last-resort name step took an element's direct text for every role, so `<div role="dialog">Delete this project? <button>Cancel</button></div>` came out as `dialog "Delete this project?"`. Chromium, and the screen reader reading it, give that dialog no name. Because it looked named, `assertDialogsLabeled` / `dialog-labeled`, `image-alt` and `assertNoUnlabeledInteractive` all passed markup that AT announces unnamed.

  Roles only an author can name now skip that step. They are still named by `aria-label`, `aria-labelledby`, `title`, or a host-language source such as a `<legend>` or `<summary>`, and their loose text no longer names them. The roles covered:

  - the dialogs (`dialog`, `alertdialog`) and `img`
  - the landmarks, including `form`, which a name would turn into one
  - `article`, `group`, `figure`, `tabpanel` and the other sectioning roles
  - the composite widgets (`listbox`, `menu`, `toolbar`, `grid`, …)
  - widgets whose text is a value, not a label: a `<textarea>`'s contents, a contenteditable `textbox`, a `combobox`'s selected text, `<progress>` / `<meter>` fallback text

  An authored role now also outranks a tag that is normally named by its content. The Radix Select trigger, `<button role="combobox">Apple</button>`, was `combobox "Apple"` and is now an unnamed `combobox`. So are `<a role="img">` and `<h2 role="tabpanel">`.

  Every one matches what Chromium 151 computes for the same markup.

  Unchanged: paragraphs, list items and the other prose roles, plain containers (so the a11y view keeps the same shape), and live regions (`alert`, `status`, `log`, `timer`, `marquee`), whose text is the announcement and whose name no audit reads.

  - **Snapshots:** a DOM-mode a11y snapshot can lose a name where loose text sat directly inside one of these roles. The common case is `<footer>© 2026 Example Inc.</footer>`, which now snapshots as `contentinfo` instead of `contentinfo "© 2026 Example Inc."`. Re-record those baselines. Text inside a child element, such as a `<p>` in the footer, still shows.
  - **Assertions:** `assertDialogsLabeled`, `assertNoUnlabeledInteractive` and the `image-alt` rule may now fail on pages they used to pass. Each new failure is an element with no accessible name. Fix it with `aria-labelledby` pointing at visible text, or with `aria-label`.
  - **`cli` / `mcp`:** only the tab sequence changes (`real-a11y tabs`, the `get_tab_order` tool), because it is the one view built by the in-page walk. A tab stop such as an unlabeled `<textarea>` now prints as `textbox` instead of `textbox "<its contents>"`. Native trees are untouched.

- dca8553: Treat `role="image"` as the `img` role. ARIA 1.3 adds `image` as a synonym of `img`, and Chromium exposes both as the same image role, never named by its content. The DOM producer kept the raw token, so `<span role="image">🎉</span>` came out as `image "🎉"` while the native producer reported a bare `img`. Nothing downstream recognised `image`: the `image-alt` rule skipped the element, named or not; `listByRole(root, "image")` and a role query for `img` missed it; and `toBeValidA11yTree` reported `"image" is not a valid ARIA role`.

  An authored `role="image"` now extracts as `img`, and is named the way an `img` is: by `aria-label`, `aria-labelledby` or `title`, never by its text. That includes a tag normally named by its content — `<button role="image">🎊</button>` was `image "🎊"` and is now an unnamed `img`, as Chromium computes it.

  - **Snapshots:** a DOM-mode snapshot containing `role="image"` changes from `image "<text>"` to `img`, or `img "<label>"` when it has one. Re-record those baselines.
  - **Assertions:** the `image-alt` rule (`collectFindings`) may now report an unlabeled `role="image"` it used to skip, and `toBeValidA11yTree` reports it as `role "img" requires an accessible name` instead of an invalid role. A labeled one now passes both. Fix a new failure with `aria-label`, or with `aria-labelledby` pointing at visible text.
  - **`cli` / `mcp`:** only the tab sequence changes (`real-a11y tabs`, the `get_tab_order` tool), because it is the one view built by the in-page walk. A focusable `role="image"` now prints as `img` instead of `image "<text>"`. Native trees already reported `img` and are untouched.

- 2aa2c5c: Report a control disabled by its `<fieldset>` as disabled. The DOM producer read a control's `disabled` state from the control's own `disabled` attribute only. In this form, `Save` has no attribute of its own:

  ```html
  <fieldset disabled>
    <legend><button>Unlock</button></legend>
    <button>Save</button>
  </fieldset>
  ```

  HTML and Chromium both treat `Save` as disabled. So a screen reader announces it as unavailable, and the tab sequence already skips it. But its node carried no `a11y.states.disabled`, and a `<button aria-disabled="false">` in the same place was reported as explicitly not disabled. Both now read `disabled: true`.

  The exemption stays as HTML defines it: a control in the fieldset's first `<legend>`, like `Unlock`, is not disabled. That covers every `<button>`, `<input>`, `<select>` and `<textarea>`, including one in a nested fieldset, and each case matches the `disabled` property of Chromium 151's own tree.

  - **Queries:** `findByRole` / `findAllByRole` with `{ disabled: true }` now match these controls.
  - **Tree diffs:** toggling a fieldset's `disabled` now changes the state of every control inside it. `a11yDiff` prints `~ button "Save": a11y.states.disabled (unset) → true` for each one, so a committed diff snapshot around such a toggle gains those lines. Re-record it. `flow().expectChanges` can now assert the change with `changes: ["a11y.states.disabled"]`. A spec that already passed still passes, because it matches changes as a subset.
  - **Panels:** the tree's `disabled` badge in `inspector`, `react` and `storybook-addon` now shows on these controls.
  - **Snapshots:** unchanged. An a11y snapshot prints roles and names, not states.
  - **`cli` / `mcp`:** nothing they print changes. The page walk that ships inside them has the fix, but no output of theirs shows a DOM-produced state.

- 2aa2c5c: Report an option in a disabled `<select>` or `<optgroup>`, and a control inside an `aria-disabled` container, as disabled. The DOM producer read `disabled` from a form control's own state and from the node's own `aria-disabled`, so none of these had one:

  ```html
  <select disabled>
    <option>Red</option>
  </select>
  <select>
    <option disabled>Green</option>
  </select>
  <div role="group" aria-label="Shipping" aria-disabled="true">
    <button>Quote</button>
  </div>
  ```

  Chromium reports `Red`, `Green` and `Quote` as disabled, and a screen reader announces them as unavailable. Their nodes now carry `a11y.states.disabled: true`. Each case matches the `disabled` property of Chromium 151's own tree:

  - **Options** are disabled by their own `disabled`, by their `<optgroup disabled>`, or by their select, including a select disabled by its `<fieldset>`. The optgroup itself stays unmarked, as in Chromium.
  - **Inside a disabled container**, an element inherits the state from the nearest ancestor that is a disabled `button`, `input`, `select` or `textarea`, or that sets `aria-disabled`. An `aria-disabled="false"` on the way stops it. It can't re-enable a disabled control or what that control holds.
  - **Only focusable elements inherit the state**, as CORE-AAM says: a button, a link with an `href`, a field, a `tabindex` element, a native option, or an editing host such as `<div contenteditable>`. A paragraph, a heading or a `<div role="button">` with no `tabindex` inside an `aria-disabled` group stays as it was. So does a link inside an editor, which Chromium won't focus.
  - **A disabled `<fieldset>` passes the state to nothing but its form controls.** The fieldset itself, a `<div role="button" tabindex="0">` or an `<a href>` inside it, and a control in its first `<legend>` all stay enabled.
  - The walk follows the flat tree, so a control in a shadow root, or slotted into one, inherits the state too. An ancestor above the extracted root counts too.

  What this changes for you:

  - **Queries:** `findByRole` / `findAllByRole` with `{ disabled: true }` now match these nodes.
  - **Tree diffs:** toggling a container's `aria-disabled`, or a select's `disabled`, now changes the state of every focusable element or option inside it. `a11yDiff` prints `~ button "Quote": a11y.states.disabled (unset) → true` for each one, so a committed diff snapshot around such a toggle gains those lines. Re-record it. A spec using `flow().expectChanges` that already passed still passes, because it matches changes as a subset.
  - **Panels:** the tree's `disabled` badge in `inspector`, `react` and `storybook-addon` now shows on these nodes.
  - **Snapshots:** unchanged. An a11y snapshot prints roles and names, not states.
  - **`cli` / `mcp`:** nothing they print changes. The page walk that ships inside them has the fix, but no output of theirs shows a DOM-produced state.

  The page walk also no longer hangs on a `<form>` whose control is named `parentElement` or `assignedSlot`. Such a control shadows the form's own property, so a walk up the tree read the form's parent as that control and looped forever. A `<header>` or `<footer>` inside such a form hung the extraction before this change, and every focusable element in one now walks up the same way.

- da7117e: In the native tree, an image, dialog, landmark or form field no longer takes its text as its name. An unlabeled `<span role="img">🎉</span>` is now reported by `image-alt`. It used to pass.

  Chromium names these roles from the author only: `alt`, `aria-label`, `aria-labelledby`, `<label>` or `title`. With none of those, Chromium leaves the name empty and puts the text on a child. The native normalizer then copied that text into the name whenever the element had no other children. So `<span role="img">🎉</span>` printed as `img "🎉"`, and `image-alt` skipped it because it had a name. The same happened to:

  - `<div role="dialog">Unsaved changes</div>`, which printed `dialog "Unsaved changes"` and passed `dialog-labeled`
  - `<div role="listbox"><label>Choose a plan</label></div>`, which printed `listbox "Choose a plan"` and passed `no-unlabeled-interactive`
  - `<svg role="img"><text>Chart</text></svg>`, which printed `img "Chart"`
  - a landmark whose only content is text, like `<footer>© 2026 Acme</footer>` or `<nav>Menu</nav>`

  Each now prints bare (`img`, `dialog`, `listbox`, `contentinfo`), as Chromium names it, and the audit rule reports it. An element whose author did name it keeps that name: `<span role="img" aria-label="Party">🎉</span>` is still `img "Party"`.

  The roles are images, dialogs and alert dialogs, the landmarks (`banner`, `complementary`, `contentinfo`, `form`, `main`, `navigation`, `region`, `search`), and the form fields that `no-unlabeled-interactive` checks and Chromium never names from content (`combobox`, `listbox`, `searchbox`, `slider`, `spinbutton`, `textbox`). A field's typed value no longer reaches its name at this step either; the CLI and MCP already removed it later.

  Other elements still read their text as before. That covers list items, code, paragraphs, alerts, status messages, groups and articles, and controls Chromium names from their content, like a checkbox with its label inside it.

  This affects the native tree only: `real-a11y tree`, `audit` and the other native CLI commands, the MCP tools, and `testing`'s native producer.

  **Expect new findings and snapshot changes.** `audit` reports images, dialogs and fields that were silently passing. Native snapshots of pages with text-only landmarks, dialogs or `role="img"` lose those names.

- ef464bd: In the native tree, a paragraph that mixes plain text with links, code or emphasis now keeps its own text. It used to show up as a bare `paragraph`.

  Chromium puts a paragraph's plain text on its own text children. The native normalizer only read that text when the paragraph had no other children in the tree. So `<p>Read the <a>guide</a> and run <code>seed</code> first.</p>` printed as a bare `paragraph` with its `link` and `code` beneath it. "Read the", "and run" and "first." were lost. Now it prints `paragraph "Read the and run first."`, which is the same line the DOM producer prints. The link's and the code's text stay on their own lines, as before.

  The same fix covers two ways a paragraph's name was cut short:

  - **Inline formatting Chromium flattens** (`<b>`, `<small>`, a plain `<span>`) no longer truncates the name at the first run. `<p>Pure <b>bold</b> text.</p>` read `paragraph "Pure"` and now reads `paragraph "Pure bold text."`.
  - **A `<br>`** reads as a space. `<p>Line one<br>Line two</p>` read `paragraph "Line one"` and now reads `paragraph "Line one Line two"`.

  Besides paragraphs, this applies to the other prose roles: list items, block quotes, description terms and definitions, captions, and inline `code`, `strong`, `em`, `mark`, `del`, `ins`, `sub`, `sup` and `time`. So `<li>Alpha <a>link</a> tail</li>` now reads `listitem "Alpha tail"`.

  Only the element's **own** text is used. Text inside a `<label>`, a `<div>` or a visually hidden `<span>` is never pulled up into the element around it.

  Elements named only by their author still take no name from their text. That covers dialogs, images, landmarks, forms and widgets. `<div role="dialog">Delete this project? <button>Cancel</button></div>` still has no accessible name, so the `dialog-labeled` audit still reports it. The same holds for `<nav>Menu: <a>Home</a></nav>` and a focusable `<header>` with a byline.

  This affects the native tree only: `real-a11y tree` and the other native CLI commands, the MCP tools, and `testing`'s native producer.

  **Expect snapshot changes** in native snapshots of pages with mixed-content paragraphs or list items: those lines gain a name.

- f9c5c41: In the native tree, an indeterminate progress bar and a static separator no longer take their text as their name. `<div role="progressbar">Loading files</div>` printed `progressbar "Loading files"`, and `<div role="separator">Or</div>` printed `separator "Or"`. Both now print bare (`progressbar`, `separator`), as Chromium names them. Text inside a nested element, like `<div role="progressbar"><span>Loading</span></div>`, is covered too.

  ARIA names a progress bar, meter, scrollbar or separator from its author only. The text inside one is fallback for its value, not its name. Chromium leaves them unnamed and reports a value for most of them, which already kept their text out. An indeterminate progress bar and a separator that can't be focused have no value, so their text still became a name. The native normalizer now lists all four roles among those it never names from text, as the DOM producer already did.

  A label the author gave is kept: `<div role="progressbar" aria-label="Upload">` is still `progressbar "Upload"`. No audit rule reads these names, so no finding appears or disappears.

  This affects the native tree only: `real-a11y tree` and the other native CLI commands, the MCP tools, and `testing`'s native producer. `NATIVE_AX_VOCABULARY_VERSION` goes to 7.

  **Expect snapshot changes** on pages with a text-only indeterminate progress bar or a static separator with text: those nodes lose that text as their name.

- 64cf782: In the native tree, what a user typed into a plain `<div contenteditable>` no longer shows up as the name of the item around it. `<li><div contenteditable>…</div></li>` printed `listitem "<everything typed>"`, and a `<div role="note">` around an editor printed `note "<everything typed>"`. Both now print bare, as Chromium names them. A list item with ordinary text, like `<li><div>Alpha</div></li>`, still reads `listitem "Alpha"`.

  Chromium reports an editor's text as its value and again as text inside it. The native normalizer already kept that text out of the name of a text field, and the CLI and MCP removed it from an editor such as `<div role="application" contenteditable>` after normalizing. But a plain `<div contenteditable>` is left out of the tree, and its text was copied into the name of the nearest item that kept it. The normalizer now never takes a name from text inside anything that carries a value, whichever node the name would land on. The step the CLI and MCP ran afterwards is gone, because the normalizer covers it. Their output for `application`, `document`, `log` and contenteditable `<p>` editors is unchanged.

  This affects the native tree only: `real-a11y tree`, `audit` and the other native CLI commands, the MCP tools, and `testing`'s native producer. `NATIVE_AX_VOCABULARY_VERSION` goes to 6.

  **Expect snapshot changes** on pages with a role-less rich-text editor inside a list item, note or similar container: that container loses the typed text as its name.

- 8346959: Count the `<summary>` that toggles a `<details>` as a tab stop. Chromium tabs to it, but the tab sequence never counted one, so every disclosure and FAQ accordion question was missing. On this page:

  ```html
  <details>
    <summary>How long does shipping take?</summary>
    <p>3 to 5 days.</p>
  </details>
  <details>
    <summary>Can I return an item?</summary>
    <p>Within 30 days.</p>
  </details>
  <a href="/contact">Contact us</a>
  ```

  `real-a11y tabs` printed

  ```
  01. link "Contact us"
  ```

  and now prints

  ```
  01. generic "How long does shipping take?"
  02. generic "Can I return an item?"
  03. link "Contact us"
  ```

  Only the first `<summary>` child of a `<details>` is a stop, as in Chromium 151, even with other content before it. A second summary, a summary nested deeper, or one outside any `<details>` stays plain text. A `<fieldset disabled>` does not disable a summary, since it is no form control.

  Where it shows:

  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` only. Every other view reads Chromium's own tree and is unchanged.
  - **Snapshots and assertions:** `tabSequenceSnapshot` and `toHaveTabSequence` gain a stop for each details' summary, and mark one `[focused]` when it has focus. Re-record those baselines.
  - **Panels:** the Tab Sequence view in `inspector`, `react` and `storybook-addon` lists the same stops, and the tree's "focusable" badge shows on the summary.
  - **The DOM a11y tree:** a details' summary used to be dropped from it, since its text names the `<details>`. It now stays as a `generic` child of the `<details>` group, with only its interactive descendants under it, as does any other name source Chromium can focus, such as a `<legend tabindex="0">`. `treeSnapshot` hides generics by default, so its default output is unchanged; with `includeGeneric: true` the summary line appears.
  - **`interaction` facet:** `isFocusable` is `true` for a details' summary.
  - **`role="none"` / `role="presentation"`:** it no longer applies to a details' summary, which is focusable. Chromium ignores it there too.

- f84f589: Fix the tab sequence around rich-text editors. The DOM producer left out every `contenteditable` editor, although each one is a Tab stop, and it listed every link inside an editor, which Chromium won't focus at all. On a message composer, `real-a11y tabs` printed the reset link someone had pasted into the draft, token and all, and never mentioned the composer:

  ```
  01. link "https://x.test/reset?token=abc123"
  02. link "Mention Alice"
  ```

  It now prints the stops Chromium actually tabs through:

  ```
  01. textbox "Message"
  02. link "Mention Alice"
  03. generic
  ```

  What counts as a stop, all checked against Chromium 151:

  - **Editor:** the root of each editable region, its _editing host_, is a stop with no `tabindex` needed. `contenteditable` reads the way HTML defines it: `""`, `true` and `plaintext-only` in any case; `false` opts out; any other value inherits. A `contenteditable` nested inside an editor is part of it, not a second stop.
  - **Link inside an editor:** not a stop, and not focusable at all, unless it has its own `tabindex` or sits in a `contenteditable="false"` island, like the mention chip above. Buttons, inputs and `tabindex` elements inside an editor stay stops.
  - **Name:** an editor is named only by its author (`aria-label`, `aria-labelledby`, `title`), never by what was typed into it. That applies whatever its role, as in Chromium: `<h3 contenteditable>Draft</h3>` is an unnamed `heading`. A role-less `<div contenteditable>` used to be `generic "<its text>"` and is now `generic`. Its text still names another element that points at it with `aria-labelledby`.
  - **Actions:** a role-less editor gets `focus` and `type` actions like a `textbox`. The panel can type into it, and the a11y view keeps it when it holds no text. A link inside an editor loses its `click` and `navigate` actions, because Chromium doesn't follow it, not even on a scripted `click()`. A `role="none"` link there now flattens away instead of staying as a bare `presentation` node.

  Where it shows:

  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` only. Every other view reads Chromium's own tree and is unchanged.
  - **Snapshots and assertions:** `tabSequenceSnapshot` and `toHaveTabSequence` gain each editor and lose links inside one. A DOM-mode a11y snapshot shows a role-less editor as `generic` instead of `generic "<its text>"`. Re-record those baselines.
  - **`interaction` facet:** `isFocusable` is now `true` for an editor and `false` for a link inside one. A `role="presentation"` on either follows the same rule.

- 8346959: Fix which elements the tab sequence counts as stops. It counted every `<a>`, with or without an `href`, every `tabindex` attribute whatever its value, and a control disabled by its `<fieldset>`, although Chromium focuses none of them. It also left out an `aria-disabled` control, which Chromium does tab to. On this page:

  ```html
  <a name="top">Back to top</a>
  <a role="button">Save draft</a>
  <a href="/docs">Docs</a>
  <button aria-disabled="true">Publish</button>
  <fieldset disabled><button>Save</button></fieldset>
  <div tabindex="">Card</div>
  ```

  `real-a11y tabs` printed

  ```
  01. generic "Back to top"
  02. button "Save draft"
  03. link "Docs"
  04. button "Save"
  05. generic "Card"
  ```

  and now prints the two stops Chromium tabs through:

  ```
  01. link "Docs"
  02. button "Publish"
  ```

  The `<a role="button">` is the one that matters. It is a button no keyboard can reach, which is what a tab order is for catching, and it was listed as a stop.

  What counts as a stop, all checked against Chromium 151:

  - **Link:** an `<a>` needs an `href` or a `tabindex`.
  - **Disabled:** a control disabled directly or by a `<fieldset disabled>` is not a stop, unless it sits in that fieldset's first `<legend>`. `aria-disabled` announces a state and leaves focus alone, so its control stays a stop.
  - **`tabindex`:** read the way HTML parses an integer. `""` and `"abc"` are ignored, `"1abc"` is 1 and `"0.5"` is 0. Any negative value takes an element out of the order, not just `-1`.

  Where it shows:

  - **`cli` / `mcp`:** `real-a11y tabs` and `get_tab_order` only. Every other view reads Chromium's own tree and is unchanged.
  - **Snapshots and assertions:** `tabSequenceSnapshot` and `toHaveTabSequence` lose the stops above and gain `aria-disabled` controls. Re-record those baselines.
  - **Panels:** the Tab Sequence view in `inspector`, `react` and `storybook-addon` follows the same rules, and so does the tree's "focusable" badge.
  - **`interaction` facet:** `isFocusable` now says what Chromium says for every node, so it is `false` for an `<a>` without `href`, a disabled control and an element whose `tabindex` is not an integer.
  - **`role="none"` / `role="presentation"`:** it gives way on a focusable element, and focusable now means the same thing here. So the role now applies to a control in a disabled fieldset, and no longer applies to an element with `tabindex="1abc"`. A DOM-mode a11y snapshot can change for either.

## 0.1.0-beta.16

### Minor Changes

- 69a9f90: Reject input that isn't a tree, instead of reporting it as a clean page.

  Every entry point that accepts `Element | ExtractionResult` resolved the second
  branch with an unchecked cast, so anything that wasn't an `Element` — a number,
  a string, `{}`, a `Date` — became an empty tree. The rules then found nothing
  and the assertion **passed**:

  ```js
  assertNoUnlabeledInteractive(42); // passed silently
  collectFindings(42); // 2 findings, about the number
  assertLandmarkStructure(42); // threw "Missing <main>" — about the number
  auditSnapshot(42); // ""  ← committed, this is a permanently green test
  ```

  The matcher layer already guarded this (`expected a DOM Element, received
number`); the `assert*`, `collectFindings`, `listByRole` and `serialize*`
  layers did not. They now throw a `TypeError` naming the function called and the
  type received:

  ```
  assertNoUnlabeledInteractive: expected a DOM Element or an extracted a11y tree, received number
  ```

  It is a `TypeError`, never an `A11yAssertionError` — code catching the latter is
  handling "this page has issues", and a wrong argument is not that. The message
  names the received **type** and never its value, since what lands there by
  mistake is often page text or a token.

  Unknown rule ids are rejected the same way. `A11yRule` protects a TypeScript
  caller writing a literal, but a list built from a config file, a CLI flag or
  plain JavaScript reached the runtime unchecked, matched no rules, and passed
  having checked nothing — a typo silently deleted the check:

  ```js
  assertRules(page, ["landmark_structure"]); // passed; the real id is landmark-structure
  // now: unknown rule "landmark_structure". Known rules: no-unlabeled-interactive, …
  ```

  `formatFindings([])` now reads `No accessibility issues found.` rather than
  `Found 0 accessibility issues:` with nothing under it.

  **Breaking change.** A call that previously passed can now throw. In every case
  the call was already not testing anything — a suite that goes red here was
  green while asserting nothing — but it is a behaviour change and can surface as
  a newly failing test. Genuine inputs are unaffected: a DOM `Element` and a real
  `ExtractionResult` (including a native tree from CDP) behave exactly as before.
  The tree check is structural rather than `instanceof`, so a tree that crossed a
  realm — an iframe, a worker, a second bundled copy of the engine — still passes.

- 5b58757: Add `label-title-only`, an axe-aligned warning for form controls whose only label is `title` or `aria-describedby`.

  `no-unlabeled-interactive` still fails only on an empty accessible name — glyph buttons and `title=` on a `<button>` pass, matching axe `button-name`. Placeholder-only inputs are out of scope for the new rule, matching axe. The new id is selectable via `collectFindings` / `--rules` / `audit_page`; `assertNoUnlabeledInteractive` is unchanged.

- 562d600: Make every matcher type augmentation opt-in, adding `./matchers/jest` and `./matchers/jest-globals`

  `@real-a11y-dev/testing/matchers` shipped an unconditional
  `declare global { namespace jest }`. Jest consumers got the matcher types for
  free — and Vitest consumers got them whether they wanted them or not, because
  Vitest's `Assertion` extends `JestAssertion`, which extends `jest.Matchers`. So
  a Vitest project that imported `./matchers` and `./matchers/vitest`, as the docs
  instruct, declared every matcher name twice from two augmentations TypeScript
  could not prove identical:

  ```
  error TS2320: Interface 'Assertion<T>' cannot simultaneously extend types
  'JestAssertion<T>' and 'A11yMatchers<T>'.
  ```

  One error per matcher, reported against a file inside `node_modules`. Two
  things kept it quiet: it needs `skipLibCheck: false`, and it needs TypeScript 7
  — 5.x does not report it on the same project and the same package.

  The underlying cause was a type-parameter mix-up in the Vitest entry, which is
  fixed too: `A11yMatchers`' parameter is the matcher's RETURN type, and the entry
  was passing it the SUBJECT type, so the matchers were declared returning
  `HTMLElement` on our side and `void` on Vitest's, which inherits
  `jest.Matchers<void, T>`. "Not identical" was a correct diagnosis. They agree on
  `void` now — matching what both runners say about their own matchers — so
  loading more than one entry is redundant rather than an error.

  Jest's augmentation now lives in its own entry, mirroring `./matchers/vitest`.
  There are two, because Jest has two `expect`s with separate type surfaces:

  - **`./matchers/jest`** — the global `expect`, typed by `@types/jest`
  - **`./matchers/jest-globals`** — `import { expect } from "@jest/globals"`,
    typed by `@jest/expect`. The old unconditional global never covered this
    shape at all, so this half is a gap closed rather than one opened

  None of the three ships runtime code; `registerA11yMatchers(expect)` is still
  what installs the matchers.

  ## Breaking change

  **Anyone whose matcher types came from the free global must add one import** —
  alongside the `registerA11yMatchers` call in their setup file:

  ```ts
  import { registerA11yMatchers } from "@real-a11y-dev/testing/matchers";
  import "@real-a11y-dev/testing/matchers/jest"; // ← add this
  // …or "…/matchers/jest-globals" if you import `expect` from "@jest/globals"
  // …or "…/matchers/vitest" on Vitest

  registerA11yMatchers(expect);
  ```

  That is every Jest + TypeScript user, and also **Vitest users who never
  imported `./matchers/vitest`** — the removed jest global reached Vitest's
  `Assertion` through `JestAssertion`, so those projects type-checked without it
  and will now report `TS2339` on each matcher. Vitest setups that already carry
  the documented `./matchers/vitest` line need no change and lose the TS2320
  errors.

  In every case the matchers still RUN — registration is unchanged and no
  behaviour moved. Only the types are affected.

  One more type-level change, which no call site should notice: matchers typed
  through `./matchers/vitest` now return `void` rather than the subject type.

- fdaf6d6: Rename the tree-string helper to `treeSnapshot` and the boxed matcher helper to `boxedTreeSnapshot`.

  `auditSnapshot` was a leftover name from before the tree / findings split — it serializes the semantic tree, not an audit. `a11ySnapshot` named the boxed `toMatchSnapshot()` wrapper after the product concept, colliding with that family. The three string views are now `treeSnapshot` / `outlineSnapshot` / `tabSequenceSnapshot`, matching the CLI (`tree` / `outline` / `tabs`). The Playwright handle method and `TreeSnapshotOptions` follow. The in-page bundle export is `treeSnapshot` too.

  **Breaking change.** `auditSnapshot`, `a11ySnapshot`, and `AuditSnapshotOptions` are removed (beta). `a11ySnapshotSerializer` is unchanged — it also renders `a11yDiff` boxes.

  **Migration.** `auditSnapshot(root)` → `treeSnapshot(root)`; `sn.auditSnapshot()` → `sn.treeSnapshot()`; `a11ySnapshot(root)` from `/matchers` → `boxedTreeSnapshot(root)`.

- 19e0fe8: Stop reporting native HTML as broken ARIA — and let authored ARIA actually be
  satisfied.

  `toBeValidA11yTree()` judged every node by the rules for an authored role.
  `aria-query` genuinely marks `aria-checked` required on checkbox,
  `aria-expanded` + `aria-controls` on combobox and `aria-selected` on option —
  correct when someone wrote `role="combobox"` on a `<div>`, because nothing else
  supplies them. Applied to a `<select>` it produced six violations on markup
  that is not merely valid but preferable, including `option` nested inside
  `combobox`, which is exactly how a `<select>` is built.

  The discriminator is **"does the user agent supply this state?"**, not "did
  somebody type a `role=` attribute". Those diverge on ordinary markup:

  - `<select role="combobox">` is redundant, changes nothing about the browser,
    and design systems produce it by spreading `role` through props.
  - `<input type="checkbox" role="switch">` is the ARIA-APG canonical switch,
    where the role is neither redundant nor deletable — and checkedness is still
    UA-supplied.

  `ValidatedNode` gains `uaSuppliedAttrs` (per-attribute, since an element can
  supply one state and still owe another) governing required attributes, and
  `implicitRole` governing structure. Both are optional and absent fails
  **closed**, so an adapter that cannot inspect the element keeps reporting rather
  than silently disabling the rule.

  Three fixes make authored ARIA satisfiable at all — previously it could not go
  green no matter what the author wrote:

  - Required attributes are now read from the element's recorded attributes when
    the extracted state map doesn't carry them. `aria-controls` and
    `aria-valuenow` live in neither `A11yInfo.states` (a fixed 10-entry set) nor
    `properties` (`{level, captions}`), so a correct authored combobox or slider
    reported a violation with no remedy available.
  - `aria-valuenow` / `aria-valuemin` / `aria-valuemax` are now recorded, for the
    same reason — nothing else carried them.
  - A **`false`** value counts as present, not missing. `aria-expanded="false"` is
    a collapsed combobox and `aria-checked="false"` an unchecked box: the ordinary
    states, and previously unsatisfiable.

  Two more from the same class:

  - **Engine vocabulary is no longer reported as an invalid ARIA role.** A
    `<video controls>` extracts as `video`, which is not in the ARIA role set, and
    the check returned early — so no other rule ran on the node either and a page
    containing a `<video>` could not use the matcher at all. Only an _authored_
    role can be invalid ARIA.
  - **An exempt native pair no longer ends the ancestor walk.** In
    `<div role="button"><select><option>`, the option is legitimately inside its
    select and illegitimately inside the button, which was never tested.

  Real problems are still caught: an unnamed `<select>`, an unnamed `<table>`, a
  link nested inside a button, an authored bogus role, and any hand-built role
  that omits a state no user agent supplies.

  The patch bumps are the three packages that bundle `core`'s **DOM** producer,
  which is what `KEY_ATTRIBUTES` feeds. `cli` and `mcp` build their trees with the
  native producer, which keeps its own attribute allowlist, so they are untouched.

### Patch Changes

- 56d5eb2: `--version` and browser commands now resolve Playwright the same way (`createRequire`, which sees `NODE_PATH` and a sibling global). `npm i -g playwright` unblocks a global CLI; `--version` no longer prints a version while `audit` cannot load the driver. The missing-Playwright hint names `npm i -g playwright` when the CLI is not in the current project's `node_modules`.
- e24f436: Never widen extraction away from a root that isn't in the document.

  Extraction widens to the whole document when a portal-mounted overlay sits
  outside the root — so a React-portalled menu joins the tree with its trigger.
  For an **attached** root that is loss-free: the document contains it, so
  widening only adds.

  For a root the document does **not** contain it is not. The document is then a
  disjoint tree, so the caller's own subtree disappeared and the audit described
  markup they never passed. That covers two shapes: a detached root, and a root
  inside a **shadow root** — `isConnected` is shadow-including while the walk
  reads light-DOM `children`, so a web component audited at its shadow subtree
  lost all of its content to any light-DOM toast.

  ```js
  document.body.innerHTML = '<p role="status">4 tickets</p>';
  const root = document.createElement("div");
  root.innerHTML = "<button>Save</button>";

  auditSnapshot(root); // → 'status "4 tickets"' — the button is absent
  collectFindings(root); // → []  ← reads as a clean component
  ```

  That last line is the damage: an audit that reports nothing because it ran
  against somebody else's DOM. Detached roots are ordinary — a jsdom fixture
  built with `createElement`, or a component inspected before mount.

  Both widening paths are fixed, not just the portal one: the modal path never
  looked at the root at all, so an open dialog anywhere in the document hijacked
  a detached or shadow-rooted root just as readily, and it runs first. A modal
  still scopes **exclusively** over a root the document contains, including a
  sibling one — content behind a modal is inert to AT, and that is deliberate.

  An **ancestor** live region is no longer treated as a portal either. "Outside
  the root" was accepting anything above it too, so the route announcer that
  Next.js, Remix and React Router wrap around the whole app matched on every
  extraction — pivoting every component root on the page permanently, not just
  while a toast was up.

  Three narrower corrections in the same check:

  - **`aria-live` is an allowlist.** It matched the attribute's _presence_, and
    component kits ship exactly that shell — a permanent body-level announcer
    with updates switched off until needed. `polite`/`assertive` pivot; `off`
    does not; anything absent, empty or invalid falls through to the role's
    implicit politeness, per ARIA. `!== "off"` was a denylist, so `none`,
    `false`, `0` and a typo'd `polit` — the hand-written spellings of "switched
    off" — all pivoted. An explicit value also beats a role's implicit
    politeness, so `<div role="status" aria-live="off">` is inert too.
  - **A `role` token list is read as a list**, and case is **not** folded. The
    selector matched `role` exactly, so `role="status announcer"` was invisible;
    it now decides on the first token, the same parse `getImplicitRole` uses, so
    the pivot and the extracted tree always agree about what an element is.
    Folding made `<div role="MENU" aria-live="off">` an overlay — it matched the
    container check before the `off` check — giving one element opposite scoping
    depending on an unrelated attribute.
  - **The rule lives in one place now.** The same selector existed as a
    hand-copied string in three files; the fix landing in one of them meant a
    `role="status announcer"` toast pivoted a one-shot `auditSnapshot` while
    never waking the inspector, the extension or a live MCP session — the same
    DOM producing two different trees depending on which path ran.

  Unchanged: an attached root still widens for a genuine portal, and still scopes
  exclusively to an open modal. The remaining sharp edge — an _ordinary_ in-page
  live region widening an attached root, since "outside the root" cannot tell it
  from a portal — is now documented under Troubleshooting rather than silent.

- 2c525d7: fix: name tables from `<caption>`, refuse dispatch on a disconnected node, and stop `expectTree` dumping both full trees.

  A `<table>` with a `<caption>` was extracted as unnamed, which is wrong per HTML-AAM and reported as an ARIA violation. The caption now supplies the name when it is visible and non-empty; a hidden or empty caption falls through (so `title` can still win); and when `aria-label` / `aria-labelledby` already names the table, the caption's words stay in the tree instead of being deleted. The live extractor learns the same owner→child edges for `fieldset`/`legend` and `details`/`summary`, so a caption edit no longer leaves a stale table name.

  `dispatch` now fails when the resolved element is disconnected — replacing `document.body.innerHTML` used to leave a detached node that still accepted events and returned `{ success: true }`.

  `flow.expectTree` (and the string form of `expectChanges`) keep the first-difference pointer and drop the two full-tree dumps that followed it.

- d687614: Document a quick-start that actually reaches a passing test.

  The install line was `npm install -D @real-a11y-dev/testing` and stopped there.
  That package brings no test runner and no DOM, so following the docs from an
  empty directory got you a dependency and no way to run anything — the two
  load-bearing pieces, a runner plus `jsdom`, and `environment: "jsdom"` in the
  config, were stated nowhere. The first example then used
  `@testing-library/react` without saying it was optional, making the smallest
  working setup look much heavier than it is.

  The README (and `real-a11y.dev/packages/testing`) now carry a two-file
  walkthrough — config plus one test, no framework — that goes from `npm init` to
  a green run, with the exact tree it prints. Verified by following it literally
  in a fresh project rather than from memory.

  Also corrected: the Jest path needs `testEnvironment: "jsdom"`, and Jest does
  not parse TypeScript on its own — a `.ts` test dies in the Babel parser until
  `ts-jest` or `babel-jest` is added, so the transform-free quick-start is a `.js`
  test. That is the kind of omission this change exists to remove, so it is
  spelled out rather than implied.

  A patch release so the corrected README reaches npm, which is where most people
  meet this package first.

## 0.1.0-beta.15

### Minor Changes

- 1e64037: Stop publishing `@real-a11y-dev/core`; the extraction engine is internal now.

  It was the first package on npm and it is the last to go internal. Nobody installs an extraction engine on purpose — they install a matcher, a panel, a command, or a server, and the engine arrives inside it. Every published package already bundled it in practice; this makes that official. With it, the published set is **six packages**, down from thirteen.

  **Nothing changes for you unless you imported `@real-a11y-dev/core` directly.** It moves to `devDependencies` and is bundled into all six, so they install fewer packages, not more — and each carries the exact engine version it was tested against, which is what `noExternal` already gave you unofficially.

  If you did import it directly (last published `0.1.0-beta.13`), 19 of its 69 names keep a published home:

  - `@real-a11y-dev/testing` re-exports the query and diff vocabulary — `findByRole`, `findAllByRole`, `diffTrees`, `getOutline`, `getTabSequence`, `linearize`, `ROLE_FILTER_GROUPS` — with `SemanticNode`, `ExtractionResult`, `TreeDiff`, `NodeChange`, `OutlineEntry`, `RoleFilter`, `FindByRoleOptions`, `ActionType` and `ActionResult`.
  - `@real-a11y-dev/react` and `@real-a11y-dev/inspector` re-export the node, action and config types their own signatures name: `SemanticNode`, `ExtractionResult`, `TreeViewMode`, `ActionRequest`, `ActionResult`, plus `SemanticNavigatorConfig` on the inspector.

  **The other 50 have no drop-in, and two of them are a real capability leaving: `extractA11yTree` and `extractDomTree`.** Building your own published tooling directly on the engine was a documented path in the getting-started guide, and it is not one any more. The replacement is a surface that carries the engine rather than an import: `real-a11y` for the shell and CI (`--format json`, `-o`), the MCP tools for an agent, `attach(page)` from `@real-a11y-dev/testing/playwright` for a Playwright suite, or `createInspector` / `<SemanticNavigator />` for a UI. Also gone without replacement: the live machinery (`LiveTreeExtractor`, `DomObserver`, `FocusManager`, `ActionDispatcher`, `createPicker`) and the native-AX vocabulary.

  Two consumers changed shape rather than just moving a dependency line. `react` externalized `core` and now bundles it, and `storybook-addon`'s `index` entry listed it under `external` — correct while core was published, wrong the moment it wasn't, since npm cannot resolve a private package in the JS or in the types. Both entries genuinely need it: `react`'s `index.ts` re-exports core types and `useActiveModal` imports the _value_ `findByRole`, and `storybook-addon`'s `TreeMode` **is** core's `TreeViewMode`.

  `inspector` had a latent version of the same gap — `noExternal` without the matching `dts.resolve` — which was harmless only because core was still published. Both halves are now paired everywhere.

### Patch Changes

- e5ea95a: Share the node-id registry and the element reference map across every copy of the engine in a realm.

  Both were plain module-scope state — `const elementRefs = new ElementRefMap()` and a `let counter` beside a `WeakMap<Node, string>`. That is correct while exactly one copy of the engine is loaded, and only then.

  More than one copy is the normal case. `@real-a11y-dev/inspector` already bundles the engine rather than importing it, and the same is true of the extension; anything that bundles it gets a private registry. When a node crosses that boundary the ids stop meaning the same thing: `dispatch()` in `@real-a11y-dev/testing` turns a node id back into a live `Element` through the ref map, so an extraction recorded in one copy is invisible to an action performed by another. The lookup misses, `dispatch` returns without doing anything, and nothing reports an error — a Radix slider stepped with `dispatch(slider, "decrement")` simply stays at 50. The id counter has the matching failure: two copies both start at zero and both hand out `sn-0`, for different nodes.

  Both now live in a realm-wide registry keyed by `Symbol.for()`, so every copy in the realm resolves the same object. Realm rather than process is the right scope — an iframe or a worker gets its own, which matches the DOM it describes, since `Element` identity does not cross those either.

  > **Retargeted when `core` went private.** This entry named `core` itself while
  > the engine was still published, and dependents would have cascaded from its
  > bump. A private package has no version to cascade from, so the consumers are
  > named directly — all six, because every published package bundles the engine
  > and the fix has to reach every tarball. Left as it was, it would also have
  > mixed an ignored package with non-ignored ones and thrown at
  > `changeset version`, breaking the release cut.

  No API change: `getElementRefs()`, `getNodeId()` and `resetIdCounter()` keep their signatures and their behaviour, including `resetIdCounter()` resetting only the counter and deliberately keeping the node→id map.

## 0.1.0-beta.14

### Minor Changes

- 680efd2: Stop publishing `@real-a11y-dev/browser`; it is internal now.

  The Playwright-backed `BrowserSession` was on npm as a way to script audits without an MCP client. That job is the CLI's: `real-a11y audit --format json -o report.json`, `--session` for multi-step flows across commands, the `click` / `focus` / `type` / `interact` verbs, and `diff` for CI. The `browser` package was the seam that made those possible, not a thing anyone adopted on purpose.

  **Nothing changes for you unless you imported it directly.** It moves to `devDependencies` and is bundled into `cli`, `mcp` and `testing`, so those install fewer packages, not more.

  If you did import it directly (last published `0.1.0-beta.13`): `@real-a11y-dev/mcp` re-exports `BrowserSession` along with `A11ySession`, `BrowserSessionOptions`, `PageSnapshot` and `SnapshotOptions`, so the types behind the `SessionManager` contract stay reachable. What is gone is a package you can install to obtain a session — the CLI is the supported route for driving a browser, and `@real-a11y-dev/testing/playwright`'s `attach()` remains public if you bring your own Playwright `Page`.

  **The injected page-bundle is now inlined as source text rather than read from disk.** It used to be located by `new URL("./page-bundle.iife.global.js", import.meta.url)`, which is correct only while `browser` sits beside its own `dist/`. Bundled into a consumer, that resolves inside the consumer's dist where the file is not — so every `attach()` and page open would have failed at runtime, silently, because nothing type-checks a path and `verify` does not run the e2e suites. A lazy, cached `pageBundleSource()` replaces `PAGE_BUNDLE_PATH`; the bundle is embedded once per carrier by a build-time `define`, so a built artifact never touches the filesystem; running from source reads once and caches.

  `@real-a11y-dev/testing` also tightens its optional `playwright` peer from `*` to `>=1.49.0 <2`. That range was `browser`'s, inherited transitively while it was a real dependency; moving it to `devDependencies` dropped it out of testing's published graph, so it is restated directly. If you had `playwright` below 1.49 alongside `testing`, you will now see a peer warning that was always warranted.

  > **Release note.** In prerelease mode the nine retargeted changesets are already
  > consumed, so they surface at `changeset pre exit` rather than at the next beta.
  > This entry is the one that moves a version now.

## 0.1.0-beta.13

### Minor Changes

- f54f398: Stop publishing `@real-a11y-dev/audit`, `@real-a11y-dev/serialize` and `@real-a11y-dev/snapshot`; they are internal now.

  They were on npm because the workspace grew that way, not because anyone chose them as products. None had a documentation page, and nothing on the website recommended installing one. Together they were 95 of the 295 modelled exported symbols.

  **Nothing changes for you unless you imported one directly.** They move from `dependencies` to `devDependencies` and are bundled into the packages that use them, so `browser`, `cli`, `mcp` and `testing` install fewer packages, not more.

  If you did import one directly:

  - `@real-a11y-dev/audit` (last published `0.1.0-beta.12`) → `@real-a11y-dev/testing` re-exports `Finding`, `A11yRule`, `ALL_RULES`, `collectFindings` and the `assert*` primitives. That is the only published home for them — `mcp` names `Finding` in its own signatures but does not re-export it.
  - `@real-a11y-dev/serialize` (last published `0.1.0-beta.12`) → `@real-a11y-dev/testing` re-exports `extract`, `SerializeOptions`, and the `auditSnapshot` / `outlineSnapshot` / `tabSequenceSnapshot` serializers.
  - `@real-a11y-dev/snapshot` (last published `0.1.0-beta.12`) → **there is no drop-in replacement.** The snapshot engine — fingerprints, the diffable `a11y-snapshot.json`, baselines — is now reachable only through the `real-a11y` CLI. `real-a11y snapshot` and `real-a11y diff` take `--format json` and write with `-o`, which is the supported way to drive it from a script or CI. `@real-a11y-dev/mcp` exposes the same engine as MCP tools.

  Every consumer pairs `noExternal` with `dts.resolve`, so no shipped `.d.ts` names a package npm cannot resolve — `surface:check` fails if that regresses, and the packed tarballs were checked directly.

### Patch Changes

- Updated dependencies [f54f398]
- Updated dependencies [80d2b02]
  - @real-a11y-dev/browser@0.1.0-beta.13
  - @real-a11y-dev/core@0.1.0-beta.13

## 0.1.0-beta.12

### Minor Changes

- 4eff732: Stop publishing `@real-a11y-dev/validate` and `@real-a11y-dev/semantic-navigator-ui`; they are internal now.

  Neither was ever a package anyone was told to install. Nothing on the website recommended either one — the only `npm install` lines for them were in their own READMEs — and no published `.d.ts` referenced their types. `semantic-navigator-ui` was already bundled by every consumer that uses it (`inspector` doesn't even declare it as a dependency), so for that one this mostly writes down what the build already did.

  **Nothing changes for you unless you imported one directly.** They move from `dependencies` to `devDependencies` and are bundled into the packages that use them, so `@real-a11y-dev/testing` and `@real-a11y-dev/storybook-addon` now install _fewer_ packages, not more. The trade is real, though: those packages come off your install, and ~218 KB goes into `@real-a11y-dev/testing`'s `matchers` entry, which now carries `aria-query`'s role tables inline — ~15x raw, 4.8x gzipped. Nothing had been measuring that: the only `testing` entry in `.size-limit.json` pointed at `dist/index.js`, which never imported `validate`, so `pnpm size` stayed green by construction rather than by measurement. This adds a budget for `dist/matchers.js` so the number that actually moved is governed. If your suite also uses `@testing-library/dom`, you already had two copies of `aria-query` on disk (it pins `5.3.0`; `validate` asked for `^5.3.2`) — what changes is that the second copy is now frozen inside our entry, past the module boundary, where an `overrides`/`resolutions` pin can no longer collapse them.

  If you did import one directly:

  - `@real-a11y-dev/validate` (last published `0.1.0-beta.7`) → its rules reach you through `@real-a11y-dev/testing`'s `toBeValidA11yTree` matcher. The role-metadata helpers it also exported (`roleMeta`, `isValidRole`, `attributesForRole`, `requiredOwnedRoles`, …) have no published replacement — open an issue if you were using them directly.
  - `@real-a11y-dev/semantic-navigator-ui` (last published `0.1.0-beta.11`) → use `@real-a11y-dev/inspector`, `@real-a11y-dev/react`, or `@real-a11y-dev/storybook-addon`, each of which bundles the components.

  No shipped `.d.ts` names a package npm cannot resolve. Neither consumer's public surface exposes a private type today, so nothing needs inlining yet; `dts.resolve` is configured on both so it stays that way if one ever does, and `surface:check` fails if that regresses.

- a4cfac8: Tab-order serialization is now number-free by default; numbering moves to a render-time step.

  `serializeTabSequence` used to render `01. link "Home"` / `02. button "Go"`. Inserting one focusable element near the top of the page renumbered every following line, so a committed snapshot's diff — and the reviewable unified-diff hunk of `real-a11y diff` — churned the whole view instead of showing the one inserted stop. Line order already conveys the sequence, so the serialized form is now just `link "Home"` / `button "Go"`: the canonical, diff-stable output you store and compare.

  For a human- or agent-read listing where an explicit "stop 7" helps, a new `numberTabStops(tabs)` export re-adds the `NN. ` prefix at **render time** (never stored):

  ```ts
  import {
    serializeTabSequence,
    numberTabStops,
  } from "@real-a11y-dev/serialize";
  numberTabStops(serializeTabSequence(root)); // 01. link "Home"  02. button "Go"
  ```

  Numbering is applied where output is read, not diffed: the CLI `tabs` terminal view, the MCP `get_tab_order` and `inspect_page` tools, and the extension's Markdown export (which stays numbered, matching its on-screen panel). It is absent where output is committed or diffed: `tabSequenceSnapshot()` in `@real-a11y-dev/testing`, the CLI `snapshot`/`inspect` artifacts and JSON, and the browser audit's `tabOrder`. (Also fixes an MCP snapshot summary that reported "0 tab stops" once lines were unnumbered.)

  **Breaking change.** Any committed snapshot of a tab sequence (vitest/jest `toMatchSnapshot`, an inline snapshot, or a golden file / CI artifact) will differ by the removed `NN. ` prefix on every line.

  **Migration.** Either re-generate the affected snapshots (`vitest -u`, `jest -u`, or re-capture the golden file), or wrap the value for display: `numberTabStops(tabSequenceSnapshot(root))`.

  Structural diffing tolerates the transition: `real-a11y diff` still strips leading `NN. ` numbers before comparing, so a base captured by an older numbered tool version diffs cleanly in findings, the multiset view, and the plain-language statements. The one exception is the tabs **hunk** view — a legacy numbered base shows a one-time full rewrite there until it is re-captured. That output is advisory and never gates.

### Patch Changes

- Updated dependencies [37f5859]
- Updated dependencies [37f5859]
- Updated dependencies [4e3c10a]
- Updated dependencies [b2ccee0]
- Updated dependencies [37f5859]
- Updated dependencies [bbbcb04]
- Updated dependencies [823d1cc]
- Updated dependencies [e4e9c89]
- Updated dependencies [cd20458]
- Updated dependencies [229c5ac]
- Updated dependencies [c15960d]
- Updated dependencies [135ccc3]
- Updated dependencies [6785622]
- Updated dependencies [43f085c]
- Updated dependencies [4aa1036]
- Updated dependencies [b304069]
- Updated dependencies [2f2ab7b]
- Updated dependencies [0a41085]
- Updated dependencies [1ef740a]
- Updated dependencies [3b4967b]
- Updated dependencies [4d982ce]
- Updated dependencies [a4cfac8]
- Updated dependencies [3ab20f2]
  - @real-a11y-dev/browser@0.1.0-beta.12
  - @real-a11y-dev/core@0.1.0-beta.12
  - @real-a11y-dev/audit@0.1.0-beta.12
  - @real-a11y-dev/serialize@0.1.0-beta.12

## 0.1.0-beta.11

### Minor Changes

- 1d0eef0: Add a11y **contract verification** — assert that a tree satisfies an authored contract instead of snapshotting the whole thing.

  A contract is a partial tree in the same `role "name" (level N)` grammar the snapshots use. `@real-a11y-dev/testing` gains a `toMatchA11yContract(contract, { strict? })` matcher (the `toMatchObject` of a11y trees): containment by default with ancestor semantics — every contract node must appear, in order, nested under its parent's match, but **extra nodes in the implementation are allowed**, so a contract survives cosmetic churn and fails only on a structural regression (a `<button>` shipped as a `<div>`, a demoted heading, a field that lost its label). Received may be a DOM Element or an already-serialized string, so a committed snapshot artifact can be checked too; names fold typographic punctuation; `strict: true` switches to exact equality. Failures pinpoint the first missing node and why.

  `@real-a11y-dev/serialize` exports `foldTypography` — the accessible-name typography normalizer (curly quotes, ellipsis, dashes, NBSP, NFC), used by the testing package's name matchers at comparison time. Serialized output itself is never folded; it stays faithful to what assistive tech announces.

- 7a9b870: `diff` now shows structural drift as a **real unified diff** — context lines, order, and indentation, like a PR file diff — so a reviewer can see _where_ in the tree a change happened, not just a bare list of added/removed lines. Shown in full by default:

  ````text
  #### home
  ```diff
  @@ -3,7 +3,8 @@
       link "About"
  -    button "Toggle theme"
  +    button "Switch to dark mode"
     main
  +    complementary "Semantic Navigator"
  ```
  ````

  Add **`--explain`** for an opt-in plain-language summary on top — statements a non-expert can act on. The default stays **neutral** (findings + the unified diff, both facts); `--explain` is the interpretive layer (pairing heuristics, cross-view inference), so the default never makes a claim the diff can't back up:

  ```text
  · Heading level changed: "Setup" h2 → h3
  · Keyboard tab stop added: link "Skip" (now stop 2 of 14)
  ```

  The taxonomy covers what assistive-tech users feel: landmarks added/removed/renamed (removing `main` calls out broken skip-links), heading level changes and renames, keyboard tab stops added/removed with their position — including the dangerous variant where the element is **still on the page but no longer keyboard-focusable** — interactive elements outside the tab order, and **pure reorders** of the tab order or heading outline. Anything unrecognized degrades to one honest `Other content changed` rollup — never silence. Rename/level pairings are count-aware and strictly 1:1; ambiguity degrades to add/remove, so the summary never guesses.

  New flags for CI comments (default: full):

  - **`--max-lines <n>`** — cap each page's structural diff to _n_ lines, then `… N more`.
  - **`--max-pages <n>`** — detail the first _n_ changed routes; list the rest.
  - **`--ignore-view-line <regex>`** (repeatable) — drop volatile lines (a "last updated" timestamp, a build hash) before diffing.

  Where it lands:

  - **pretty** — a colored unified diff per changed page; `--explain` adds the `· <statement>` lines; a one-line `--explain` hint otherwise.
  - **md** — a route index (`Pages with a11y changes (N): …`), findings, then (under `--explain`) statements, then the color-coded ` ```diff ` hunks — inline, not in `<details>`, so PR-notification emails keep the green/red. The header names the drift (`… · structure changed on N page(s)`) so a findings-clean-but-structure-moved diff doesn't read as an all-zero "nothing changed".
  - **json** — additive `pages[].structural: [{ kind, view, message, … }]` and `pages[].structuralDiff` (a boolean: does the unified diff have any hunk — the honest "structure changed" signal, since `structural` misses a pure tree reorder), always present regardless of the flags (machine surface); `schemaVersion` stays 1, `pages[].views` untouched.

  The a11y-diff workflow prints the **full uncapped diff to the job log** and posts a capped comment (`--max-pages 5 --max-lines 20`) that links back to it, so the complete diff is always one click away.

  Structural output is advisory by construction: the exit gate never reads it.

  `@real-a11y-dev/testing` newly exports the `INTERACTIVE_ROLES` set and re-exports `ROLE_FILTER_GROUPS` from `@real-a11y-dev/core`, so the CLI's structural summary shares one source of truth for role classification.

- 7d8324d: Stop two ways a test suite could pass while lying to you.

  **Matchers no longer go silent on a wrong-typed value.** The `instanceof Element` guards returned `{ pass: false }`, which is exactly what `.not` inverts — so `expect(container.firstChild).not.toHaveNoUnlabeledInteractive()` reported success without running the audit at all whenever `firstChild` was `null`. The guards now throw (as jest-dom does), which fails in both directions. Covers `toHaveTabSequence`, `toBeValidA11yTree`, `toMatchA11yContract`, and every assertion matcher.

  **A `flow()` chain now executes exactly once.** `then()` called `run()` on every resolution and `run()` replays the whole step array, so `await chain` twice — or `Promise.all([chain, chain])`, or a stray double-await — re-dispatched every prior action: a second click on "Delete", a second form submit, corrupting the state under test. The run is memoized, and adding steps after the chain has been awaited now throws rather than silently doing nothing.

  **Breaking change:** both fixes can turn a currently-green test red.

  _Migration:_ a failure like `expected a DOM Element, received null` means that assertion was never actually running — pass a real element (the classic case is `container.firstChild` where you meant `container`). A failure like `cannot add steps after the chain has been awaited` means steps were being appended to an already-awaited chain; start a new `flow()` for those interactions. No change is needed for matchers given real elements, or for chains awaited once.

- a12e7f2: Make the Playwright adapter work on CSP-protected pages and stop it silently auditing the wrong subtree. `attach()` injected the page bundle with `page.addScriptTag({ content })`, which appends an inline `<script>` — blocked outright by any page whose CSP `script-src` omits `'unsafe-inline'`, i.e. exactly the production-like deployments this adapter exists to audit, and the resulting error never mentioned CSP. The bundle is now injected by evaluating its source, which is not subject to page CSP, and the readiness error points at `bypassCSP` if injection still fails.

  **Breaking change:** a `rootSelector` that matches no element now throws, naming the selector, instead of falling back to `document.body`. Previously a typo'd or since-refactored selector silently audited the entire page, so assertions and snapshots passed while appearing to check one region.

  _Migration:_ if a suite starts failing with `rootSelector "…" matched no element`, that test was auditing the whole document rather than the region it named — fix the selector to match the intended root, or drop the `rootSelector` option entirely to audit the whole page deliberately. No change is needed for any `rootSelector` that already matched an element.

- beae032: `attach(page, { tree: "native" })` — audit a Playwright page against Chromium's **native** accessibility tree.

  The default (`tree: "dom"`, unchanged) injects the page-bundle and walks the light DOM in-page. The new `"native"` mode instead reads Chromium's own accessibility tree over CDP (`@real-a11y-dev/browser`'s `nativeTree`) and runs the same serialize/audit helpers in Node — so it reaches structure no in-page walk can, most visibly a `<video controls>`'s play/scrubber/mute controls, which live in a closed user-agent shadow root. The handle shape is identical: `auditSnapshot`, `outlineSnapshot`, and every `assert*` method work the same way.

  Native mode is **read-only and whole-document** for now: `tabSequenceSnapshot()` throws (a native tree carries no focus/interaction data), and `rootSelector` scoping is rejected up front (omit it to audit the whole document). Both throw with an explanatory message rather than returning something misleading.

- 0a7a821: Add the interaction-diff ergonomics — assert what an interaction **changed** in the a11y tree, the differentiator over element-querying. Two styles over one underlying diff (core's `diffTrees` rendered by `serializeTreeDiff`):

  - **`capture(root)`** → `{ tree, focus }`, the before/after primitive; **`a11yDiff(before, after, opts?)`** boxes the change list for `expect(...).toMatchSnapshot()` / `.toMatchInlineSnapshot()`, rendered by the same serializer as `a11ySnapshot`. `after` may be a live `Element` (captured for you); a `focus:` line appears only when both sides carry focus context.

    ```ts
    const before = capture(container);
    fireEvent.click(screen.getByRole("combobox", { name: /country/i }));
    expect(a11yDiff(before, container)).toMatchInlineSnapshot(`
      + option "Spain"
      ~ combobox "Country": a11y.states.expanded false → true
    `);
    ```

  - **`flow().expectChanges(spec | string | fn)`** — fluent, diffing everything since the chain's first action (resets after each call). The `ChangeSpec` form matches `added`/`removed`/`changed` by role + name, subset by default (`exact: true` asserts nothing else changed; a `childIds`-only container change is treated as the structural shadow of an add/remove and never counts as an extra). Also accepts the raw `serializeTreeDiff` string or a `(diff) => void` predicate.

  Also re-exports `serializeTreeDiff` and `extract` from the main entry, for building custom before-trees. Internally, the snapshot-serializer box moved to its own module so `a11yDiff` and `a11ySnapshot` share one brand without the diff API pulling in the jest matcher augmentation — `a11ySnapshot` / `a11ySnapshotSerializer` / `registerA11yMatchers` are unchanged.

### Patch Changes

- cafe048: New package `@real-a11y-dev/audit` — the audit engine, extracted from `@real-a11y-dev/testing` as the single home for what an accessibility _finding_ is and how it's detected: the `Finding` data model, the rule set (`ALL_RULES`), the non-throwing `collectFindings`, the `listByRole` review helper, and the throwing `assert*` primitives (`assertNoUnlabeledInteractive`, `assertHeadingOrder`, `assertDialogsLabeled`, `assertLandmarkStructure`). It depends only on `@real-a11y-dev/core`, so a production consumer can reach the engine without pulling in a test-helper package.

  `@real-a11y-dev/testing` now consumes this package and re-exports the same `assert*`/`collectFindings`/`listByRole` surface under its existing names. No public API or output change — purely an internal extraction; existing imports from `@real-a11y-dev/testing` keep working unchanged.

- e2eca34: New package `@real-a11y-dev/browser` — the browser driver, extracted from `@real-a11y-dev/mcp` (the `BrowserSession`) and `@real-a11y-dev/testing` (the injected page-bundle and its IIFE build). It is the one place that touches Playwright: `BrowserSession` drives a real Chromium and injects the page-bundle that installs `window.__realA11y__`. Deps: `@real-a11y-dev/audit` + `@real-a11y-dev/serialize` + `@real-a11y-dev/core`, with an optional `playwright` peer.

  This completes the platform re-layering. The CLI, the MCP server, and the testing Playwright adapter now all drive the browser through this single package, so a tree captured by any of them is byte-for-byte identical — the bundle is built and resolved in exactly one place.

  - **`@real-a11y-dev/mcp`** imports `BrowserSession` from `@real-a11y-dev/browser` and **drops its `@real-a11y-dev/testing` dependency entirely** — the page-bundle was its last tie to the test-helper package. It also **removes the `./browser` subpath export**: import `BrowserSession` / `A11ySession` / `OpenOptions` / … from `@real-a11y-dev/browser` instead of `@real-a11y-dev/mcp/browser`.
  - **`@real-a11y-dev/cli`** imports the browser session from `@real-a11y-dev/browser` and **drops its `@real-a11y-dev/mcp` dependency** (it only wrapped mcp for the browser). Installing the CLI no longer pulls in the MCP SDK.
  - **`@real-a11y-dev/testing`** keeps its public API unchanged — `@real-a11y-dev/testing/playwright`'s `attach()` behaves identically. Internally its adapter now injects `@real-a11y-dev/browser`'s page-bundle (via the exported `PAGE_BUNDLE_PATH`) instead of building its own.

  Verified byte-for-byte against the CLI, MCP, and testing e2e suites.

- acb8931: Make `flow()` failure messages actionable instead of dead ends.

  - **`findByRole` misses now dump the current tree.** A miss used to say only `no node with role "button" and name … found in document.` — no clue what _is_ there. It now appends the serialized tree (the same view `expectTree` compares against), so you can see the roles and names that exist and correct the query, the way testing-library's `getByRole` dumps the available roles.
  - **`expectTree` / `expectChanges` point at the first differing line.** A snapshot mismatch printed the full expected and actual blocks back-to-back, leaving you to eyeball-diff two 60-line dumps. The message now leads with `First difference at line N:` plus a couple of lines of context and a `- expected` / `+ actual` marker, then still includes the full blocks for copy-paste snapshot updates.

  Failure-path message text only — no exported symbol, type, or signature changes, and the new output is produced solely when an assertion was already going to throw.

- 17f8df4: Make every `flow()` step resolve as soon as its action settles instead of always waiting out `waitTimeout`. `ActionDispatcher.dispatch` is fully synchronous, so a handler's DOM writes (and the `input`/`change` events from `type()`) landed _before_ the mutation observer was created — the observer never saw them, and each step could only end at the timeout, giving a 10-step chain a hard 2-second floor. The observer now starts before the action is dispatched, so a step settles one ~50ms debounce after its own mutations; measured on a step whose handler mutates synchronously, this drops from the full timeout (1016ms at `waitTimeout: 1000`) to the debounce.
- 1a3d813: Match accessible names across typographic punctuation, so smart quotes no longer cause confusing false failures. `toHaveTabSequence` tokens and `flow().expectChanges` `ChangeSpec` names now fold curly quotes/apostrophes, the ellipsis character, en/em dashes, and non-breaking spaces to their ASCII forms before comparing — a hand-typed `button "Don't save"` matches a label the page renders with a curly `Don’t`. Folding happens only at comparison time; serialized snapshots stay byte-faithful to what assistive tech announces, and the whole-diff string form of `expectChanges` is deliberately left literal.
- e2df9ec: Harden the Playwright adapter across three sharp edges, all in `attach()`.

  **The handle now survives navigation.** The audit bundle lives on `window`, so `page.goto()` (or an SPA hard navigation) wiped it and the next handle call died inside the page with a bare `Cannot read properties of undefined`. `attach()` now registers an init script that re-injects the bundle into every subsequent document, so a `Page` handle keeps working across a multi-page test. When the target is a `Frame` (no `addInitScript`), the page functions now throw a message that names the cause and the fix — "the page bundle is missing — this document navigated since attach(); call attach() again" — instead of the cryptic dereference.

  **iframe non-traversal is documented and testable.** Extraction walks one document and never descends into an `<iframe>`, so auditing a page that embeds a checkout/payment frame passed clean while that content was never checked. The `attach` docs now state this, and `PlaywrightPage` accepts a `Frame` so you can `attach(page.frame({ name: … }))` to audit the frame's own document. e2e covers both the host-omits-frame behaviour and the frame audit.

  **`test:e2e` builds first.** It read the prebuilt page-bundle from `dist/` but didn't depend on `build`, so a local run after editing source could green-light against a stale bundle — the exact staleness the adapter exists to prevent. A `pretest:e2e` step now rebuilds the package (and its bundle-owning deps) first.

  Also drops the `sourceMappingURL` from the injected bundle, which resolved against the page under test and 404'd in DevTools.

- Updated dependencies [1d0eef0]
- Updated dependencies [7f93f92]
- Updated dependencies [6a658fe]
- Updated dependencies [beae032]
- Updated dependencies [cafe048]
- Updated dependencies [725fcc0]
- Updated dependencies [9d080eb]
- Updated dependencies [cf426d3]
- Updated dependencies [e2eca34]
- Updated dependencies [96cb0ee]
- Updated dependencies [f2532e5]
- Updated dependencies [ad8edc1]
- Updated dependencies [d657f66]
- Updated dependencies [1c8a523]
- Updated dependencies [d693a00]
- Updated dependencies [d693a00]
- Updated dependencies [907c68e]
- Updated dependencies [0680dc9]
- Updated dependencies [19e9fc2]
- Updated dependencies [a32632a]
- Updated dependencies [4fe0c7b]
- Updated dependencies [8c2a8fa]
- Updated dependencies [2915bc7]
- Updated dependencies [77b4bf2]
- Updated dependencies [22abf6b]
  - @real-a11y-dev/serialize@0.1.0-beta.11
  - @real-a11y-dev/core@0.1.0-beta.11
  - @real-a11y-dev/audit@0.1.0-beta.11
  - @real-a11y-dev/browser@0.1.0-beta.11

## 0.1.0-beta.10

### Minor Changes

- d8eaaf7: Add `collectFindings(root, rules?)` — a non-throwing audit primitive that runs the accessibility rules over a single extraction and returns every violation as a structured `Finding[]` (rule, severity, message, and the offending role/name/tagName). The four `assert*` helpers are now thin wrappers over it, so running all rules is one tree extraction instead of four and reports all violations rather than stopping at the first.

  `collectFindings` accepts either a DOM `Element` or an already-extracted `ExtractionResult`. Passing a pre-extracted tree lets callers run the rules over the **same snapshot** used for the serialized tree, outline, and tab order — so a multi-view report can't be internally inconsistent on a dynamic page.

  Each `Finding` now carries a best-effort **`locator`** (a CSS selector path — an element id when present, else an `nth-of-type` chain) and **`context`** (`href`, nearest landmark), resolved via the extraction's element-ref map, so a finding can be acted on without cross-referencing the tree by hand. Severity is now **graded**: unlabeled controls and unlabeled dialogs are `error`; heading-order, duplicate landmarks, and images without a name are `warning`.

  Adds a new **`image-alt`** rule — flags `img`-role nodes with no accessible name (decorative `alt=""` images map to `presentation` and are excluded, so this only catches genuinely missing names).

  Also adds `listByRole(root, filter)` — lists every element in a category (`link`, `button`, `form`, `landmark`, `image`, `heading`, using the same `ROLE_FILTER_GROUPS` the extension's filter tabs use) as `role "name"` plus a locator. A token-efficient way to review one kind of element at a time.

  New exports: `collectFindings`, `listByRole`, `ALL_RULES`, and the `Finding` / `A11yRule` / `RoleFilter` types. The existing `assert*` functions keep their throwing behavior (each still fails on its own rule), but since they now report through the shared finding format, the thrown message is unified to `Found N accessibility issue(s):\n  - <finding>` (with the locator appended) rather than each helper's previous bespoke wording — update any tests that string-match the old message.

### Patch Changes

- 7a56937: DomObserver: add a max-wait ceiling to the mutation debounce. The debounce was trailing-only, so a page that mutates faster than the debounce interval — streaming AI responses, progress bars, live tickers, animated `style` updates — kept resetting the timer and `onTreeChange` never fired, leaving consumers (the extension side panel, `testing`'s `flow()`/`waitForMutations`) frozen for the whole stream. A second, non-resetting ceiling timer now forces a flush at least every `maxWaitMs` (new optional constructor arg, default 1000ms, clamped to at least the debounce interval).

  `testing`'s `waitForMutations` now threads its `timeout` through as the observer's ceiling, so the new default ceiling can't resolve a `timeout > 1000` wait early — its documented `timeout` contract is preserved.

- Updated dependencies [7a56937]
- Updated dependencies [fcd4bc9]
  - @real-a11y-dev/core@0.1.0-beta.10
  - @real-a11y-dev/serialize@0.1.0-beta.10

## 0.1.0-beta.9

### Patch Changes

- Updated dependencies [3607ac4]
  - @real-a11y-dev/core@0.1.0-beta.9
  - @real-a11y-dev/serialize@0.1.0-beta.9

## 0.1.0-beta.7

### Minor Changes

- 194b6ad: Add custom `expect` matchers for Vitest and Jest — `toHaveNoUnlabeledInteractive`, `toHaveValidHeadingOrder`, `toHaveLabeledDialogs`, `toHaveValidLandmarks`, and `toHaveTabSequence` — plus an `a11ySnapshot()` serializer that renders the semantic tree directly into `toMatchSnapshot()` / `toMatchInlineSnapshot()`. They ship from the new opt-in `@real-a11y-dev/testing/matchers` entry point (with a `@real-a11y-dev/testing/matchers/vitest` types augmentation) and register via `registerA11yMatchers(expect)`, so the package's main entry stays side-effect-free.

  The Playwright adapter's `auditSnapshot()` now accepts the same `redact`, `mode`, and `includeGeneric` options as the jsdom helper, marshalling each `RegExp` across the `page.evaluate()` boundary so snapshots stay deterministic in real-browser runs.

- 1270667: New package `@real-a11y-dev/validate` — ARIA semantics validation over the accessibility tree. `validateNode` runs the per-node rules (valid role, required accessible name and attributes, direct required context); `validateTree` runs the relationship rules that need the whole tree — interactive nesting (a `link` inside a `button`), presentational-children misuse (interactive/composite content inside `button`/`link`/…), and required-owned containers (an empty `tablist`, `list`, …). Rules are `aria-query`-backed so they never drift from the spec, and everything runs over a minimal `ValidatedNode` shape, so a tree authored ahead of code or extracted from the DOM is checked by one engine. `@real-a11y-dev/core` stays dependency-free — the `aria-query` dependency lives here.

  `@real-a11y-dev/testing` gains a `toBeValidA11yTree()` matcher (Vitest + Jest, from the `@real-a11y-dev/testing/matchers` entry): it extracts an element's accessibility tree, runs both validators, and fails on ARIA errors — invalid roles, missing required names/attributes, and the relationship violations above.

### Patch Changes

- 7df0e4d: New package `@real-a11y-dev/serialize` — the canonical, deterministic text serialization of the accessibility tree: `serializeTree`, `serializeOutline`, and `serializeTabSequence`, each accepting a DOM root **or** a pre-extracted `@real-a11y-dev/core` tree. It's the single source of truth for the snapshot string format shared by the testing package, the docs panel, and (next) the Chrome extension's tree export.

  `@real-a11y-dev/testing` now consumes this package and re-exports the serializers under its existing snapshot names (`auditSnapshot`, `outlineSnapshot`, `tabSequenceSnapshot`, `serializeTree`). No public API or output change — purely an internal extraction.

- Updated dependencies [8c230cb]
- Updated dependencies [c7af39c]
- Updated dependencies [7df0e4d]
- Updated dependencies [088a142]
- Updated dependencies [771f034]
- Updated dependencies [7df0e4d]
- Updated dependencies [1270667]
  - @real-a11y-dev/core@0.1.0-beta.7
  - @real-a11y-dev/serialize@0.1.0-beta.7
  - @real-a11y-dev/validate@0.1.0-beta.7

## 0.1.0-beta.6

### Patch Changes

- Updated dependencies [488ca27]
- Updated dependencies [d583a91]
- Updated dependencies [80dc889]
- Updated dependencies [a44004c]
- Updated dependencies [c2fb61b]
  - @real-a11y-dev/core@0.1.0-beta.6
