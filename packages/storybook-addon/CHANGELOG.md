# @real-a11y-dev/storybook-addon

## 0.1.0-beta.27

### Minor Changes

- da04520: The Semantic Timeline panel now also lists what you do to the story yourself. While the tab shows, Tab through the story, click and type: each focus move and live-region announcement lands beside what you did, in order, in the same line format as the play function's timeline.

  ```
  focus     textbox "Display name"
  click     textbox "Display name"
  type      textbox "Display name"
  press     Tab
  focus     button "Save"
  ```

  - **Where it shows.** In a section of its own, **What you did**, below the play function's, each under a heading; the play function's heading says how it ended. A story with no play function shows only what you did, and before you do anything, what to do and what each kind of line is.
  - **When it records.** Only while the tab shows, once the story's render has finished (so its own autofocus, a region it mounts already holding text, or what an `afterEach` hook does is no line of yours) and while no play function plays. Its lines are kept while another tab shows, and start over on a new story or when a play function starts, a rerun from the Interactions panel included.
  - **Clear**, in the status bar, empties what you did and keeps recording. The play function's lines stay.
  - **What it holds.** The same as the play function's lines: no field's value and no typed character. Nothing is recorded under a test runner.

  For tooling on the channel: the lines come as a new event, `EVENTS.TIMELINE_LIVE_UPDATED`, with a new exported type, `LiveTimelinePayload`, each holding only the lines since the last one (`start` says how many come before them). `EVENTS.CLEAR_TIMELINE` empties them. `TIMELINE_UPDATED` and `TimelinePayload` are unchanged and still carry the play function's timeline alone, so a listener written for them sees what it saw before. `REQUEST_TIMELINE` now also starts the recording of what you do, and `STOP_TIMELINE` stops it.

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

- 3ea84aa: The view the user picks in the panel's toolbar (DOM, A11Y or TAB) is now the inspector's view, and a host can read it and hear of it.

  - **inspector:** new `getViewMode()` on the instance, and a new `onViewModeChange(mode)` config callback, called when the user picks another view in the toolbar (not for `setViewMode()`, nor for a press of the view already showing). Fixes: `refresh()`, `setRoot()` and `unmount(); mount()` no longer put the panel back on the last view `setViewMode()` set; `getTree()` extracts for the view on screen, not the last one set; and `setViewMode(mode)` with the mode it set last now switches the panel back after the user moved it.
  - **react:** new `onViewModeChange` prop on `<SemanticNavigator>`. A remount the other props cause (`theme`, `mount`, …) keeps the view the user picked; a new `mode` still switches to it.
  - **storybook-addon:** bundles the panel's updated `TreeView`, which takes an optional `onViewModeChange` prop. The addon wires its own view switching and doesn't pass it, so nothing it shows changes.

- d19bd38: Carry a live region's `live`, `atomic` and `relevant`, and a grid, listbox, tablist, tree or treegrid's `multiselectable`, in `a11y.properties` from both producers, and `modal` and `multiline` in `a11y.states` from the DOM producer. The DOM producer read none of them, and Chromium's tree carried `modal` and `multiline` but dropped the rest, so the same page read differently in a jsdom test and in a Playwright run.

  - **Live regions:** an authored `aria-live` of `polite` or `assertive` wins, else the role's implicit values (`status` and `<output>` are `polite`, `true`, `additions text`; `alert` is `assertive`, `true`, `additions text`; `log` is `polite`, `false`, `additions text`). `aria-live="off"`, `timer` and `marquee` have none. The keys sit on the region's root only. In a DOM tree an invalid `aria-live` is no live region and an `aria-relevant` with no valid token is `additions text`, where Chromium passes the token through.
  - **`multiselectable`:** `true` or `false` on those five roles, `true` for `<select multiple>`.
  - **States:** `modal` is now `true` or `false` on every `dialog` and `alertdialog` in a DOM tree, as Chromium sends it, where only `true` was written. `multiline` is `true` on a `<textarea>` or a textbox with `aria-multiline="true"`, and `false` on an `<input>`.

  Saved snapshots and tree diffs that compare `a11y.properties` or `a11y.states` will churn: dialogs gain `modal: false`, and native trees gain the new property keys. Printed tree text is unchanged.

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

- 89393cb: An element that only `tabindex="-1"` makes focusable is now focusable, not interactive, in the DOM producer's tree. A page moves focus to such an element by script (an error alert, a status message, a section heading), and it isn't a control: it was getting a `click` action and `interaction.isInteractive: true`, so the inspector, the React panel and the Storybook addon showed it with an `interactive` badge and a Click button that did nothing. It now has `actions: []`, `isInteractive: false` and `isFocusable: true`, which is what Chromium exposes for it, and the a11y view still keeps it, including an unnamed `<div tabindex="-1">`, since an element that can hold focus needs a node of its own.

  - A `tabindex` with no integer in it (`tabindex="abc"`, `tabindex=""`) is ignored as HTML ignores it, so it no longer gives a `click` either.
  - Unchanged: a `tabindex="0"` custom control keeps its `click`, and so does an element with an `onclick` attribute, and a widget a click operates at any tabindex, by the role the tree shows: a roving `role="menuitem"` or `role="link"`, or a `<td>`, `<th>` or `<tr>` in a `role="grid"` table. A plain table's `<th tabindex="-1">` or `<tr tabindex="-1">` is a header or a row, not a control, so it gets no `click`. The tab sequence is unchanged.
  - `testing`'s `dispatch(node)` with no action picks the node's primary action, so on such an element it now returns "Node has no dispatchable action" instead of clicking. A role-less `<div tabindex="-1">` whose click handler comes from `addEventListener` or a framework prop is the case to watch: pass the action, `dispatch(node, "click")`, which still clicks it.
  - Saved trees that record `interaction` (a `dom`-view `ExtractionResult`, the snapshot report's records) change on those nodes only. Text snapshots don't print `interaction`, so they don't churn.
  - The snapshot report's records keep a sensitive field's options from saying which one is the tab stop. Where the tree marks every option, as in a list box or a date grid, an option's record now leaves out its `click` as well as its focus (and is `isInteractive: false` unless another action remains), so the stop's `tabindex="0"` click can't single it out from its `tabindex="-1"` peers. This applies to every option there, a `role="option"` included.
  - `cli` and `mcp` read the native tree, which has no `interaction` facet, so their output doesn't change; `cli`'s `tabs` reads the DOM producer's tab sequence, which never held these nodes. They bundle the changed code, hence the entry.

- 20a4bd3: The live tree no longer re-reads the page when one of this project's own panels changes. Extraction already leaves a panel's whole subtree out of the tree, but the DOM observer still counted its changes as the page's, so a panel inside the observed root (React's floating panel portaled into a modal dialog of the page with the new `container` prop, or an inspector `container` placed inside `root`) re-extracted the page on every drag frame, every press of Collapse and every keystroke in the panel's search field, for a tree that came out the same. Mutations inside an element marked as a panel host, and input events from its fields, are now ignored, as the highlight overlay's are. The tree itself is unchanged, so saved snapshots do not churn. `storybook-addon` and `testing` bundle the same observer and take both changes; no panel sits in the trees they read, so only the second can reach them.

  A navigator started while a library's dialog is already open (portaled into `<body>`, outside `root`) also watches inside that dialog now: an element with `role="dialog"`, `role="alertdialog"` or `aria-modal="true"`, or a wrapper holding one. It used to show the dialog as it was at start and miss every change made inside it afterwards, until something else made it re-read. Moving React's floating panel into such a dialog with `container` restarts the navigator, so it hit this every time. Only dialogs are taken up at start: a live region or a status already in the page beside `root` is still heard only when it mounts or unmounts, as before. A native `<dialog>` keeps its own watch, which already covered one open at start.

- 9f691b6: The element picker now works in the TAB view and in the role-filter list. Both lists keep their own selected row, so a pick there used to be acknowledged and then dropped: pick mode switched off as if it had worked, and the selection stayed on the first row.

  - In the TAB view, picking a tab stop selects its row and scrolls to it. Picking an element inside a tab stop, such as an icon in a link, selects that tab stop, and a status line says so: `The picked img "Home" is inside tab stop 4, link "Home".` Picking anything else leaves the selection alone and says why: `The picked heading "Orders" is not a tab stop.`
  - An option whose choice is withheld (the options of a sensitive field's popup, such as a `cc-exp-month` list box) gets one answer in the TAB view whichever option it is, chosen or not: the selection stays and the status line names no option. Selecting the chosen option's row would tell which one is chosen, which the TAB view's own row withholds.
  - With a role filter on, picking one of the list's rows selects it, and picking an element inside one (an icon in a link, with the link filter on) selects that row and says so. Picking anything else clears the filter and selects the element's row in the tree.
  - A search that hides the picked row is cleared, so the row can be selected. The list scrolls only itself to show the row, never the page, and a pick made in a list view opens the row's ancestors in the tree, so switching back to the A11Y view shows it.
  - The status line is a polite live region (`role="status"`), rendered only when `enablePicker` is on. The A11Y and DOM tree views pick as before.
  - `@real-a11y-dev/react`'s `SemanticNavigator` gets this through `@real-a11y-dev/inspector`. `@real-a11y-dev/storybook-addon` bundles the same panel but never turns the picker on, so nothing it shows changes; it bundles the changed code, hence the entry.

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

- 5714215: A tab stop whose name is withheld no longer says where it stands in its list. A stop in a sensitive field's popup, such as a card's expiry month, reads `option "[redacted]"`, but it kept its other ARIA properties: its `aria-posinset`, or its column in a date grid, in the timeline's JSON, and its `aria-roledescription` in the text of both the tab order and the timeline. Now `properties` is empty on such a stop.

  ```diff
  -focus     option "[redacted]" {roledescription="spring month"}
  +focus     option "[redacted]"
  ```

  A committed tab-order snapshot of such a page loses the `roledescription`; nothing else changes. The tree still has every option with all its properties.

## 0.1.0-beta.26

### Minor Changes

- 939a664: The **Semantic Timeline** panel shows each line as a row on a rail, as the Chrome extension's TIMELINE view does: a circle marks a focus move, a diamond an announcement (red when assertive), and a square the play function's own click, typing or key. Focus that went to nothing, a node assistive tech can't reach and a region that arrived holding its text stand out, and a key under the rows says what each of those means. A row's text is its line, unchanged. Before a play function has run, the panel shows each kind's mark and what a line of it says. Opened after the play function finished, the panel starts at its first step; watching one as it runs, it follows the newest line.

  `TimelinePayload` gains an optional `readings`: each line read back into the parts and marks its row is styled from, nothing a line doesn't print. Its shape is the panel's own and may change between releases; tooling that reads the timeline reads `lines`.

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
- f559336: Carries the timeline recorder that now records clicks, keys and typing by default elsewhere. The Semantic Timeline panel already asked for them, so its lines don't change.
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

- ab4ee71: The DOM producer now reports `aria-roledescription`, `aria-haspopup`, `aria-orientation`, `aria-autocomplete`, `aria-keyshortcuts` and tree levels in `a11y.properties`, as the native producer already did.

  **Breaking change:** DOM tree text and snapshots gain tokens in the `{…}` block and `(level N)`. A `<button aria-roledescription="slide">` prints `button "x" {roledescription="slide"}`, `aria-haspopup="true"` prints `haspopup=menu`, a combobox prints `haspopup=listbox`, and a treeitem or a treegrid row prints `(level N)`, from its `aria-level` or, for a treeitem, its depth in `group`s. Implicit orientation (listbox, menu, tree and scrollbar vertical; menubar, tablist, toolbar, separator and slider horizontal) is reported too. Saved snapshots will churn: regenerate them. `toMatchA11yContract` now matches `haspopup` and `roledescription` against a DOM Element instead of throwing. `cli`'s `tabs` command, which reads the DOM, prints the new tokens.

- e61133f: The DOM producer no longer reports date, time, color and file inputs as `textbox`. HTML-AAM gives these input types "No corresponding role", so a screen reader never announces a text field for them.

  A `file` input is now a `button`, which is what Chromium and the native producer already report. `color`, `date`, `datetime-local`, `month`, `week` and `time` inputs now print HTML-AAM's computed-role strings: `html-input-color`, `html-input-date`, `html-input-datetime-local`, `html-input-month`, `html-input-week` and `html-input-time`. These are engine vocabulary, not authored ARIA, so an authored `role="html-input-date"` is still ignored and `validate` still rejects it. `text` inputs and unknown types stay `textbox`. A readonly date or time input keeps its `readonly` state; a color or file input does not get one.

  **Breaking change.** Role output for these inputs moves, so saved snapshots and contracts of a page with them will churn, and a `findByRole("textbox")` (or a Playwright `getByRole("textbox")`, which still falls back to `textbox` for the six non-file types) no longer matches them in the DOM tree. Migration: query a file input as `button` and the others by their `html-input-*` role, then regenerate saved snapshots and `toMatchA11yContract` contracts. A labelled `aria-labelledby` or `aria-describedby` reference to a file input now reads its name, not the chosen file names, since a `button` lends its name. The `tabs` command and `get_tab_order` tool list these inputs under the new roles, and the `no-unlabeled-interactive` audit rule now reports an unlabeled one under its new role. `cli`, `mcp`, `inspector`, `react`, `storybook-addon` and `testing` all bundle the engine; the native tree (`tree`, `audit` over CDP) is unchanged by this release.

- e130a45: Report a range widget's bounds as `a11y.properties.valuemin` and `valuemax` in DOM-produced trees. The DOM producer left the size of a slider, scrollbar, focusable separator, meter or progress bar out of its tree, so `a11yDiff` reported no change when `max` moved, and a DOM tree could not say what a native one (from `real-a11y tree`, MCP or the Playwright adapter's `tree: "native"`) already did.

  Each bound takes the authored `aria-valuemin`/`aria-valuemax` first, then HTML `min`/`max` on `<input type="range">`, `<input type="number">`, `<meter>` and `<progress>`, then the implicit default. The defaults are 0 and 100 for a slider, scrollbar, focusable separator, meter or progressbar, HTML's own for `<input type="range">` (0 and 100), `<meter>` (0 and 1) and `<progress>` (0 and its `max`, which defaults to 1). A spinbutton and `<input type="number">` get no default, and an empty or unparsable bound counts as absent. Numbers print as `String(Number(raw))`, so `1e2` is `"100"`.

  What this changes for you:

  - **Tree diffs and `toEqual` on `a11y.properties`:** a range widget's node gains `valuemin` and `valuemax`, so a saved diff or an assertion on the whole `properties` object needs updating.
  - **Current value:** unchanged. A slider with no `aria-valuenow` still has no value, where Chromium's tree says `50`.
  - **Still different from Chromium's tree:** Chromium reports `0`/`0` for a spinbutton and `valuemax=0` for `<input type="number" min="1">`, and turns an empty `aria-valuemax` into `0`. The DOM producer reports none of those.
  - **Snapshots:** a text snapshot prints roles and names, not these properties, so it does not change.

- ddeeda9: Add a **Semantic Timeline** panel: what a keyboard or screen-reader user met while a story's play function ran — focus moves, live-region announcements, and the play function's own clicks, keys and typing — in the order the page made them, beside the steps the Interactions panel lists. The lines are the timeline view's, the format `@real-a11y-dev/testing`'s `recordTimeline` snapshots, from the same in-page recorder.

  The preview records every play function, whether the panel is open or not, and sends the timeline only while it is. Each run starts a fresh timeline, a rerun from the Interactions panel included; one that throws keeps the lines up to the error. Nothing is recorded under a test runner (Vitest browser mode, the Storybook test runner). No line holds a field's value, and no `press`, `click` or `type` line holds a typed character.

  New exports for custom tooling: `TIMELINE_PANEL_ID`, the `TimelinePayload` and `TimelineStatus` types, and the `TIMELINE_UPDATED`, `REQUEST_TIMELINE` and `STOP_TIMELINE` channel events.

### Patch Changes

- 1b072e9: A snapshot of the tab sequence or the heading outline can reach the snapshot report.

  - **`@real-a11y-dev/testing`:** `boxedTabSequenceSnapshot(root, options?)` and `boxedOutlineSnapshot(root, options?)`, from `@real-a11y-dev/testing/matchers`, box what `tabSequenceSnapshot` and `outlineSnapshot` print, as `boxedTreeSnapshot` boxes `treeSnapshot`. The text is the same, byte for byte; a committed snapshot changes once on the switch, losing the quotes a string snapshots inside. An outline whose first heading is below `h1` starts with indentation, which neither Jest nor Vitest keeps on an inline snapshot's first line: snapshot it with `toMatchSnapshot()`. The snapshot report records the tree each was printed from and opens it on what the text shows: the TAB view for a tab sequence, the headings filter for an outline, badged `tabs` and `outline` in the list. Where that view wouldn't list exactly what the text printed (an outline of a DOM-view tree holding headings AT can't reach, say), the record opens on the tree. A `tabSequenceSnapshot` or `outlineSnapshot` string still reaches no report, and still returns a string.
  - **`@real-a11y-dev/cli`:** `show-report` opens those records the same way.
  - **`@real-a11y-dev/inspector`, `@real-a11y-dev/storybook-addon`:** they re-release the bundled panel, which can now start on a role filter. Neither one asks it to, so nothing changes in their panels.

  A record says which view it opens on in a new optional `view` field. A report from an earlier release opens such a record on the tree, as before.

- c29f2e6: The DOM producer now reports `autocomplete=list` for an authored `role="combobox"` on a color or range `<input>` whose `list` resolves to a `<datalist>`, as Chromium does. Saved DOM snapshots of such an input gain `autocomplete=list`. `mcp` reads Chromium's native tree, so its own output does not change; it ships the updated engine.
- 37a4a1b: An ARIA `role="combobox"` that cannot take focus (no `tabindex`, not editable, not an `<input>`) no longer reads its text as a value, and no longer lends that text to the name around it. `<h2>Sort by <div role="combobox">Date</div></h2>` is now `heading "Sort by"`, as Chromium and the native tree report it, instead of `heading "Sort by Date"`. Give the combobox `tabindex="0"` or `"-1"` and it reads "Date" again. A non-focusable `listbox` or `textbox` still lends its choice or text, and an `aria-labelledby` that points straight at the combobox still reads its text. DOM-producer trees, `tabs` output and saved snapshots of such markup will churn.
- 569cac3: Carries the bundled action dispatcher whose `type` action now sends its `input` and `beforeinput` events composed. No change here: these panels never type into the page, so nothing they do sends those events.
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

- d4d685b: The DOM producer's tab sequence now lists a focusable frame. An `<iframe>`, and an `<object>` showing an HTML or SVG document, are one stop where Tab enters them, as in Chromium; before, `real-a11y tabs`, `get_tab_order`, `getTabSequence` and `toHaveTabSequence` left them out. A frame with a negative `tabindex`, `visibility: hidden`, `inert` or `display: contents` stays out. Side effects: an `iframe` in the inspector, react and storybook-addon trees gains a focusable mark and a FOCUS action, and an `<object>` showing a document appears as an unnamed `generic` node. `isFocusable()` is unchanged, so roles and states do not move. Saved snapshots and tab-order assertions over pages with frames will churn.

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

### Patch Changes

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

## 0.1.0-beta.23

### Minor Changes

- 0d5f6da: The Storybook panel marks what changed in the story's tree, as the inspector's and `<SemanticNavigator />`'s do, so opening a menu in a story shows the button that went expanded and the menu that came.

  - Each update of the tree is compared with the one before: new and changed rows flash and keep a coloured edge, tags and underlines say what changed, a bar under the tree counts it and lists the rows removed, and Alt+N goes from change to change.
  - What a click or a key of yours on the story, or an action run from the tree, brought in the five seconds after it is said to a screen reader ("4 new, 1 changed in the tree"). Typing in a field isn't read out at every key, and what the story changes on its own is marked without being said.
  - A menu or toast the story mounts outside its root is marked new on its own; the rest of the preview page the panel then reads isn't.
  - A new story, the other mode, a reloaded canvas, and the panel shown again after another addon tab start over, and a story's first render is never marked as a change.
  - `parameters: { realA11y: { markChanges: false } }` turns the marks off, for every story in `.storybook/preview.ts` or for one.
  - The channel carries what the marks need: `EVENTS.USER_INPUT` (what the user did on the story, while the panel is open), and `storyRows` and `storyRendered` on the `TREE_UPDATED` payload.

  `inspector` and `react` re-release the shared panel code this moves (what counts as the user acting on the page, and which rows are the page's), which their marks run; their output is unchanged by this release.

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

- 2b32d6f: Extract a deeply nested page faster with the DOM producer. Each element's `descendantText` preview walked down to the bottom of its own subtree, so a chain of nested elements cost roughly the square of its depth (429 ms at 1,000 levels on one measured machine). A preview is now built from its children's, once per extraction, and the cost grows with the depth. Output is unchanged: the same roles, names, states and previews, so saved snapshots do not churn. `tabs` in the CLI and the injected page bundle that `mcp` uses carry the same change.
- c3f091d: The DOM producer leaves text under `visibility: hidden` and `visibility: collapse` out of accessible names and descriptions, as AccName 1.2 §2A and Chromium do. A heading `visible <span style="visibility:hidden">hidden</span> more` was `heading "visible hidden more"` and is now `heading "visible more"`; the same goes for labels, wrapping labels, `aria-labelledby` and `aria-describedby` targets. A descendant that sets `visibility: visible` again still counts, and a hidden node that is itself the `aria-labelledby` or `aria-describedby` target keeps its whole subtree. This changes names and descriptions in DOM-produced trees (`inspector`, `react`, `storybook-addon`, `testing` with its default `tree: "dom"`) and in `cli` `tabs` and `mcp` `get_tab_order`, so saved snapshots of such nodes will churn. The native producer is unchanged.
- d86fc3c: The in-page tree now reads a form control's value into the name around it, as Chromium does (AccName step 2C). `<label><input type="checkbox"> Flash the screen <input value="3"> times</label>` used to name the checkbox "Flash the screen times"; it is now "Flash the screen 3 times", like Chromium's own tree. A heading around a `<select>` reads its chosen option ("Sort by Date"), a button labelled by a text field reads what it holds, and a slider, spinbutton, progress bar or meter lends its value. A control never lends its own `aria-label` or an option nobody chose, and is never named after its own value. This reaches every surface built on the in-page walk: the inspector panel, `@real-a11y-dev/react`, the Storybook addon, `@real-a11y-dev/testing`'s DOM tree and snapshots, the CLI's `tabs` and the MCP server's `get_tab_order`. Snapshots of such markup change. A password, one-time code or payment field that holds anything makes the whole name built from it read `[redacted]` and drops a description built from it; strict mode (`redactInput`) does the same for any value a user entered, while a progress bar's or meter's value, the page's own state, stays. A live panel renames the checkbox or heading as you type.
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

- 427cf83: **Accessible names keep a non-breaking space (U+00A0).** Both tree producers folded it to an ASCII space, and dropped it at the start or end of a name, because they normalised with JavaScript's `\s` and `trim()`. AccName defines no collapse for text and trims only ASCII whitespace, and Chromium keeps U+00A0 (the WPT `comp_text_node` cases). So `<button>button&nbsp;label</button>` is now `button "button label"` with the U+00A0 intact, from the DOM producer (`inspector`, `react`, `storybook-addon`, `testing`, `cli tabs`, `mcp get_tab_order`) and the native producer (`cli tree`, `mcp`) alike. The DOM producer's descriptions keep it too. Tabs, line breaks and runs of ASCII spaces still fold to one space, and a blank `aria-label` is still skipped.

  Name matching is unchanged: matchers and `findByRole` still fold U+00A0 to a space, so a name typed with a plain space still matches. A saved snapshot or baseline whose name carries a non-breaking space will change once, so regenerate it.

- 1bc65bc: The in-page tree now reads a form control that `aria-labelledby` or `aria-describedby` points at by its own name, as Chromium does. `<button aria-labelledby="c">Toggle</button>` over `<label for="c">Checkbox Label Text</label><input type="checkbox" id="c">` used to be named "Toggle", the button's own text; it is now "Checkbox Label Text", like Chromium's own tree. A referenced field gives its value, else its `aria-label`, its labels, its `title` and its placeholder, and a submit button input its value; any referenced element gives its `title` when nothing else names it. The same rule reaches a field inside a name: an empty field now lends its own name, so `<h2>Save <input placeholder="Draft"> now</h2>` is "Save Draft now", not "Save now". An empty single `<select>`, or an empty `textbox`, `searchbox` or `combobox` that isn't an `<input>` or `<textarea>`, still lends nothing, as in Chromium. This reaches every surface built on the in-page walk: the inspector panel, `@real-a11y-dev/react`, the Storybook addon, `@real-a11y-dev/testing`'s DOM tree and snapshots, the CLI's `tabs` and the MCP server's `get_tab_order`. Snapshots of such markup change. A value still never reaches a name unchecked: a sensitive field that holds anything makes the whole name `[redacted]`, and so does any entered value in strict mode (`redactInput`), including one in the label of a control a reference names. A live panel renames such a button when the control's label, `title` or placeholder changes.
- 3fe4d64: Name `option`, `optgroup`, `output`, `meter`, `progress` and `aria-placeholder` inputs as HTML-AAM does, in trees the DOM producer builds.

  `<option label="Lab">Text</option>` is now `option "Lab"` and `<optgroup label="EU">` is `group "EU"`. A `<label>` (by `for` or by wrapping) now names an `<output>`, `<meter>` or `<progress>`; an unlabelled one is unchanged. `<input aria-placeholder="Ph">` is `textbox "Ph"`, after `title` and `placeholder`, so it is no longer reported as unlabeled, and `real-a11y tabs` / `get_tab_order` list it by that name. Native (CDP) trees already carried these names and are unchanged. Saved DOM-producer snapshots that contain these elements will churn.

- 5ce2ed8: The outline a selected or hovered row draws on the page shows over an open popover or a modal `<dialog>`. It had the highest z-index there is, which nothing paints over except what is in the browser's top layer, so an element inside a menu shown as a popover was outlined under the menu, out of sight. The outline is now in the top layer itself, where the browser has one, and goes back on top of whatever the page shows there on each draw; it closes none of the page's popovers, brings no backdrop with it, and a page's `[popover]` rules no longer reach it. Its 2px border now sits inside the element's own rect on every page, where a page without a `box-sizing: border-box` rule drew it 4px wider and taller. The DOM observer behind the live trees, and behind `testing`'s `waitForMutations`, doesn't count the outline's own showing as a change to the page; for `testing`, which draws no outline, nothing else changes.
- 584bfe7: The panel marks what changed in the tree, as the Chrome extension does, so opening a menu shows the button that went expanded and the menu that came without hunting for them.

  - Each update of the tree marks what it changed: a new row flashes green and a changed one amber, then keeps a coloured edge. The top row of something new says _new_, a changed row says _changed_ (with what changed in its tooltip) and has the changed part underlined or outlined, and a collapsed row says what changed under it (_2 new inside_). A new row with rows under it opens, so what the page added shows. A bar under the tree counts the changes, lists the rows removed, and goes from change to change, as Alt+N and Alt+Shift+N do in the tree. None of it is colour alone: a screen reader hears each mark at the end of the row's label.
  - What a click or a key of the user's on the page (a screen reader's activation included), or an action sent through the tree, brought in the five seconds after it stays marked together, so the items a menu fetches stay marked with the button that opened it, and is said in a polite live region ("3 new, 1 changed in the tree"). Typing in a field ends that, so a list that filters as the user types isn't read out at every key, and a pick of the element picker, which the page never sees, starts none. What the page changes on its own is marked without being said, and an update that changes nothing the tree shows leaves the marks as they were.
  - Only the page the panel was given is marked: when a toast or a menu mounted outside it makes the tree show the whole page, the overlay is marked new, and the rest of the page it brings isn't.
  - A row is changed when what it shows changes: in the A11Y view its role, name, heading level, state and interaction badges, the rows it controls, or a leaf's text; in the DOM view its attributes, text and badges, or whether it is hidden. A class that toggles on hover marks nothing in the A11Y view.
  - A modal that hides the rest of the page from the tree marks the dialog new and nothing removed, and once it closes the marks show what it changed on the page. A menu or a listbox opened the same way, as Radix's dropdown menu and select hide the rest of the page, is taken the same way.
  - The checkpoint button (⎌) marks everything since it was pressed the same way, through every later update, until it is pressed again, and what a click after it brings is said with all it counts ("4 new, 2 changed since the checkpoint"), down as well as up, to "No changes since the checkpoint". Its `+`/`~` column and the list of removed rows under the tree are gone: the marks and the changes bar replace them.
  - The changes bar shows in the TAB view and with a role filter on too, where the counts and the removed rows still hold; its arrows, which go to rows in the tree, only in the tree.
  - `@real-a11y-dev/inspector`: `SemanticNavigatorConfig` gains `markChanges?: boolean` (default `true`). `false` marks nothing until the checkpoint is pressed.
  - `@real-a11y-dev/inspector`: `refresh()` reads the tree again where the panel stands instead of remounting it, so the selection, the open rows and the checkpoint stay, and what the read finds changed is marked. `setRoot()` still starts the panel over.
  - In a light-DOM mount (`mount: "light"`), the panel's own live regions no longer make the tree read the whole page as if they were a toast outside the root.
  - `@real-a11y-dev/react`: `<SemanticNavigator>` gains the matching `markChanges` prop. Changing it remounts the navigator.
  - `@real-a11y-dev/storybook-addon`: the panel's stylesheet now carries the marks' rules too. The addon doesn't mark changes yet, so nothing it shows changes.

- 6b0a711: Report which option of a native `<select>` is selected. The DOM producer gave `<option>` no `selected` state, so panels drew no selected badge, `findByRole(tree, "option", { selected: true })` matched no native option and diffs couldn't show a selection moving. Each option of a drop-down or `<select multiple>` now carries `selected: true` or `selected: false` from its selectedness, as HTML-AAM maps it and as Chromium's own tree reports it; an authored `aria-selected` still wins, as in Chromium. A select whose value is withheld (for example `autocomplete="cc-exp-month"`) shows no `selected` on its options. Live trees refresh the state when a script sets `option.selected`. Saved DOM-producer snapshots that include a `<select>` will churn: each option gains a `selected` state.
- 0bdaf44: Re-bundles the updated extractor, which gained a strict mode (`redactInput`) that the CLI, the MCP server and `@real-a11y-dev/testing` use to keep field values and rich-text editor content out of what they print. The panel never turns it on, so nothing it shows changes.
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

## 0.1.0-beta.22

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
- eb38ffa: Keep a child that sets `visibility:visible` inside a `visibility:hidden` element. The DOM-produced tree used to drop the whole subtree of a `visibility:hidden` element, so a rendered paragraph or control inside it never appeared, which Chromium and the native tree do show. The hidden element itself still leaves the tree, a child that inherits `visibility:hidden` still stays out, and `aria-hidden`, `display:none`, `hidden` and `inert` still hide their whole subtree. An `aria-describedby` target whose only control sits in such a child now keeps that control. Saved DOM-produced snapshots of pages that re-show content this way will churn.

  The CLI's `tabs` command reads the in-page walk, so its tab sequence includes such a control now. `cli` and `mcp` otherwise read Chromium's own tree, whose output is unchanged.

## 0.1.0-beta.21

### Minor Changes

- 7a0fc1e: A long name in the panel's tree now ends in an ellipsis instead of widening the tree, and a new **Show full names** setting brings the old layout back.

  A row used to size itself, and so the whole tree, to its widest name: one long link or paragraph name (Spanish Wikipedia's run to a sentence) scrolled the panel sideways and put the end of every other row off screen. Now a row is as wide as the panel and a long name ends in "…", carrying its whole text as a tooltip. A row's role and name come first, and its key states, those that change what the element is or does (disabled, pressed, selected, required, …), are never cut off: they end the row's label, and the name ends in an ellipsis to make room for them. A screen reader hears them right after the name. Text after the name ends in an ellipsis the same way, and the other badges and jump chips show whole once there is room for them. The DOM view's attributes and text content shorten the same way. A row too narrow for the start of its label and its key states, such as one nested deeper than the panel is wide, still scrolls the tree sideways, by just enough, and no other row widens with it.

  - The toolbar gains a Settings button (⚙) holding **Show full names**: rows widen to fit the longest name, and the tree scrolls sideways, as before. It closes on Escape, on a press outside it, or when focus moves out of it. In a panel too narrow for one row, the toolbar now wraps onto a second, rather than cutting a control off at its edge. The user's choice holds for the life of the page, in every panel on it: the inspectors open follow it at once, and it holds through the inspector's `refresh()` and `setRoot()`, in every later inspector (as React makes whenever one of its props changes, or it remounts), and across stories in Storybook.
  - `@real-a11y-dev/inspector`: `SemanticNavigatorConfig` gains `defaultShowFullNames?: boolean` (default `false`), for a panel that starts with full names.
  - `@real-a11y-dev/react`: `<SemanticNavigator>` gains the matching `defaultShowFullNames` prop. It only sets where the panel starts, so changing it remounts nothing.

- 339c10e: Support CSF Next previews (`definePreview`), which Storybook 11 makes the default.

  A `definePreview` preview composes only the addons it names in `addons`. Storybook's Vite builder does not even import the preview entry of an addon listed only in `main.ts`, so the panel sat on "Waiting for story to render…" on every story. The package root now exports `realA11y()` to name there:

  ```ts
  // .storybook/preview.ts
  import { realA11y } from "@real-a11y-dev/storybook-addon";
  import { definePreview } from "@storybook/react-vite";

  export default definePreview({
    addons: [realA11y()],
  });
  ```

  Keep the addon in `main.ts` too — that is what adds the panel. The namespace form `storybook add` writes, `import * as x from "@real-a11y-dev/storybook-addon/preview"` with `addons: [x]`, works as well. A classic `.storybook/preview.ts` needs no change.

  `realA11y()` returns what Storybook's `definePreviewAddon` would. The addon does not call that helper, because `storybook@9.0` does not export it and importing it would break the package root there. It is a named export, not the default export Storybook's addon kit uses, because the package root also ships as CommonJS, where a default export's types and runtime shape disagree.

  ### Breaking change

  The preview entry (`@real-a11y-dev/storybook-addon/preview`) no longer does anything when it is imported. It now exports a project-level `beforeAll` annotation that Storybook runs once when the preview starts, and whose cleanup it runs before a hot reload re-runs it. A side-effect import — `import "@real-a11y-dev/storybook-addon/preview"`, a workaround for the bug above — no longer starts the preview half of the addon. Replace it with `addons: [realA11y()]` in `definePreview`. Nothing else changes: a project that only lists the addon in `main.ts` keeps working as before.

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

- 041094c: Ship the tree stylesheet minified. Both packages inline the shared stylesheet (`@real-a11y-dev/semantic-navigator-ui`'s `themes.css` and `tree.css`) as a string and inject it into the panel's shadow root, and nothing minified that string, so every CSS comment and all of its indentation shipped to users. The build now strips whitespace and comments and nothing else, so every rule and value is exactly as written. Each bundle shrinks by about 3.3 kB gzipped (11.6 kB raw). The inlined copy also drops the `@import "./themes.css"` it carried, which browsers ignored because it came after other rules. No visible change.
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

- d2dea04: List the addon properly in the Storybook integration catalog. The catalog builds its card from `package.json`, which carried none of its metadata, so the card showed the scoped package name and the default Storybook icon, under no category and with no "Works with" frameworks. The manifest now has a `storybook` block — display name **Semantic Navigator** (the panel's own tab name), the Real A11y icon, and `react-native` as the one unsupported framework, since the preview reads the rendered DOM and works with any web renderer — and its keywords lead with `storybook-addon` and the `test` category, as the catalog requires. The npm description now says what the panel shows: the accessibility tree, heading outline and tab order of every story.
- 50aa57c: The Semantic Navigator panel keeps its mode on the way back from a Docs page, instead of starting over on **A11Y**.

  Storybook unmounts the panel on a Docs page, and clicking a component in the sidebar opens its Docs page first when it has one, so with the panel on **DOM**, moving to another component's story that way brought it back on **A11Y**. The panel now keeps both the view it shows and the mode the story is extracted in as Storybook addon state, for as long as the Storybook tab stays open, and a new panel asks for its first tree in the kept mode: **DOM** comes back as **DOM**, and **Tab** as **Tab** over the tree it was showing.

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

- 4ac71fe: The Semantic Navigator panel no longer covers Storybook's addon tab bar, and the story stops being extracted again while another addon tab is selected or the addon panel is hidden.

  From Storybook 10.1, a selected Semantic Navigator panel painted over the tab bar and the **Hide addon panel** button: a mouse click on Controls landed on the tree instead, so the only way back to another tab was the keyboard. That was the panel positioning itself against the whole addon area, which 10.1 stopped boxing in. It now fills its own tab, on every Storybook version.

  Storybook 10.1 also started rendering every addon panel at once, so the story went on being extracted and sent to the panel behind every other tab. The panel now asks for a tree only while it is on screen, its tab selected and the addon panel open, and goes idle as soon as it is not. That also makes a hidden panel idle on Storybook 9, where it never was.

  The tree is now always extracted in the mode the panel shows. A canvas reload used to leave the panel on **DOM** over an A11Y-mode tree, and on Storybook 9 a tab switch brought it back on **A11Y** over a DOM-mode one. On Storybook 9 the panel still comes back on **A11Y** after a tab switch, as it always has, but now over an A11Y tree.

  If you listen on the addon's channel events: `REQUEST_TREE` now carries the mode to extract in, `"a11y"` or `"dom"`.

- d734626: Remove the unused `.sn-native-consent-error` rule, and its dark-mode variant, from the shared tree stylesheet both packages bundle (`@real-a11y-dev/semantic-navigator-ui`'s `tree.css`). It styled the failure line of the opt-in step the Chrome extension had for native mode before native mode was on by default; the note about Chrome's debugging bar that replaced that step has no failure line, so nothing renders the class any more. No visible change for either package; recorded because the stylesheet ships inside both bundles, which are now slightly smaller.

## 0.1.0-beta.19

### Minor Changes

- c2936c2: The tree panel's `aria-controls` jump chips get a keyboard path. `Alt`+`J` follows the selected row's first link to the row it controls (`tab` → `tabpanel`), and pressed again moves on to its next link, so every chip is reachable. `Alt`+`Shift`+`J` goes back to the row the jump came from, or to the first row that controls this one. The chips sit outside the Tab order, so until now a keyboard user could not follow them at all. The key is matched on the physical `J` key or the character, so it works with macOS Option, which types a symbol, and on Dvorak or Colemak. The tree keeps its name, "Semantic tree", and lists the keys in `aria-keyshortcuts`; a jump to a row the search hides clears the search.

  A jump, by key or by clicking a chip, is now a selection like any other: it calls `onSelect` and `onNodeSelect`, so with `scrollHostOnSelect` the host page scrolls to the target, as it does for a click on its row.

### Patch Changes

- 7ba1177: Internal: the tree's `aria-controls` index is now built from a link list it shares with the Chrome extension's native tree. The tree's jump chips are unchanged.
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
- fa2ddad: Add `.sn-native-consent-banner`, `.sn-native-consent-actions` and `.sn-native-consent-error` classes (with dark-mode variants) to the shared tree stylesheet (`@real-a11y-dev/semantic-navigator-ui`'s `tree.css`), for the note the extension's side panel shows about Chrome's debugging bar the first time native mode reads a page. The `-error` class is styled but no longer rendered. Every consumer of that package bundles `tree.css` as a side effect regardless of which classes it actually renders, so this ships as a changeset even though the note itself is only ever rendered by the extension's side panel — not by anything `inspector` or `storybook-addon` render. A toolbar button marked `aria-disabled="true"` now looks and hovers like a disabled one. No visible change for either package, which mark none that way; recorded because real bytes ship into both bundles.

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

- fa829ac: Stop installing `@real-a11y-dev/testing` with the Storybook addon. The addon listed it as a runtime dependency, so `npm i -D @real-a11y-dev/storybook-addon` also downloaded `testing` (about 4 MB unpacked), but the addon never imports it: the preview extracts, observes and acts on the tree with the engine it bundles. The addon's built files are byte-for-byte the same; only its `package.json` loses the dependency. If your own stories or tests import `@real-a11y-dev/testing` and only worked because the addon installed it, add it to your project directly (`npm i -D @real-a11y-dev/testing`).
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

- f966427: Add Storybook 11 to the peer range, as `storybook: ^9.0.0 || ^10.0.0 || ^11.0.0-0`.

  The `-0` is load-bearing rather than cosmetic. Storybook 11 is still prerelease — `11.0.0-alpha.0` is the only 11.x published — and npm ranges exclude prereleases unless the range itself names one, so a plain `^11.0.0` would have matched no Storybook 11 that currently exists. Consumers on 11 would have kept getting a peer error from a range that claimed to support them.

  Nothing in the addon's code changed: it registers `types.PANEL` and imports `storybook/manager-api` / `storybook/preview-api`, all of which 11 still serves. The range was previously held back partly because the `TAB` addon type Storybook's release notes describe as removed is still present in the enum — that is accurate, but it does not apply to this addon, which never used `TAB`.

  Support for 11 is verified by type-checking and building against `11.0.0-alpha.0` — `tsc` resolves Storybook 11's own `manager-api`/`preview-api` declarations and checks the addon's usage against them. The package's unit tests mock `storybook/preview-api`, so they pass under 11 without exercising it and are deliberately not cited as evidence. Re-checked by a new advisory CI job that installs `storybook@next`, so a breaking change in 11 shows up as a CI signal rather than in a consumer's install. It remains provisional while 11 is in alpha: verified, not guaranteed.

- f966427: Support Storybook 9 and 10; drop Storybook 8. The manager entry now imports `storybook/manager-api` and the preview entry `storybook/preview-api`, replacing `@storybook/manager-api` and `@storybook/preview-api`. Storybook 9 folded those packages — along with `@storybook/theming` — into the `storybook` package as subpath exports; the standalone packages stopped publishing at 8.6, so the addon was broken on Storybook 9 and 10 as well as unready for 11. `storybook@8` exposes no equivalent subpath, so one build cannot serve both sides of that split: the peer range becomes `storybook: ^9.0.0 || ^10.0.0` and the `@storybook/manager-api`, `@storybook/preview-api` and `@storybook/theming` peers are gone. A single `storybook` dependency is now all a consumer needs — remove those three if a Storybook 8 setup left them behind. Storybook 11 is handled in a separate changeset in this same release, which adds it to the range as `^11.0.0-0`. Projects that must stay on Storybook 8 should pin `@real-a11y-dev/storybook-addon@0.1.0-beta.16`.
- 36e4f14: Storybook addon: stop re-publishing a tree that has not changed.

  The preview emitted `TREE_UPDATED` on every debounced `DomObserver` fire, shipping every node with its full `dom`/`a11y`/`interaction`/`ui` sub-objects across the iframe boundary and re-rendering the whole panel — even when the mutation extracted to an identical tree. The fires this saves are the high-frequency ones: inline `style`/`transform` churn (a CSS animation, an open menu repositioned every scroll frame) and mutations inside a hidden or `aria-hidden` subtree, which the walk skips entirely.

  The preview now compares each extraction against the last one it published (`mode` included, `extractedAt` excluded) and stays quiet when they are byte-identical. Extraction itself is unchanged and still runs on every fire, so highlight element refs stay fresh. The first publish after the panel opens and after a story renders is always sent, as is one whose `mode` differs from the last published (re-selecting the mode the panel is already in changes nothing, and stays quiet like any other no-op).

  **Breaking change.** `TREE_UPDATED` now fires on changes to the tree rather than on every debounced DOM mutation, so code listening on the channel directly receives strictly fewer events and `payload.extractedAt` no longer advances while a story mutates without semantic effect.

  _Migration:_ if you were using `TREE_UPDATED` as a DOM-mutation heartbeat or as a liveness signal, observe the DOM yourself instead — `DomObserver` from the core engine is what the addon uses. Anything that renders the payload (the normal case, including the bundled manager panel) needs no change: the events you stop receiving are the ones that would have rendered the same thing twice.

  Note the limits, so this is not mistaken for a general mutation filter: `class` is a key attribute and lands in `dom.attributes`, so a class toggle still publishes, and a re-render that replaces elements rather than patching them in place mints fresh node ids and so publishes too.

### Patch Changes

- cb16d62: Bound the `react` / `react-dom` peer ranges to the majors these packages are built against: `^18.0.0 || ^19.0.0`, previously `>=18`.

  `>=18` accepted React 20 and every major after it sight unseen. A consumer landing on such a major would have installed cleanly and met the breakage later, as a runtime fault or a type error with nothing at install time pointing at the cause. The bounded range makes it fail the peer check instead — an `ERESOLVE` error on npm, a warning on pnpm and Yarn — naming the version that isn't supported.

  **No effect on any React release that exists today.** React's newest published major is 19, and neither range matches a pre-release (semver only matches a prerelease when a comparator shares its exact version tuple), so `>=18` and `^18.0.0 || ^19.0.0` resolve identically for every version on npm — including canaries and RCs. The two diverge only at `20.0.0`. Nothing to migrate.

  This brings both packages in line with every other peer the suite publishes (`playwright: ">=1.49.0 <2"`, `@jest/expect: ">=29 <31"`, storybook `^8.0.0`), and `scripts/react-peer-range.test.mjs` now holds the two manifests to one range so they cannot diverge from it — or from each other — without an edit that says so.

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

- 99f4e8c: Stop rebuilding the whole tab sequence on every search keystroke in the tab-sequence view. The tree walk behind `getTabSequence` now sits in its own memo keyed on the nodes, so a keystroke re-runs only this view's filter over the already-computed sequence instead of re-walking the tree. No change to what the view renders.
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

- eccb0b8: Stop the tree panel redoing per-row work on every keystroke.

  Keyboard navigation looked the selected row up with a linear `indexOf` over the whole visible list on each keypress, and ArrowRight scanned that list once per child to find the first visible one — so arrow-key cost grew with the size of the expanded tree. Both now read an id→index map built once per visible list.

  The `aria-controls` jump chips were also rebuilt inside the render loop: every rendered row re-resolved each link's target node and reformatted its label on every render, including renders that only moved the selection. They are now resolved once per tree, so an unchanged row is handed the same chip data across re-renders.

  Rendering is unchanged — same rows, same chips, same navigation.

- e41d5cd: Add a `.sn-native-capability-banner` class (with a dark-mode variant) to the shared tree stylesheet (`@real-a11y-dev/semantic-navigator-ui`'s `tree.css`), replacing an inline-styled banner that ignored the theme. Every consumer of that package bundles `tree.css` as a side effect regardless of which classes it actually renders, so this ships as a changeset even though the banner itself is only ever rendered by the extension's dev-only native-tree view — not by anything `inspector` or `storybook-addon` render today. No visible change for either package; recorded because real bytes ship into both bundles.
- Updated dependencies [b3c3ff2]
- Updated dependencies [37e82f8]
- Updated dependencies [d0cb634]
- Updated dependencies [a6d9e15]
- Updated dependencies [dca8553]
- Updated dependencies [b27960e]
- Updated dependencies [4ec846c]
- Updated dependencies [2aa2c5c]
- Updated dependencies [2aa2c5c]
- Updated dependencies [3bab2a7]
- Updated dependencies [8348641]
- Updated dependencies [da7117e]
- Updated dependencies [ce0ab40]
- Updated dependencies [ef464bd]
- Updated dependencies [f9c5c41]
- Updated dependencies [64cf782]
- Updated dependencies [daab90a]
- Updated dependencies [a695e13]
- Updated dependencies [8346959]
- Updated dependencies [f84f589]
- Updated dependencies [8346959]
  - @real-a11y-dev/testing@0.1.0-beta.17

## 0.1.0-beta.16

### Minor Changes

- 5b58757: Add `label-title-only`, an axe-aligned warning for form controls whose only label is `title` or `aria-describedby`.

  `no-unlabeled-interactive` still fails only on an empty accessible name — glyph buttons and `title=` on a `<button>` pass, matching axe `button-name`. Placeholder-only inputs are out of scope for the new rule, matching axe. The new id is selectable via `collectFindings` / `--rules` / `audit_page`; `assertNoUnlabeledInteractive` is unchanged.

### Patch Changes

- 2f811cb: Point the close-tab button's focus ring at a custom property that exists. The
  shared `tree.css` these packages bundle styled `.sn-close-tab-btn:focus-visible`
  with `outline: 2px solid var(--sn-focus-ring)`, but no stylesheet in the repo
  ever declared `--sn-focus-ring` — every other `:focus-visible` rule uses
  `--sn-border-focus`. An undefined custom property is invalid at computed-value
  time, so the whole `outline` declaration was discarded and the property fell
  back to `none`, suppressing the browser's own focus ring along with the intended
  one. The control the rule applies to is rendered by the extension's page header,
  so the visible fix lands there, but the broken declaration shipped in every
  bundle of the stylesheet. `tree.css.test.ts` now fails if any `var(--…)` in the
  stylesheet names a property that is declared nowhere and has no fallback.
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

- 43364f5: Internal stylesheet change, no behaviour change for these packages. The shared
  `tree.css` they bundle gains collapse rules for live-region containers that are
  mounted while still empty (`.sn-search-count:empty`, `.sn-live-log:empty`) and
  splits the action-feedback bar's paint onto an inner `.sn-action-feedback-text`
  so its flash still replays. Only the Chrome extension renders those containers
  today, so nothing these packages render changes; the inspector's size budget
  moves 33.5 kB → 33.8 kB to cover the added rules.
- c26c0a1: Fix the row highlight that plays after a cross-link jump. The shared `tree.css`
  these packages bundle declared `@keyframes sn-flash` twice — once as the
  accent-background flash for `.sn-node--flash`, and again further down as the
  slide-up used by the action-feedback bar and the live-announcement log. The last
  declaration of a name wins in CSS, so the row that a cross-link chip jumped to
  translated a full row height up from below over 700ms instead of tinting and
  fading in place. The node flash is now `@keyframes sn-node-flash`, leaving the
  slide-up to its two intended callers.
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

- Updated dependencies [69a9f90]
- Updated dependencies [56d5eb2]
- Updated dependencies [e24f436]
- Updated dependencies [2c525d7]
- Updated dependencies [5b58757]
- Updated dependencies [562d600]
- Updated dependencies [fdaf6d6]
- Updated dependencies [d687614]
- Updated dependencies [19e0fe8]
  - @real-a11y-dev/testing@0.1.0-beta.16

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

- c8cf5a3: fix(ui): cancel the virtualized tree's pending re-measure frame on teardown. The ResizeObserver defers its re-measure by one `requestAnimationFrame`, and `disconnect()` does not cancel a frame already queued — so in a real browser the callback could still run after the component went away. The frame is now cancelled with the observer. (Test-only companion: every jsdom suite that renders Preact now shares one raf/cancelAnimationFrame setup file, so Preact's own scheduler can't throw after environment teardown.)
- Updated dependencies [e5ea95a]
- Updated dependencies [1e64037]
  - @real-a11y-dev/testing@0.1.0-beta.15

## 0.1.0-beta.14

### Patch Changes

- Updated dependencies [680efd2]
  - @real-a11y-dev/testing@0.1.0-beta.14

## 0.1.0-beta.13

### Patch Changes

- Updated dependencies [f54f398]
- Updated dependencies [80d2b02]
  - @real-a11y-dev/testing@0.1.0-beta.13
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

### Patch Changes

- 96aee1f: Preserve the user's tree expand/collapse across live DomObserver updates. `TreeView` (inspector / `<SemanticNavigator>`) and the Storybook manager panel now run `preserveExpandedState` before adopting a new extraction — without it, a11y-mode rebuilds reset every node to the depth heuristic, so a collapse-all (or any deep expand) snapped back on the next host-page mutation. New export: `preserveExpandedState(prev, next)`. Inspector and storybook-addon are re-released because they bundle the UI package (inspector size budget 32.5 → 32.6 KB gzipped).
- 0aa67f4: Let keyboard users decrement sliders/spinbuttons. The ▼/▲ stepper buttons are mouse-only (`tabIndex={-1}`), and Enter always hit `getPrimaryAction` which prefers `increment` — so a keyboard-only panel user could raise a value but never lower it. `+`/`=` now increment, `-`/`_` and `Shift+Enter` decrement (tree + form filtered list).
- a67fd38: fix(ui): silence the benign "ResizeObserver loop completed with undelivered notifications" warning from the virtualized tree. The observer's re-measure now defers to a single `requestAnimationFrame`, breaking the synchronous observe→setState→relayout loop that Chromium reports (and which showed up in the extension's Errors panel). No behavior change to virtualization.
- Updated dependencies [e4e9c89]
- Updated dependencies [cd20458]
- Updated dependencies [229c5ac]
- Updated dependencies [c15960d]
- Updated dependencies [4aa1036]
- Updated dependencies [b304069]
- Updated dependencies [2f2ab7b]
- Updated dependencies [1ef740a]
- Updated dependencies [3b4967b]
- Updated dependencies [4d982ce]
- Updated dependencies [4eff732]
- Updated dependencies [a4cfac8]
- Updated dependencies [3ab20f2]
  - @real-a11y-dev/core@0.1.0-beta.12
  - @real-a11y-dev/testing@0.1.0-beta.12

## 0.1.0-beta.11

### Minor Changes

- 907c68e: Add `LiveTreeExtractor` for incremental DOM and accessibility tree updates.

  `@real-a11y-dev/core` now exposes a `LiveTreeExtractor` class that keeps the
  previous extraction in memory and re-extracts only the dirty subtrees reported
  by `DomObserver`. It falls back to a full extraction when a mutation can affect
  non-local accessibility state (modal/portal scope, `id`, `aria-labelledby`,
  `aria-describedby`, `for`, etc.). The result is the same `ExtractionResult`
  shape as `extractA11yTree` / `extractDomTree`.

  `DomObserver` callbacks now receive an optional `TreeChange` payload containing
  the accumulated `MutationRecord`s and synthetic dirty roots from `input`/`change`
  events, which `LiveTreeExtractor.refresh(change)` consumes.

  The Chrome extension, React `useSemanticTree` hook, and Storybook addon preview
  have been wired to use `LiveTreeExtractor` so live updates avoid a full page
  re-extraction when only a small region changed.

- f9e35c2: Make Storybook preview extraction lazy: the DomObserver / LiveTreeExtractor only run while the Semantic Navigator panel is open. The manager emits `REQUEST_TREE` on mount and `STOP_TREE` on unmount. After a canvas/iframe reload the preview emits `PREVIEW_READY` so an already-open panel can re-request without listening to every `storyRendered` (which would double-extract). `storyRendered` / `storyChanged` in the preview no longer start the pipeline unconditionally — registering the addon no longer means every Controls-driven or animated story pays full-tree extract + channel `postMessage` cost while you're on another tab. Custom channel listeners that assumed always-on `TREE_UPDATED` should open the panel (or emit `REQUEST_TREE`) to start receiving updates.

### Patch Changes

- Updated dependencies [1d0eef0]
- Updated dependencies [7f93f92]
- Updated dependencies [6a658fe]
- Updated dependencies [cafe048]
- Updated dependencies [725fcc0]
- Updated dependencies [e2eca34]
- Updated dependencies [96cb0ee]
- Updated dependencies [7a9b870]
- Updated dependencies [f2532e5]
- Updated dependencies [ad8edc1]
- Updated dependencies [d657f66]
- Updated dependencies [1c8a523]
- Updated dependencies [acb8931]
- Updated dependencies [17f8df4]
- Updated dependencies [d693a00]
- Updated dependencies [35e99e6]
- Updated dependencies [907c68e]
- Updated dependencies [7d8324d]
- Updated dependencies [1a3d813]
- Updated dependencies [19e9fc2]
- Updated dependencies [a32632a]
- Updated dependencies [a12e7f2]
- Updated dependencies [e2df9ec]
- Updated dependencies [beae032]
- Updated dependencies [0a7a821]
- Updated dependencies [13bacb2]
- Updated dependencies [bfec7a0]
- Updated dependencies [c9c5076]
- Updated dependencies [0e7ffc4]
  - @real-a11y-dev/testing@0.1.0-beta.11
  - @real-a11y-dev/core@0.1.0-beta.11
  - @real-a11y-dev/semantic-navigator-ui@0.1.0-beta.11

## 0.1.0-beta.10

### Patch Changes

- Updated dependencies [d8eaaf7]
- Updated dependencies [7a56937]
- Updated dependencies [fcd4bc9]
  - @real-a11y-dev/testing@0.1.0-beta.10
  - @real-a11y-dev/core@0.1.0-beta.10
  - @real-a11y-dev/semantic-navigator-ui@0.1.0-beta.10

## 0.1.0-beta.9

### Patch Changes

- Re-release so the bundled `@real-a11y-dev/core` picks up the modal-dialog scoping fix (#107 — only pivot to genuinely modal dialogs, not any `role="dialog"`). Both packages inline core at build time (`tsup` `noExternal`), so a rebuild is required to ship the fix — a version-only bump of core wouldn't reach them.
- Updated dependencies [3607ac4]
  - @real-a11y-dev/core@0.1.0-beta.9
  - @real-a11y-dev/testing@0.1.0-beta.9
  - @real-a11y-dev/semantic-navigator-ui@0.1.0-beta.9

## 0.1.0-beta.7

### Patch Changes

- Updated dependencies [8c230cb]
- Updated dependencies [c7af39c]
- Updated dependencies [7df0e4d]
- Updated dependencies [088a142]
- Updated dependencies [771f034]
- Updated dependencies [7df0e4d]
- Updated dependencies [194b6ad]
- Updated dependencies [1270667]
  - @real-a11y-dev/core@0.1.0-beta.7
  - @real-a11y-dev/testing@0.1.0-beta.7
  - @real-a11y-dev/semantic-navigator-ui@0.1.0-beta.7

## 0.1.0-beta.6

### Patch Changes

- cdb26ca: Fix the Storybook addon reporting "Empty tree" (and missing live state
  updates) for stories that render multiple sibling root elements. The
  previous root picker used `firstElementChild` of `#storybook-root`,
  which lands on React Aria's collection-builder `<template>` for
  patterns like `<Tree>`, `<ListBox>`, and `<ComboBox>` — the extractor
  walked an empty subtree and the `DomObserver` scoped to that template
  never fired re-extracts on selection changes.

  `getStoryRoot` (now a pure `pickStoryRoot(doc)` helper for testability)
  filters out non-rendered tags (`<template>`, `<script>`, `<style>`,
  `<noscript>`) when deciding the root:
  - **Exactly one real child** → use it (preserves the clean tree for
    plain single-root stories like `<Button>`).
  - **Zero or 2+ real children** → use `#storybook-root` itself so the
    observer sees all siblings (React Aria patterns, React Portal
    hoisting, empty mid-render, etc.).

  Adds 8 regression tests in `pick-story-root.test.ts` covering each
  branch.

- Updated dependencies [488ca27]
- Updated dependencies [edf86b6]
- Updated dependencies [d583a91]
- Updated dependencies [80dc889]
- Updated dependencies [a44004c]
- Updated dependencies [c2fb61b]
  - @real-a11y-dev/core@0.1.0-beta.6
  - @real-a11y-dev/semantic-navigator-ui@0.1.0-beta.6
  - @real-a11y-dev/testing@0.1.0-beta.6
