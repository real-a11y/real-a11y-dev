# @real-a11y-dev/cli

## 0.1.0-beta.17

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

- fc7a73c: `--root <selector>` is back on the commands that read Chromium's accessibility tree: `audit`, `inspect`, `tree`, `outline` and `list` read one element and what it holds instead of the whole page. Since the move to Chromium's tree they refused the flag (`reads Chromium's whole-document accessibility tree, so there is nothing for --root to scope`), and a config's `rootSelector` and `defaults.root` were warned about and ignored.

  ```sh
  real-a11y tree  http://localhost:3000 --root main
  real-a11y audit http://localhost:3000 --root "#checkout"
  ```

  - **Every line of a scoped tree is the whole tree's line.** The page is read whole and cut at the element, so roles, names and withheld values are what an unscoped read prints. The selector is `document.querySelector`'s: the first match in the page's own document. What is inside follows Chromium's tree, so a `<video controls>`'s buttons, an `<iframe>`'s document and what the root owns through `aria-owns` come with it. A bare `<div>` prints what it holds from the left margin.
  - **The scope never widens.** An overlay mounted outside the root is not in a scoped read, and behind an open modal dialog the scoped tree is empty, as Chromium's is.
  - **A selector that names nothing is an error**, exit `2` (a failed page in a multi-page `audit` or a `snapshot`), with the selector in the message as you gave it: `--root "#nope"`, or `rootSelector "#nope"` for one from a page list. So is one that is not valid CSS, and a page that keeps replacing the element while it is read.
  - **A root with nothing in the tree reads as empty, with a warning.** An element hidden from assistive technology, an inert one, one behind an open modal dialog and an empty one (a mount point read before the app rendered) have nothing to read. The exit code is what it would be, and stderr says `warning: --root "#app" has nothing in the accessibility tree (the element is empty, hidden, inert, or behind an open modal dialog), so nothing was read.`
  - **`html`, `:root` and any selector that names the document's own `<body>` or `<html>` read the whole page**, and are reported as the whole page: no root on the report, and the whole page's identity.
  - **A scoped report says so.** `audit` and `inspect` print `Root: main` above a page's findings, `--format json` carries `root` on the page (also for `tabs --root`), and `snapshot --format md` prints it under the page's heading. The outputs that name a page on one line put the root beside it, `Checkout (root: main)`: the workflow annotations and step summary, the JUnit suite and its cases, and each SARIF result's message. `--format jsonl` carries a `root` key on a scoped page's lines. A read of the whole document prints what it printed before in every one.

  **Config routes are read at their own root again.** `audit` and `snapshot` read each `urls` entry at its `rootSelector`, else at `defaults.root`, else whole. An `A11Y_PAGES` entry takes `rootSelector` too; it was dropped without a word before. Both commands now apply `defaults.root` the same way, including to a URL typed on the command line and to `A11Y_PAGES`, so one route is read at one root by both. A typed `audit --root` overrides both for the run. `snapshot` takes no `--root`: it refuses a typed one, naming `rootSelector` as what scopes it. `inspect`, `tree`, `outline` and `list` take `defaults.root` as their default `--root`. The warnings about a `rootSelector` or `defaults.root` that could not apply are gone.

  **A root is part of a page's identity. If your config sets `rootSelector` or `defaults.root`, your next run differs from your last one:**

  - The page is read at that element, so findings outside it leave the report.
  - Its derived `id` carries the root (`/checkout#⟨form⟩`), and so does the fingerprint of every finding on it. A baseline entry for that page goes stale (`snapshot --update-baseline` rewrites it), and a `diff` against an artifact captured before this release reports the page as removed and added rather than changed. `diff` says when that is why, on stderr and in the report: `a page was captured at a different root on each side, so the two captures are compared as different pages: Checkout (body → form)`. An explicit `id` is kept as written. With one, `diff` joins the two captures and says that what is outside the smaller root reads as added or removed.
  - One URL listed twice at two roots is two pages again. It was refused as a duplicate while both entries read the whole document.

  **A page that cannot be read no longer costs its baseline or reads as a fix.** A root that stops matching is a new, ordinary way for one page of a run to fail, so two things a failed page did are fixed for every failed page, whatever failed it:

  - `snapshot --update-baseline` writes nothing when a page could not be read. It exits `2`, as it did, and now names each page and why: `--update-baseline wrote nothing: 1 of 4 pages could not be read, and a baseline rebuilt without it would drop every finding accepted there, notes included`. It used to rewrite the baseline without that page's entries and their notes, and then exit `2`. A run gated on the baseline (`snapshot --baseline`, `diff --baseline`) no longer reports that page's entries as stale, with advice to prune them.
  - `diff` pairs a failed capture with the page's last good one even when the two are keyed on different roots, and reports the page as not compared, with the failure. A `rootSelector` that named the document's own `<body>` is keyed on the route alone, and on the selector once it matches nothing; that pair used to read as one page removed with every finding fixed, and one added.

  The act commands (`interact`, `click`, `type`, `focus`) still take no `--root` and still say so, in new words: they act on the whole page, and `--nth` picks between matches.

  `diff --format md` escapes its capture notes, which can now name a page and its root.

  `mcp` re-releases the bundled engine. `BrowserSession.nativeTree()`, which it re-exports, accepts `rootSelector`, and as of this release its tools take a `rootSelector` of their own.

- 48a6b04: The CLI says so when a modal dialog made the audit skip the missing-`<h1>` and missing-`<main>` checks, in every format, and `diff` no longer reads a skipped check as a fixed finding.

  While a modal dialog is open, Chromium's tree holds only the dialog, so those two checks can't run. The audit now skips them (the testing and MCP entry on skipped checks has the detail). In the CLI, each skip is shown in its format's own way:

  - **`audit` and `inspect`:** a `Skipped: Not checked: Missing <h1> — …` line under the page. In `--format json` it is a `skipped` array on the page, and under GitHub Actions a `::notice` annotation and a line in the job summary.
  - **`snapshot`:** the artifact records each page's skips as an optional `skipped` array of `{ rule, message }`; an artifact without it stays valid. `--md` prints a `- Skipped: …` line. `--format junit` writes a `<testcase>` with `<skipped/>`. `--format jsonl` writes one line per skip, flagged `"skipped": true`, with no severity or fingerprint. `--format sarif` writes a `level: "note"` entry in `invocations[0].toolExecutionNotifications`, tied to its rule, not a result.
  - **The gate:** a skip is not a finding. It never counts in the totals and never trips `--fail-on`.
  - **Baselines:** an entry for a check the capture skipped is neither reported stale nor pruned by `--update-baseline`. It is kept as it is, note included.
  - **`diff`:** a check one side skipped is left out of both sides and listed as `not compared: Missing <h1> — the check was skipped on the PR (a modal dialog was open), so it reads as neither fixed nor new`. In `--format json` it is `notCompared` on the page. A base with a real `Missing <h1>` no longer reads as fixed by a PR captured with a dialog open, and the reverse no longer reads as new or fails the gate.

  **`@real-a11y-dev/mcp`:** `export_checkpoint` writes a checkpoint's skips into the artifact and `import_checkpoint` restores them, so a checkpoint captured with a dialog open exports again instead of being refused. `diff_findings` and `diff_checkpoints` print the same `Not compared: …` lines as before, now from the shared diff.

  **`@real-a11y-dev/testing`:** it bundles the audit engine, which gains an internal one-pass entry point used by the CLI and MCP. Its own output doesn't change.

- b404dc0: A `urls` entry in `a11y.config.json` takes its own `storageState`, so one `audit` or `snapshot` run covers a site's signed-in and signed-out pages: one report, one baseline. The path resolves from the config's directory, as `defaults.storageState` does, and `null` reads the page signed out even when the default sets a session:

  ```json
  {
    "defaults": { "storageState": ".auth/member.json" },
    "urls": [
      { "name": "dashboard", "url": "http://localhost:3000/dashboard" },
      {
        "name": "sign-in",
        "url": "http://localhost:3000/login",
        "storageState": null
      },
      {
        "name": "customer view",
        "url": "http://localhost:3000/account",
        "storageState": ".auth/customer.json"
      }
    ]
  }
  ```

  Pages that need different sessions are read in separate browser contexts, one per distinct session, so no cookie one page sets reaches a page read with another. Each context is pinned to the origins of its own pages plus `--audit-origin`. Pages are still reported in list order. An `A11Y_PAGES` entry takes `storageState` too, resolved from the directory the command runs in.

  - A typed `--storage-state` overrides every page's own for that run, as a typed `audit --root` overrides a page's `rootSelector`.
  - A page's own `storageState` beside `--cdp` or `--session` (including `defaults.session`) exits `2`, naming the page: neither can read a page in a session of the config's choosing.
  - A missing or malformed per-page file exits `2` before any browser launches.

  Not a breaking change: a config without per-page `storageState` opens the one session it always did, and its output is unchanged, so saved snapshots don't churn.

- b49c822: Run your own script in each page before the page's own scripts load, for state your tests set up before they navigate and a saved session can't carry, such as a `sessionStorage` key a dev-only mock layer reads.

  **CLI.** `--init-script <file>` on every browser command, `defaults.initScript` in `a11y.config.json` (resolved from the config's directory), and an `initScript` on a `urls` or `A11Y_PAGES` entry, which runs after the run's script (`null` leaves `defaults.initScript` out of that page). The script runs on every load of the tab the command opens, including a page a step navigates to. Beside `--cdp` only a typed `--init-script` runs, in that tab only: `--cdp` drops `defaults.initScript` with a warning and refuses a page's own `initScript`, so a committed config can't run a script in your own signed-in browser. Pages that run different scripts are read in separate browser sessions.

  **MCP.** `REAL_A11Y_MCP_INIT_SCRIPT`, a path the operator sets, runs the script in every page the server opens. It is never a tool parameter.

  A missing or unparsable script fails before a browser starts: the CLI exits `2`, and the MCP server refuses to start. A script that throws in the page's top frame leaves the page in its default state, so that page isn't read: the CLI exits `2`, and `open_page` fails, naming the script and what it threw. A page's own `initScript` beside `--session` exits `2`, and a `--session` started with one script refuses a run that brings another. Each script runs in its own function scope, so it leaves anything for the page on `window` or in storage.

  No existing output changes, and saved snapshots don't churn: without a script, every page loads as before.

  `@real-a11y-dev/testing` bundles the browser session code this adds to, and nothing in its own API or output changes.

- 7201e5e: `snapshot --format junit` now writes a `<failure>` only for a finding that fails the run, so the test report and the exit code agree.

  Before, every unsuppressed finding was a `<failure>`. With `--fail-on error`, a page with only warnings exited `0` while a CI test report built from the same file (Jenkins, GitLab, Azure DevOps) showed failed tests. Now a finding below `--fail-on` is a `<skipped>` case, as a baselined finding already was, with a message that says why:

  ```xml
  <testcase name="heading-order" classname="https://example.com/">
    <skipped message="below --fail-on error (warning): Missing &lt;h1&gt;: … [v1:…]"/>
  </testcase>
  ```

  It stays in the report and in the `skipped` counters. The cases that still fail keep their severity in `type`, and the `tests`, `failures` and `skipped` counts on each `<testsuite>` and on `<testsuites>` follow the change. With `--fail-on warning` every unsuppressed finding still fails. With no gate (`--fail-on never`, `snapshot`'s default) the report is the only verdict, so every unsuppressed finding still fails too. `sarif`, `json`, `jsonl` and `md` are unchanged.

  **Breaking change.** Only `--format junit` with `--fail-on error` changes: warnings move from `failures` to `skipped`. If your CI relied on the JUnit report failing on warnings while the exit code didn't, pass `--fail-on warning`, which makes both fail on them.

- c34241d: The timeline flags a live region that came into view already holding its text. A region out of the accessibility tree when last read, hidden by its own `hidden`, `display: none`, `visibility: hidden`, `inert` or `aria-hidden` or by a container's, and then shown holding its message, ends its announce line in `{revealed}`, sharing the block with `{live=…}`:

  ```
  announce  status "Saved." {revealed}
  announce  generic "3 results" {live=polite, revealed}
  ```

  The common case is a status hidden while it is empty, with `.message:empty { display: none }` (Tailwind's `empty:hidden`) or a `hidden` attribute the script removes as it writes the message. Assistive tech meets such a region and its message at once, as it meets one inserted with its text, and most screen readers announce neither. Keep the empty region in the accessibility tree, visually hidden if it must take no space, and write the message into it. The CSS form shows in jsdom too, which applies a page's `<style>` rules, as well as in the Playwright adapter's `recordTimeline`, the CLI and MCP.

  It follows `{inserted}`'s rules: an `alert`, and a region inside one, prints no flag, nor does a region shown inside a live container that was already showing, which announces it. A region inserted and shown in one step prints `{inserted}`. A region added to a container the same step revealed now prints `{inserted}`, where the container used to count as one already on the page. A region a sibling's change alone shows holding its text (`[aria-expanded="true"] + .message`) now prints a line, flagged, where it used to print nothing.

  **Breaking change** for committed timelines: a line for a region revealed holding its text gains `{revealed}`, including a region shown from behind `inert` or `aria-hidden` content above it with text it gained meanwhile, and a line for a region added to a just-revealed container gains `{inserted}`. Check the message is heard before you re-record the snapshot, or keep the region in the tree and write into it.

  In `cli`, `timeline stop` prints the same flag, and with `--format json` the announce event carries `revealed: true`, set for an `alert` too, whose line leaves it off. `mcp`'s timeline tools print it, and with `events: true` carry the field. In `storybook-addon`, the Semantic Timeline panel marks the token as it marks `{inserted}`, its key explains it, and a reading's marks can include `"revealed"`. `inspector` and `react` bundle the changed recorder but record no timeline: their output doesn't change.

- 40a4bd9: `snapshot --update-baseline` no longer drops `-o` without a word.

  The command writes the baseline and no report, so `-o` had nothing to write. It was accepted and then ignored, and the baseline went to the default path instead. Now `--update-baseline -o <file>` exits `2` before the browser opens, with a pointer to `--baseline <file>`, the flag that chooses where the baseline goes. That is also the path the gating run reads it back from. `A11Y_SNAPSHOT_OUT` only gets a warning on stderr, since a CI job often sets it once for every step.

  The baseline write now prints one line, `baseline <absolute path>: +N new, -N stale`. The old line gave the path as typed, and a second `report written to …` line misnamed the baseline as a report. Where the baseline goes is unchanged: `--baseline`, else the config's `defaults.baseline` (relative to the config file), else `.a11y-baseline.json` in the working directory.

  **Breaking change.** `snapshot --update-baseline -o <file>` used to exit `0` and now exits `2`. Drop `-o`, and pass `--baseline <file>` if the baseline should go somewhere other than the default. A script that parses the stderr line now gets an absolute path.

- 11350c7: `snapshot --update-baseline` no longer ignores `--format`, `--md` and `--only` without a word.

  The command writes the baseline and no report, so those flags had nothing to shape. They were accepted and then ignored. Now each one exits `2` before the browser opens, naming the flag: `--update-baseline writes the baseline, not a report — --format json has nothing to shape`. This is the same rule `-o` already follows. A config's `defaults.format` is not applied to an `--update-baseline` run, so a config that sets it keeps working.

  **Breaking change.** `snapshot --update-baseline` with `--format`, `--md` or `--only` used to exit `0` and now exits `2`. Drop the flag: the baseline file is the same either way.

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

- b05f4da: `exclude` leaves part of the page out of a read: a dev overlay, a chat widget, a staging banner. `audit_page`, `inspect_page`, `get_semantic_tree`, `get_heading_outline`, `get_tab_order`, `list_elements`, `checkpoint_findings`, `checkpoint_tree`, `click_element`, `focus_element` and `type_text` take it, a list of CSS selectors:

  ```json
  { "exclude": ["#dev-overlay", ".chat-widget"] }
  ```

  ```
  Excluded: #dev-overlay (1 element)
  Excluded: .chat-widget (0 elements)

  h1 Orders
  ```

  - **Every match goes, with everything in it**, and the rest is read as the page. The selector is `document.querySelectorAll`'s, in the page's own document and not inside an `<iframe>` or a shadow root. One that matches nothing says `(0 elements)` and is not an error.
  - **The audit is still the page's.** Unlike `rootSelector`, it can say the page has no `<h1>`. A name computed from excluded content is kept, as a screen reader still reads it, and `get_tab_order` numbers the stops that are left with no gaps.
  - **Checkpoints remember the list**, through an export and an import. `diff_findings` and `diff_tree` take no `exclude` of their own and leave out what their checkpoint did, so a change in the overlay is never in the diff. `diff_checkpoints` says when the two sides left out different things.
  - **An act tool picks its target from what is left**, so a button that shares its name with one in the overlay is no longer ambiguous, and one inside the overlay is refused: `The button named "Switch variant" is inside what exclude leaves out, so it can't be acted on.` Without `exclude` an act tool looks at the whole page, as before.
  - **A selector is held to `rootSelector`'s grammar.** `input:checked (1 element)` would say what was chosen, so a selector on an element's state is a tool error, refused before the page is read.

  A call without `exclude` answers what it answered before. `start_timeline` takes none: a timeline covers the whole page.

  `cli` re-releases the bundled `snapshot` and `browser`, where the wording of its `Excluded:` lines now lives so both say the same; nothing it prints changes.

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

## 0.1.0-beta.16

### Minor Changes

- f559336: `real-a11y timeline stop` now prints what was done on the page between `start` and `stop`, beside where focus went and what was announced: a `click` line for a click the page received (`real-a11y click` sends one), a `press` line for a key that types no text, and a `type` line naming the field typed into (`real-a11y type` sends one), never the characters. `--format json` carries the same events. The config's `redact` patterns apply to a click or type line's target as they do to a focus line's. A script that compares `timeline stop` output to a fixed string gains these lines.

### Patch Changes

- 2a8c3f9: A `<label>` now names a `<button>` in the DOM-produced tree, ahead of the button's content and `title`, as HTML-AAM specifies and Chromium does. `<label for="size">Size</label><button id="size" role="combobox">Medium</button>` was an unnamed combobox, and is now `combobox "Size"`; `<label for="t">Tone</label><button id="t">Warm</button>` is `button "Tone"`, not `button "Warm"`. A label with no `for` names only its first labelable descendant, so a button beside the field it names keeps its own content. This reaches `testing`'s DOM snapshots, the `inspector`, `react` and `storybook-addon` panels, the CLI's `tabs` and the MCP's `get_tab_order`. Trees read from Chromium (the CLI's `tree` and `audit`, the MCP's other tools) already named these buttons and do not change.
- a80954a: Opening or closing a modal `<dialog>` is diffed again instead of being reported as a navigation.

  **mcp:** `diff_tree` printed "The page navigated (or reloaded) … no diff available" when a `showModal()` dialog opened or closed between `checkpoint_tree` and the diff, with the same URL on both sides. While a modal is open the rest of the page is inert and leaves Chromium's tree, so the two trees shared no element, which the check took for a new document. It now compares the document's own identity, so the diff shows what a screen reader gained and lost: `+ dialog "Edit order"` and the page behind it removed when the dialog opens, and the reverse, `status "Order saved."` included, when it closes. The same holds for an `inert` wrapper set or cleared around the whole page. A real navigation or a reload is still reported as one.

  **cli:** `interact` had the same fault: a step that opened or closed a modal dialog reported "A step navigated (or reloaded) the page" and set `navigated: true` under `--format json`. It now prints the diff and `navigated: false`.

  **testing, inspector, react, storybook-addon:** a native tree's `source` can now carry `document`, the id of the document it was read from. These packages' own output doesn't change; they carry the shared tree type.

- fd8dac3: `aria-labelledby`, `aria-describedby`, `aria-owns`, `aria-controls`, `aria-activedescendant` and `popovertarget` now resolve inside a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it, the way `<label for>` already does. Inside a detached `<div>`, `<span id="lbl">Size</span><input aria-labelledby="lbl">` was an unnamed `textbox` and is now `textbox "Size"`; `aria-describedby` now gives the description, a `<form aria-labelledby>` is now a `form` rather than `generic`, and an `aria-owns` owner now gives a tree item its level. (`<input list>` is unchanged: a detached input still finds no `<datalist>`, as in Chromium.) The fixture's own root counts as a target. The lookup also no longer reaches into the page: a detached control whose `aria-labelledby` matched an unrelated element in the document took that element's text, and now gets its own or none. Saved snapshots of detached trees churn exactly on those names, descriptions and roles. A sensitive field's value is still withheld wherever one of these references now reaches it. A name or description that reads an option a sensitive field's `aria-controls` names directly (not through a popup) now reads `[redacted]` in every DOM-produced tree, attached or not: it read the option's text before. The audit's `label-title-only` rule resolves `aria-labelledby` the same way, so a detached field labelled beside it is no longer flagged when its label and `title` match. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
- 51c02a3: A `<label for>` now names its control in a DOM-produced tree of an element that isn't in the document, such as a fixture a test builds and snapshots without appending it. `<label for="size">Size</label><input id="size">` inside a detached `<div>` was an unnamed `textbox`, and is now `textbox "Size"`; the same goes for a button, select or any other labelable control. The lookup also no longer reaches into the page: a detached `<button id="size">` took its name from an unrelated `<label for="size">` in the document, and now keeps its own. Trees of attached elements, and Chromium's trees (the CLI's `tree` and `audit`, the MCP's tools), don't change. `cli` and `mcp` bundle the same core, but only ever walk attached pages, so their output doesn't change.
- f1b986e: `real-a11y diff` now puts the mixed-pair explanation in the report. When only one snapshot carries field values (`--values`) or `{…}` states blocks, the markdown report ends with a note saying why tree lines churn, the JSON report lists it in a new `notes` array (empty on a like-for-like pair), and the pretty report prints it. The stderr warning stays.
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

## 0.1.0-beta.15

### Minor Changes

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

- ee5e824: New `real-a11y timeline start <url> --session <name>` / `timeline stop --session <name>`: record where focus goes and what live regions announce **between** commands on a session, in the order the page made them (the timeline view, ADR-0002). `stop` prints one line per event, `focus     button "New draft"` or `announce  status "Draft deleted."`, or with `--format json` the same events as data under `pages[0].events`, alongside `timeline` (the lines), `navigated`, and `end` (`stopped`, `navigated` or `closed`). `start` takes `--root` to scope what is recorded.

  - It is the second command built from the in-page walk, after `tabs`, because that order exists only in the page. The recorder is injected into the page only while a timeline records. No producer header.
  - A navigation ends the recording: `stop` prints the lines from before it, and a last line saying where the page went (`navigated: true` in JSON).
  - `--redact-input` on `start` withholds a focused name or an announcement that would carry text typed into a rich-text editor. A `stop --redact-input` of a recording started without it prints nothing and exits 2, keeping the recording for a `stop` without the flag. `a11y.config.json` `redact` patterns apply to the lines and to the JSON events alike.
  - `stop` on a session that isn't running exits 2 without launching a browser, and a config's `defaults.session` works for both subcommands.
  - `tabs --help` and the `defaults.root` warning now name `timeline` beside `tabs` as the commands `--root` scopes.
  - Fixed for every `--session` command: the daemon decoded each socket read on its own, so a multibyte character split across two reads printed as U+FFFD. It now decodes the stream as a whole.

- ab4ee71: The DOM producer now reports `aria-roledescription`, `aria-haspopup`, `aria-orientation`, `aria-autocomplete`, `aria-keyshortcuts` and tree levels in `a11y.properties`, as the native producer already did.

  **Breaking change:** DOM tree text and snapshots gain tokens in the `{…}` block and `(level N)`. A `<button aria-roledescription="slide">` prints `button "x" {roledescription="slide"}`, `aria-haspopup="true"` prints `haspopup=menu`, a combobox prints `haspopup=listbox`, and a treeitem or a treegrid row prints `(level N)`, from its `aria-level` or, for a treeitem, its depth in `group`s. Implicit orientation (listbox, menu, tree and scrollbar vertical; menubar, tablist, toolbar, separator and slider horizontal) is reported too. Saved snapshots will churn: regenerate them. `toMatchA11yContract` now matches `haspopup` and `roledescription` against a DOM Element instead of throwing. `cli`'s `tabs` command, which reads the DOM, prints the new tokens.

- e61133f: The DOM producer no longer reports date, time, color and file inputs as `textbox`. HTML-AAM gives these input types "No corresponding role", so a screen reader never announces a text field for them.

  A `file` input is now a `button`, which is what Chromium and the native producer already report. `color`, `date`, `datetime-local`, `month`, `week` and `time` inputs now print HTML-AAM's computed-role strings: `html-input-color`, `html-input-date`, `html-input-datetime-local`, `html-input-month`, `html-input-week` and `html-input-time`. These are engine vocabulary, not authored ARIA, so an authored `role="html-input-date"` is still ignored and `validate` still rejects it. `text` inputs and unknown types stay `textbox`. A readonly date or time input keeps its `readonly` state; a color or file input does not get one.

  **Breaking change.** Role output for these inputs moves, so saved snapshots and contracts of a page with them will churn, and a `findByRole("textbox")` (or a Playwright `getByRole("textbox")`, which still falls back to `textbox` for the six non-file types) no longer matches them in the DOM tree. Migration: query a file input as `button` and the others by their `html-input-*` role, then regenerate saved snapshots and `toMatchA11yContract` contracts. A labelled `aria-labelledby` or `aria-describedby` reference to a file input now reads its name, not the chosen file names, since a `button` lends its name. The `tabs` command and `get_tab_order` tool list these inputs under the new roles, and the `no-unlabeled-interactive` audit rule now reports an unlabeled one under its new role. `cli`, `mcp`, `inspector`, `react`, `storybook-addon` and `testing` all bundle the engine; the native tree (`tree`, `audit` over CDP) is unchanged by this release.

- 69ef285: `recordTimeline` and `real-a11y timeline stop` flag a live region that arrived holding its text. When a region, or a container around it, is inserted already holding its message, its announce line ends in `{inserted}`, sharing the block with `{live=…}`:

  ```
  announce  status "Saved." {inserted}
  announce  generic "3 results" {live=polite, inserted}
  ```

  Most screen readers don't announce such a region, so the flag marks a message nobody may hear; write the message into a region already on the page instead. A region inserted empty and written in a later step prints no flag, nor does an `alert`, which is announced on arrival with what it holds, nor a region inside one, nor a region added to a live container already on the page (a toast container, a `log`), which announces it, nor a region revealed holding its text. Where a timeline snapshot carries the flag, check the message is heard before you commit it, or move the message into a region that is already there.

  In `cli`, `timeline stop` prints the same flag, and with `--format json` a flagged announce event carries `inserted: true`, and so does an `alert` that arrived on its own: the event states the fact, and only the line leaves it off for an alert. Under `--redact-input` an inserted region's text is still withheld (`announce  generic "[redacted]" {live=polite, inserted}`). `mcp`'s timeline tools print the same flag.

### Patch Changes

- 1b072e9: A snapshot of the tab sequence or the heading outline can reach the snapshot report.

  - **`@real-a11y-dev/testing`:** `boxedTabSequenceSnapshot(root, options?)` and `boxedOutlineSnapshot(root, options?)`, from `@real-a11y-dev/testing/matchers`, box what `tabSequenceSnapshot` and `outlineSnapshot` print, as `boxedTreeSnapshot` boxes `treeSnapshot`. The text is the same, byte for byte; a committed snapshot changes once on the switch, losing the quotes a string snapshots inside. An outline whose first heading is below `h1` starts with indentation, which neither Jest nor Vitest keeps on an inline snapshot's first line: snapshot it with `toMatchSnapshot()`. The snapshot report records the tree each was printed from and opens it on what the text shows: the TAB view for a tab sequence, the headings filter for an outline, badged `tabs` and `outline` in the list. Where that view wouldn't list exactly what the text printed (an outline of a DOM-view tree holding headings AT can't reach, say), the record opens on the tree. A `tabSequenceSnapshot` or `outlineSnapshot` string still reaches no report, and still returns a string.
  - **`@real-a11y-dev/cli`:** `show-report` opens those records the same way.
  - **`@real-a11y-dev/inspector`, `@real-a11y-dev/storybook-addon`:** they re-release the bundled panel, which can now start on a role filter. Neither one asks it to, so nothing changes in their panels.

  A record says which view it opens on in a new optional `view` field. A report from an earlier release opens such a record on the tree, as before.

- e548c57: `timeline start` returns only once the line for where focus starts has left the page, though the recorder sends it from a promise job after it says it started. The in-page recorder is the one the CLI shares with the MCP server's timeline tools.

  When the page navigates more than once before `timeline stop`, the navigation note names where the navigation that ended the recording went: the first document the page committed after `start`, not where the page ended up.

- c29f2e6: The DOM producer now reports `autocomplete=list` for an authored `role="combobox"` on a color or range `<input>` whose `list` resolves to a `<datalist>`, as Chromium does. Saved DOM snapshots of such an input gain `autocomplete=list`. `mcp` reads Chromium's native tree, so its own output does not change; it ships the updated engine.
- 37a4a1b: An ARIA `role="combobox"` that cannot take focus (no `tabindex`, not editable, not an `<input>`) no longer reads its text as a value, and no longer lends that text to the name around it. `<h2>Sort by <div role="combobox">Date</div></h2>` is now `heading "Sort by"`, as Chromium and the native tree report it, instead of `heading "Sort by Date"`. Give the combobox `tabindex="0"` or `"-1"` and it reads "Date" again. A non-focusable `listbox` or `textbox` still lends its choice or text, and an `aria-labelledby` that points straight at the combobox still reads its text. DOM-producer trees, `tabs` output and saved snapshots of such markup will churn.
- 569cac3: Typing now sends its `input` and `beforeinput` events composed, as a browser does, so a listener on the document hears typing into a field inside a shadow root. `change` stays uncomposed, as it is natively.

  In `@real-a11y-dev/testing`, `dispatch(node, "type", …)` and `flow().type()` into a field inside an open shadow root now print a `type` line in a `recordTimeline(…, { interactions: true })` timeline without focus having been in that root first, and the step settles one debounce after the typing instead of waiting out `waitTimeout`. In `@real-a11y-dev/cli` and `@real-a11y-dev/mcp`, typing into a field inside a shadow root reaches the page's document-level `input` and `beforeinput` listeners, as a person's typing does. A document-level `beforeinput` listener that cancels the event now stops the text being written into a contenteditable inside a shadow root, as it would for a person's typing.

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

- e130a45: Report a range widget's bounds as `a11y.properties.valuemin` and `valuemax` in DOM-produced trees. The DOM producer left the size of a slider, scrollbar, focusable separator, meter or progress bar out of its tree, so `a11yDiff` reported no change when `max` moved, and a DOM tree could not say what a native one (from `real-a11y tree`, MCP or the Playwright adapter's `tree: "native"`) already did.

  Each bound takes the authored `aria-valuemin`/`aria-valuemax` first, then HTML `min`/`max` on `<input type="range">`, `<input type="number">`, `<meter>` and `<progress>`, then the implicit default. The defaults are 0 and 100 for a slider, scrollbar, focusable separator, meter or progressbar, HTML's own for `<input type="range">` (0 and 100), `<meter>` (0 and 1) and `<progress>` (0 and its `max`, which defaults to 1). A spinbutton and `<input type="number">` get no default, and an empty or unparsable bound counts as absent. Numbers print as `String(Number(raw))`, so `1e2` is `"100"`.

  What this changes for you:

  - **Tree diffs and `toEqual` on `a11y.properties`:** a range widget's node gains `valuemin` and `valuemax`, so a saved diff or an assertion on the whole `properties` object needs updating.
  - **Current value:** unchanged. A slider with no `aria-valuenow` still has no value, where Chromium's tree says `50`.
  - **Still different from Chromium's tree:** Chromium reports `0`/`0` for a spinbutton and `valuemax=0` for `<input type="number" min="1">`, and turns an empty `aria-valuemax` into `0`. The DOM producer reports none of those.
  - **Snapshots:** a text snapshot prints roles and names, not these properties, so it does not change.

- d4d685b: The DOM producer's tab sequence now lists a focusable frame. An `<iframe>`, and an `<object>` showing an HTML or SVG document, are one stop where Tab enters them, as in Chromium; before, `real-a11y tabs`, `get_tab_order`, `getTabSequence` and `toHaveTabSequence` left them out. A frame with a negative `tabindex`, `visibility: hidden`, `inert` or `display: contents` stays out. Side effects: an `iframe` in the inspector, react and storybook-addon trees gains a focusable mark and a FOCUS action, and an `<object>` showing a document appears as an unnamed `generic` node. `isFocusable()` is unchanged, so roles and states do not move. Saved snapshots and tab-order assertions over pages with frames will churn.
- 5c357db: The timeline view's recorder (ADR-0002) is injected into a page only while a timeline records, as a second bundle beside the page bundle, so the default page bundle is unchanged. Each run of events leaves the page as it settles, so a navigation keeps what came before. The CLI's `timeline` command, the MCP server's timeline tools and `testing`'s Playwright adapter inject it, and carry the bundle in their own builds.

  `recordTimeline` in `testing` runs the same recorder in the page it tests, so they record the same events. A block that removes more children than the engine's argument limit (clearing a container of about 125 000 nodes) keeps its announcement rather than throwing out of the recorder, and a page element named `activeElement` (`<img name="activeElement">`) never stands in for a focus move.

## 0.1.0-beta.14

### Minor Changes

- b633149: Add `real-a11y show-report`, which opens the snapshot report of your tests in the browser and keeps it current. The page redraws as tests write new snapshots, so it follows a watch-mode run in another terminal without a reload:

  ```sh
  npx vitest --watch          # in one terminal
  npx real-a11y show-report   # in another
  ```

  It reads the records `@real-a11y-dev/testing/reporter` writes (`./a11y-snapshots`, or the folder you name), runs no tests itself, and serves the page on `127.0.0.1` only. `--port` picks the port and `--no-open` leaves the browser closed.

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

- 77aec42: The CLI and MCP server can turn the `{…}` states block off, as library callers can with `states: false`, and a snapshot artifact records which way it was captured.

  - **`@real-a11y-dev/cli`:** `tree`, `tabs`, `inspect` and `snapshot` take `--no-states` (config `defaults.states: false`). It prints the text without blocks, byte for byte what these commands printed before the block existed. It undoes the block alone: this release's other changes to the text, such as a paragraph's `text` rows, still show.
  - **`@real-a11y-dev/mcp`:** `get_semantic_tree`, `inspect_page`, `get_tab_order` and `checkpoint_findings` take `states` (default `true`). A findings checkpoint remembers which way it was captured, and `diff_findings` re-reads the page the same way.
  - **`meta.states`:** a `snapshot` artifact, and a checkpoint exported by `export_checkpoint`, records `meta.states: true` when its tree carries blocks. An artifact without blocks leaves it out, so it reads like one captured before blocks existed. `import_checkpoint` keeps it, so `diff_findings` against an artifact from before the blocks compares without them instead of reading every stateful line as changed.
  - **Mixed pairs say why they churn:** `real-a11y diff` warns on stderr when only one artifact carries blocks, and `diff_checkpoints` prints a note when only one checkpoint does. Every node with a state or a description reads as a changed tree line there; findings are unaffected. Neither appears when the output compares no tree lines (`--only findings`, two different pages, or a side whose pages all failed to open), and the field-values warning now behaves the same way. A findings-only artifact (`--only findings`) keeps no tree, so it records neither `meta.states` nor `meta.values`; nor does a run where no page opened record `meta.states`. `diff_findings` against a checkpoint without blocks notes that no state is compared.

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

- 4c0f79b: `interact`, `click`, `type`, `focus` and the MCP action tools now act inside iframes Chromium runs in a process of their own. Under site isolation (the Chrome for Testing `real-a11y install` fetches, and any Chrome reached over `--cdp`) a cross-site or `sandbox`ed `<iframe>` runs in its own renderer process, so its controls could be read but not used: a payment form or an embedded sign-in stopped a flow at its first step. An action now goes to the frame's own process. If the frame has navigated or been removed since the tree was read, the step fails as a target that changed rather than acting on whatever is there now, and on a session pinned to origins (`--storage-state`, `REAL_A11Y_MCP_ALLOWED_ORIGINS`) a frame from another origin is still left alone.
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

## 0.1.0-beta.13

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
- 6b0a711: Bundle the core engine that now reports which option of a native `<select>` is selected in the DOM producer. The CLI and MCP read the native tree, which already reported it, so their output doesn't change.
- 0bdaf44: Strict mode now reaches the tab order. `real-a11y tabs --redact-input` and `get_tab_order` under `REAL_A11Y_REDACT_INPUT=1` read the in-page walk, where strict mode used to mean only "print no values". Text typed into a rich-text editor still reached a stop's name: `<button aria-labelledby="draft">` over a composer printed `button "<what was typed>"`, and so did a link around an editable span. Those names now read `[redacted]` whole, as `tree` prints them. Outside strict mode nothing changes.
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

## 0.1.0-beta.12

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

- e8d688e: `--cdp` now says which `a11y.config.json` defaults it ignored, instead of dropping them silently, and an empty `--cdp ""` is an error rather than a fresh local browser.

  **The warning.** An explicit `--cdp` keeps the config's `device`, `viewport`, `headful` and `storageState` out of the run, because a CDP connection reuses the attached browser's own window and session. That is unchanged. It used to happen without a word. Against a browser that isn't signed in, such as a fresh remote one, a config that says "logged in, on a phone" audited the logged-out desktop page and exited 0. The run now prints one warning on stderr naming each dropped key, even under `--quiet`, plus a second line when `storageState` is among them:

  ```
  real-a11y: warning: --cdp ignores `device` and `storageState` from a11y.config.json — it uses the attached browser's own window and session.
    a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.
  ```

  The exit code and stdout are unchanged, so a CI check that relied on the dropped session stays green. The warning only puts the reason in the log. A `false` boolean (`"headful": false`) isn't reported, since dropping it changes nothing. No warning prints when the run is refused anyway, for example `--cdp` with `--headful`.

  **Empty `--cdp`.** `--cdp ""`, which is what an unset CI variable such as `--cdp "$BROWSER_WS"` gives you, still dropped those defaults, but the session then read the empty value as no `--cdp` and launched a fresh local browser: a logged-out desktop audit at exit 0. It now fails with exit 2: `--cdp needs an endpoint, and got an empty value.`

- 2a96d11: Fix the native tree read failing on pages nested about 150 or more levels deep. `tree`, `audit`, `list` and every MCP tree read rejected with `CBOR: stack limit exceeded` (and `audit` reported the page as failed to load), because the DOM was read as one nested `DOM.getDocument` response that Chromium cannot serialize past that depth. The DOM is now read flat, with the nested read kept as a fallback. No role, name or state changes, so saved snapshots do not churn; only pages that previously failed now succeed.
- f5e242f: Update runtime dependencies to their latest patch releases: `@puppeteer/browsers` 3.2.6 (cli) and `@modelcontextprotocol/sdk` 1.32.2 (mcp). Playwright's dev and peer-tested version moves to 1.64.1. No change to CLI output or MCP tool schemas.
- 6b915cc: Pick up the DOM producer's `aria-describedby` target fix. Both bundle the injected page bundle that carries the DOM extractor, which now keeps a visible description target in the tree. Their own output does not change: `tree`, `outline` and the other native-produced commands already included those nodes, and `tabs` lists tab stops, which a text-only target is not.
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

## 0.1.0-beta.11

### Patch Changes

- 537e7e5: The cleanup the CLI runs on exit and on Ctrl-C (closing browser sessions, removing half-written `--output` files, releasing a session lock) now runs every registered cleanup even if one of them throws synchronously. Before, such a throw ended the run early and skipped every cleanup after it. None of today's cleanups throw that way, so nothing a user runs behaves differently; the guarantee just no longer depends on it.
- 2fc9b93: `real-a11y diff` now gives the right advice when it skips a view. Every diff of two current snapshots ended with "Not compared: the tabs view — at least one snapshot didn't measure it (re-capture both sides with the same version to compare it again)", but `snapshot` never captures tab order, so re-capturing changes nothing. The note now tells the two cases apart:

  - **Neither side measured it**, which is every pair of current snapshots: "Not compared: the tabs view — `real-a11y snapshot` doesn't capture tab order, so neither side has one (check it with `real-a11y tabs <url>`)."
  - **Only one side measured it**, such as an older artifact that carries a tabs view against a current one: "Not compared: the tabs view — only the base snapshot measured it (re-capture both sides with the same version so they measure the same views)."

  The `pretty` and `md` formats both change. `--format json` is unchanged: `skippedViews` still lists the skipped views. `mcp` re-releases the bundled diff engine; its output is unchanged by this release.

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

## 0.1.0-beta.10

### Patch Changes

- bfe23ec: Behind a proxy, a bypass list that names loopback now keeps it off the proxy on every Playwright the peer range admits.

  On Playwright 1.49 to 1.58.2, localhost, 127.0.0.1 and the other loopback hosts went through the proxy even when the bypass list named them. For the CLI, that is `HTTPS_PROXY` with a `NO_PROXY` naming them: an audit of a local server failed with `net::ERR_PROXY_CONNECTION_FAILED` behind a dead proxy, and behind a live one, audited the proxy's error page as the page. A list that names a loopback host now bypasses every loopback host on those versions, as it does from Playwright 1.59. The fix is in `BrowserSession`, so code that embeds it from `@real-a11y-dev/mcp` with a `proxy.bypass` gets it too.

  It counts more spellings as loopback than Playwright does: any case, the rest of 127/8, with or without a prefix length, `::1/128`, `.localhost` and `*.localhost`. `*` counts too, since it bypasses every host: Playwright sent loopback through the proxy even then, on every version. A list naming no loopback host is passed on as before, and loopback still goes through the proxy then, as Playwright has always done.

- bfe23ec: The CLI's hints name commands that work where it runs.

  - **Install hints name the command for how the CLI was installed.** That covers "No browser is downloaded yet.", a `--chrome-path` that isn't there, and a broken Chrome binary:
    - `npx real-a11y install` in a project that installed it;
    - `real-a11y install` for a global install;
    - `npx -y @real-a11y-dev/cli@<its version> install` for a run through npx.

    The first always said `npx real-a11y install`, and the others `real-a11y install`. In a run through npx neither works: `npx real-a11y` asks the registry for an unscoped package that isn't ours, and `real-a11y` isn't on PATH. `npx real-a11y` misses a global install too, unless it sits in npm's own global prefix. "No browser is downloaded yet." also no longer suggests `npx playwright install chromium`, which downloads the browser revision of whichever Playwright npx fetches, not the one the CLI loaded.

  - **Playwright missing, in a run through npx:** the hint now says to install the CLI and Playwright in the project. The global Playwright it suggested isn't visible to an npx run.
  - **A proxy failure's hint** names `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` rather than a `--proxy` flag, which doesn't exist.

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

## 0.1.0-beta.9

### Patch Changes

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

## 0.1.0-beta.8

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

## 0.1.0-beta.7

### Minor Changes

- 14e07af: **Breaking: the CLI now requires Node.js 22.12 or newer** (`engines` was `>=20`).

  The CLI advertised Node 20, but `real-a11y install` downloads Chrome through `@puppeteer/browsers`, whose current major needs Node 22.12. So installing the CLI on Node 20 always printed `EBADENGINE Unsupported engine: @puppeteer/browsers@3.x`, which read like a broken install while everything actually worked.

  Pinning `@puppeteer/browsers` back to 2.x would have silenced it, but 2.x depends on `extract-zip ≤ 2.0.1`, which has two high-severity path-traversal advisories and no fixed release. Every project installing the CLI would then see three high-severity findings in `npm audit`. The 3.x line dropped that dependency. Node 20 reached end-of-life in April 2026, so the floor now says what the CLI actually needs.

  On Node 20, npm now warns about `@real-a11y-dev/cli` itself rather than one of its dependencies. Upgrade to Node 22.12+ (or 24) to clear it.

  A new test fails the build whenever any package the CLI installs requires a newer Node than the CLI's own `engines` floor, so this mismatch can't come back quietly with a future dependency bump.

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

- 17ddb23: Name the failure when a page can't be opened, instead of always suggesting timeout flags.

  Every failed navigation used to end with the same hint — `is the server running? Try --wait-until domcontentloaded or --timeout 60000.` That's advice for a page that loads too slowly, and it's wrong for the failures people actually hit: a hostname that doesn't resolve, or a port Chrome refuses outright. The exit code was right; the hint sent you to tune timeouts rather than fix the URL.

  Chromium's `net::ERR_*` errors now get hints that say what happened: DNS failure, unsafe port, connection refused, an unreachable network or proxy, a rejected TLS certificate, a redirect loop, and a connection closed without a response. A genuine timeout — and anything unrecognised — still gets the `--wait-until` / `--timeout` advice.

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

- 4ec846c: feat(core): a node now carries the value a screen reader announces for a field, as `a11y.value`, per ADR-0001 ("Field values: withhold what is sensitive, show what a screen reader reads").

  - **What it holds.** A text field's or rich-text editor's text; a `<select>`'s selected option **label** (`"Spain"`, where the DOM producer's `dom.attributes.value` keeps the raw `"es"`); a range widget's `aria-valuetext`, else `aria-valuenow`; a file input's file names. A checkbox, radio or button has none. Whitespace collapses and a value is capped at 240 characters. An empty field has no value.
  - **Sensitive fields.** A `type="password"` field, or one whose `autocomplete` names a credential or payment field (`current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month`, `cc-exp-year`), reads `"[redacted]"` when it holds anything. The token list is unchanged and is now exported for reuse, with `isSensitiveFieldAttributes` for callers that hold a field's markup but no live element.
  - **Printing it is opt-in.** The tree, tab-sequence, list and diff serializers gain a `values` option, default **off**, so every existing snapshot is byte-identical. With it on, a field prints as `textbox "Email" = "jane@x.com"`, and a diff reports `~ textbox "Search": a11y.value (unset) → "hello"`. In testing: `treeSnapshot(root, { values: true })`, `boxedTreeSnapshot`, the Playwright adapter's `sn.treeSnapshot({ values: true })`, and `a11yDiff(before, after, { values: true })`.
  - **`expectChanges({ exact: true })`** now sees field-value changes, since diffs model them, but never counts a change made only of `a11y.value` as unexpected: typing into a field changes that field, which is the step itself. Assert it explicitly with `changes: ["a11y.value"]`.

  - **A role-less editor is no longer named after what was typed into it.** `<div contenteditable>draft</div>` read `generic "draft"` and now reads an unnamed `generic` whose value is `"draft"`. It stays in the accessibility view as a field, and serializers print it as `generic = "draft"` with `values: true`. Chromium leaves it unnamed too.
  - **Diff views see value changes.** A panel diff (inspector, storybook-addon, extension) now marks a field you typed into as changed.

  A hostile page whose `.value` getter throws no longer costs the field its node; the value is simply absent.

  `cli` and `mcp` re-release the bundled engine; their output is unchanged by this release.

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

## 0.1.0-beta.6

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

### Patch Changes

- 3099876: Stop claiming the `latest` dist-tag is unpublished.

  The README and website Prerequisites said an unpinned `@real-a11y-dev/cli`
  resolves `latest` and fails with "No matching version found." Both `latest` and
  `beta` have pointed at the current prerelease since D1's pre-mode rule — measured
  on 0.1.0-beta.5. Pinning `@beta` is still the right advice; saying the tag does
  not exist is not.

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

- 0c85710: fix: redact secrets in a URL's **fragment**, and stop `open_page` printing its landing URL raw.

  Every URL these tools print goes through one redactor, which stripped userinfo and replaced secret-looking **query** parameters. It never looked past the `#`. That is precisely where OAuth's implicit flow puts its tokens — a redirect lands on `…/callback#access_token=ya29.…&token_type=bearer` — and because a fragment is never sent to the server, it is _only_ ever visible client-side, which is where this toolchain reads it. So a token in the query was redacted and the same token in the fragment was printed in full, into agent context, CLI output, saved artifacts, reports and CI logs.

  Ordinary fragments are left exactly as they were: `#installation` and `#/dashboard/users` are useful and are not secrets. Pairs are rewritten **in place**, so only a matched value changes and every other byte — separators, existing encoding, a bare trailing `#` — survives as it arrived.

  A fragment is opaque to the URL parser, so nothing decides authoritatively how it splits — the _app_ does. `#`, `?`, `&`, `/`, `;` and `,` are all treated as separators, and the assignment may be `=` or `%3D`. That covers the shape this is most likely to meet in the wild (a hash-routed SPA completing an implicit flow lands on `…/#/callback#access_token=…`, where the second `#` separates in every sense except the parser's) and Angular Router's matrix parameters, which use `;` inside the fragment.

  Anything that still cannot be read as pairs, yet plainly carries a secret-shaped key, is truncated from the last separator before it — **the route in front of it is kept**. That matters beyond readability: page identity is derived from the redacted URL, and for a hash-routed SPA every route lives at pathname `/`, so discarding the whole fragment collapsed distinct pages onto one id.

  Separately, the MCP `open_page` result printed `Opened <url>` unredacted, and the page-controlled `Title:` beside it unsanitized — a page could set `document.title` to inject a terminal escape sequence and forge extra result lines, including a second `Opened <url>` an agent cannot distinguish from the real one. Both now go through the boundary.

  The URL half matters more than it looks: what it prints is where the page **landed**, so it is the end of a redirect chain, and an OAuth redirect chain ends with the token. The matching failure path leaked it too — Playwright quotes the full target URL in a navigation error, and that message is relayed to the agent verbatim — so escaping errors now go through the same redactor the CLI already applied to its equivalent path.

  ## What this does not cover

  The **query** half is unchanged: it is still `URLSearchParams`-based, so it sees
  only `&` and a literal `=`, and it has no fail-closed backstop. `?access_token%3D…`
  and `?a=1;access_token=…` still print in full. Extending the fragment's tokenizer
  to the query is follow-up work — it is a wider behaviour change than this fix,
  and nothing here made the query half worse.

  ## One caveat worth knowing

  A page's identity is derived from its redacted URL, fragment included. A stored baseline or checkpoint whose fragment contains a deny-listed key — `#…code=…`, `#…token=…`, `#…key=…`, including as a _route_ segment like `#/orders/code=US` — therefore gets a new identity and will not join against a fresh capture. Re-baseline it. Note that `code` and `key` are ordinary route words, so this reaches some URLs that never carried a secret; a page that re-keys silently reports its whole committed baseline as new findings, which is the failure worth watching for.

  An ordinary `#anchor` is byte-identical to before and joins as it always did. And the flip side is the point: an artifact whose fragment held a real token was previously storing that token on disk, which is the worse half of this bug.

## 0.1.0-beta.5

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

## 0.1.0-beta.4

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

## 0.1.0-beta.3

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

## 0.1.0-beta.2

### Minor Changes

- 87a7244: `audit` now honors each URL entry's `rootSelector`, and `audit` and `snapshot` derive a page's `name` identically — so the same configured route fingerprints the same way whichever command produced the artifact.

  **`rootSelector` scopes the audit.** `resolveAuditTargets` collapsed every config page down to `{ url, name, fileApproved }`, discarding both `rootSelector` and `name`. A route configured with `"rootSelector": "main"` was audited at `body` anyway and reported findings from outside the region it was scoped to — a site-wide header link, say. An explicit `--root` still wins, since it's a deliberate override for that run; omit it and each route uses its own selector. `--producer native` combined with a config `rootSelector` is now a hard error with the same wording as `--producer native --root`, rather than silently auditing the whole document.

  **One page name, settled once.** The name is the `v1` fingerprint's page component and `diff`'s join key, but the two commands derived it differently: `audit` re-derived it with `redactUrl`, while `snapshot` used the config value raw. A bare entry like `"http://localhost:3000"` therefore became `http://localhost:3000/` under `audit` and `http://localhost:3000` under `snapshot` — divergent fingerprints for one route. `resolvePageList` now settles the name once, at the single point both commands read their pages from.

  One divergence remains and is unchanged by this release: `snapshot` honors neither `--root` nor `defaults.root`, so a route with no `rootSelector` is snapshotted at `body` while `audit` scopes it to `defaults.root` if you set one. Give a route its own `rootSelector` when you need the two commands to agree on it.

  **Breaking:** for `urls` entries written as bare URL strings, the page `name` in a snapshot artifact is now the canonical URL (`http://localhost:3000/`, trailing slash) instead of the string as written. Since `name` feeds every finding fingerprint and `diff` joins on it, a baseline or committed artifact produced by an older version won't match one produced by this release for those routes — re-record it with `--update-baseline`. Entries with an explicit `name` are unaffected.

  **Security:** a name that defaulted to the URL is now redacted the same way the `url` field always was. Previously a positional or bare-string target carrying userinfo or a `?token=` wrote those credentials into the artifact's `name` field and the baseline, beside a carefully redacted `url`.

- 823d1cc: `real-a11y install` — download Chrome from Chrome for Testing (first time only), and use it for every launched session from then on:

  ```sh
  real-a11y install                           # latest Stable
  real-a11y install --channel beta            # track a channel
  real-a11y install --version 131.0.6778.87   # pin an exact build
  ```

  This replaces the `npx playwright install chromium` step (still supported) with a browser download that's independent of the Playwright package version — no more "Executable doesn't exist" from a global/local Playwright revision mismatch. Playwright remains the driver; only the browser binary changes.

  The CLI's browser-driving commands gain `--chrome-path <file>` to launch a specific binary (ignored with `--cdp`). Resolution precedence, shared by the CLI and the MCP server: `--chrome-path` > `REAL_A11Y_CHROME_PATH` env > the `real-a11y install` cache > Playwright's own bundled Chromium.

  `@real-a11y-dev/browser` gains `executablePath` on `BrowserSessionOptions`, plus `resolveChromeExecutable`/`readChromeManifest`/`chromeCacheDir` for anyone building their own installer or launch wiring. The MCP server picks up `REAL_A11Y_CHROME_PATH` and `REAL_A11Y_BROWSERS_DIR` the same way.

- 4e3c10a: `real-a11y interact` — drive a page, then see what it changed for a screen reader. Plus one-step sugar verbs `click`, `type`, and `focus`.

  A page audited as it loads never shows the dialog, the expanded menu, or the validation error. `interact` runs steps against a live page and prints the accessibility-tree diff they produced:

  ```sh
  real-a11y interact http://localhost:3000 --step 'click button "Open menu"'
  # + link "Alpha"
  # + navigation "Main"
  # ~ button "Open menu": a11y.states.expanded false → true
  # ~ main: childIds 1 child → 2 children
  ```

  Steps are written in the vocabulary the tree already prints — `<verb> <role> ["<name>"] [nth=<n>] [= <text>]`, verbs `click | type | focus` — so a line of `real-a11y tree` output is nearly a step already. `--step` is repeatable and ordered, stopping at the first failure. Omit the name to match any; pass `""` to target the unlabeled control an audit just flagged. The one-step cases have sugar: `real-a11y click <url> --role button --name "Save" --nth 2`, and likewise `type` (with `--text`) and `focus`.

  Targeting is **role + accessible name only**, resolved against Chromium's own accessibility tree immediately before each dispatch — never a CSS selector, and no node id ever reaches the command line. If a control can't be reached that way, assistive technology can't reach it either, and that is surfaced as the accessibility finding it is. Ambiguous matches list their copy-paste `nth=` candidates; a disabled target is refused with the cause, because a swallowed click plus an empty diff reads as "that button does nothing" rather than "you can't click it".

  Targeting, acting, and the diff all read the same tree — Chromium's own, over CDP — so a node you aim at by one name can't come back in the report under another. That tree is whole-document, so these commands take neither `--producer` nor `--root`, rather than accepting flags they'd ignore. A step that loads a new document (a navigation, or a reload) leaves the captured tree describing a page that no longer exists; the run reports that, says where it landed, and still exits `0`.

  A typed value is never echoed — not in progress output, not in `--format json`, where the step renders as `= ‹hidden›`. There is deliberately no credential workflow here: a password on the command line is visible to other processes and lands in shell history, so `real-a11y login` remains the way to authenticate.

  The JSON envelope gains three additive optional fields on a page: `steps` (rendered, redacted), `diff`, and `navigated` — the last so a consumer can tell that a step loaded a new document (so there is no diff) without string-matching the diff prose. `url` is re-read after the steps run, so it reports where the page LANDED rather than where the run opened it. Chromium only.

- 0aa04c5: One producer per surface — `--producer` and the MCP `producer` param are gone.

  The rule is **native for the a11y tree, DOM where the data only exists in the DOM**. Every read now comes from Chromium's own accessibility tree, which reaches structure no in-page walk can (a `<video controls>`'s user-agent-shadow media controls) and carries locators as of #251 — except tab order, which it cannot produce at all.

  **The flags are removed, not defaulted.** Each surface has exactly one correct producer, so there was nothing left to choose: `--producer` is gone from the CLI, `producer` from the MCP tools, and `compare_producers` with them (20 → 19 tools). `--root` survives on `tabs` alone; every other command reads the whole document, so a selector has nothing to scope, and they refuse the flag with that explanation rather than the parser's "Unknown option". A config `defaults.root` **warns on stderr and keeps running** — this loader is otherwise strict and fail-closed, and erroring would red every CI that set the key, mid-beta, over config that was correct when it was written.

  **`tabs` stays on the DOM producer, and that is not a fallback.** Native does know per-node focusability — `"focusable"` is in `STATE_PROPS`, which is what `focusedId` was built on. What it cannot produce is the _sequence_: `tabindex` is not in `DOM_ATTR_ALLOWLIST`, so it never reaches a native node, and ordering by it is DOM/layout work Chromium's AX tree doesn't expose. One DOM extraction still yields all four views from a single `page.evaluate`, so `tabs` is one read, not a second pass.

  ## The artifact had to change shape, and omission alone was not enough

  `projectNativeTree` returns `tabOrder: ""`, which `buildSnapshotPage` renamed to the artifact's `tabs`. So the **first diff across this migration** would compare a DOM artifact's N tab stops against a native one's none, and `views-summary` would report every stop as gone:

  ```
  Keyboard tab stop removed: button "Save"
  Keyboard tab stop removed: link "Home"
  … once per focusable element, on every page
  ```

  That is the tool's most safety-critical signal firing spuriously, at volume, on an upgrade where no page changed — plus the `NOTHING_FOCUSABLE` sentinel ("Nothing on this page is keyboard-focusable any more") reachable the same way.

  Simply omitting the view does not fix it. `parseSnapshotArtifact` coerced a missing `tabs` straight back to `""`, so a reader could not tell _absent_ from _empty_ and landed in the same place. The fix needs a presence signal that survives the round trip:

  - **`SnapshotPage.tabs` is now optional**, and a native page omits it.
  - **`meta.views`** records which views the run measured. Additive, so `schemaVersion` stays `1`; absent/null reads as a legacy artifact that measured all three, which is what its silence meant.
  - **The parser respects it** — an unmeasured view stays `undefined` (and a stray one is dropped, so the two can never disagree), while a _measured_-but-missing view still defaults to `""`, because "measured, nothing focusable" is a real state.
  - **`diff` compares an axis only when both sides measured it**, and reports the rest as `skippedViews` — surfaced in every format, so a silently skipped axis is never read as "tab order is fine".

  The same signal rides through the MCP server: `checkpoint_findings` is native too (both tools must read one producer, or a checkpoint captured by one and diffed by the other compares cross-producer findings), and `export_checkpoint` declares `views: ["tree", "outline"]`. A DOM-era artifact imported as a base still diffs cleanly — the tabs axis is skipped, not emptied.

  ## What this costs
  - **`inspect` no longer prints tab order**, and prints no empty section either — an empty block reads as _nothing here is focusable_, a very different claim from _not measured_. `real-a11y tabs` is the sequence. In exchange `inspect` and `audit` finally agree on findings, which they previously did not.
  - **`snapshot`/`diff` no longer detect tab-order regressions at all**, since the artifact carries no tabs view. The CI diff-bot guide says so plainly rather than leaving a stale promise. `real-a11y tabs` still reports the sequence, and still takes `--root`.
  - **A route's `urls[].rootSelector` no longer scopes `audit` or `snapshot`.** Both warn once, naming the routes, and keep running — findings from outside that subtree are now included. The entry still identifies a route.
  - **MCP checkpoints are whole-document too.** `checkpoint_findings`/`diff_findings` lost their `rootSelector`, so a base imported from a DOM-era artifact that was captured at a narrow root now diffs against a whole-page re-snapshot: the old findings still match by fingerprint, but everything outside that subtree arrives as NEW — the class that gates CI. The diff says so in its first line, naming both scopes, rather than widening silently.

  - **Every "narrow with `rootSelector`" hint had to be re-aimed.** The MCP output cap appended that line to _any_ truncated result, and `export_checkpoint` told you to re-save with a narrower one — advice four of the five read tools can no longer take, arriving at the exact moment the agent has lost information and most needs a way forward. Each read now names the lever it actually has (`rules`, a genuine `rootSelector` on `get_tab_order` and the tree checkpoints, or a smaller sibling read), and an oversized checkpoint export says what it can't do and points at `diff_findings` or the CLI's `snapshot --output` instead.

  Tab-order machinery stays in core / serialize / browser / extension / mcp; only the CLI's `inspect` and `snapshot` stopped consuming it. `@real-a11y-dev/testing` runs in-page by design and is unaffected.

- 7e85937: Session daemon core: a long-lived `real-a11y` process that keeps a browser page warm across CLI invocations.

  The daemon (`packages/cli/src/daemon/entry.ts` → `dist/daemon/entry.js`) listens on a Unix domain socket and speaks NDJSON RPC. It holds a `SessionRegistry` of named `BrowserSession` instances, serialises commands per session, supports an idle timeout, and writes a pidfile on startup.

  Initial daemon-side command runners are wired for the view and interaction commands: `tree`, `outline`, `tabs`, `list`, `interact`, `click`, `type`, and `focus`. Each runner compares the session's current URL and skips navigation when already on the target page, so successive requests against the same session reuse the live page. `audit` and `snapshot` daemon runners follow in a later PR.

- 37f5859: Session daemon lifecycle and hardening.

  - Adds `real-a11y session list|stop|stop-all` to inspect and terminate daemon sessions.
  - `--session-idle-timeout <ms>` caps how long a daemon stays warm (default 15 min, max 1 hour) and resets after each run.
  - Session names are sanitized and stored per-user under `~/.real-a11y/sessions/`, with `0o600` Unix sockets or Windows named pipes with a random per-session name (`\\.\pipe\real-a11y-<id>`; the id is independent of the auth token, which is still required on every RPC).
  - Orphan cleanup: stale pidfiles/sockets are detected and removed by `list`/`stop`/`stop-all`; a CLI version/protocol handshake auto-restarts incompatible daemons.
  - Daemon log is written to `~/.real-a11y/sessions/<name>/daemon.log`.
  - `snapshot` and `audit` are now routed through the daemon and reuse the live page when the current URL already matches the target.
  - `--storage-state` now origin-pins `snapshot` the same way it already pinned `audit` and `inspect`; use `--audit-origin` if you need to allow additional origins.

- aa32b98: Add `--session` routing so browser-driving CLI commands reuse the session daemon.

  Any browser-driving command (`tree`, `outline`, `tabs`, `list`, `interact`, `click`, `type`, `focus`, `inspect`, `audit`) accepts `--session <name>`. The first such run spawns a detached daemon listening on a Unix domain socket under `~/.real-a11y/sessions/<name>/daemon.sock`; later runs with the same name connect to it and act on the same live page. Without `--session` the one-shot default is unchanged.

  The session name resolves as explicit `--session` → `a11y.config.json` `defaults.session` → a stable hash of the current working directory. `snapshot` declares `--session` but is not yet routed to the daemon in this release.

- f834cfa: `--step-settle` — give a step's effect time to land before reading the page.

  A dispatch returning is not the same as its effect having landed. A React state update flushes on a later tick, a dialog mounts on the next frame, and an immediate read reports "no changes" for a click that plainly did something:

  ```
  setTimeout(() => location.href = "/b", 300)   # a deferred navigation
  act() returned after 8ms
  read done at 17ms  ->  diff: (no changes)     # the page was about to navigate
  ```

  `--step-settle <ms>` (default `200`, the same debounce `@real-a11y-dev/testing`'s `flow()` already settled on) waits after **each** step, so it gates the next step's targeting as much as the final diff — a step that opens a menu has to have opened it before the step that clicks an item can resolve that item against a fresh tree. `0` opts out and reads immediately; `stepSettleMs` sets it project-wide, beside `settleMs`.

  Deliberately separate from `--settle`, which waits once after the initial page load — conflating them would make one number serve two unrelated jobs, and `--settle`'s default of `0` is right for its job and wrong for this one.

  It is a **heuristic wait, not a synchronisation point**. Nothing can tell you a page is _about_ to navigate, so a reaction landing later than the settle still won't appear, and "no changes" is never proof that nothing happened. A synchronous navigation was never affected either way: the dispatch already blocks until it commits.

- 759c1a1: feat(cli): --verbose says where the config came from

  Config auto-discovery stats `./a11y.config.json` in the directory you run from and
  nowhere else — no upward walk, which is deliberate for v1. The consequence is a
  quiet one: run from a subdirectory and you get no config, every default reverts to
  its built-in, and nothing says so. The config is right there on disk, so the
  natural conclusion is that config defaults don't work.

  `--verbose` now prints one line before anything depends on it:

  ```
  config: /work/app/a11y.config.json (auto-discovered)
  config: /work/app/custom.json (from --config)
  config: skipped (--no-config); built-in defaults only
  config: none found — looked for /work/app/nested/a11y.config.json
    auto-discovery checks the directory you run from and does not walk upward, so a
    config in a parent directory is not picked up. Pass --config <file> to name one.
  ```

  Paths are absolute deliberately. The failure this exists for is a config that is
  real but not where the command ran from, and `a11y.config.json` is what the user
  already believes they have — a relative path would add nothing.

  The `none found` line carries three things because each answers a different
  question: which path was checked, why checking elsewhere won't help, and what to
  do instead. Knowing the path alone doesn't tell you that no other path ever will
  be searched.

  Behaviour is unchanged without `--verbose`, and discovery itself is untouched — an
  upward walk to the git root would change documented behaviour and is a separate
  call.

- c10cfad: feat!: a page's identity is now separate from its display label

  `SnapshotPage.name` was documented as _"Diff join key + display label"_ — one
  field with two jobs. Because the join key **was** the label, changing the label
  changed what the tool believed the page was. Three failures came from that one
  conflation:

  - renaming a page for readability un-suppressed its baseline;
  - auditing a bare URL and later naming it in a config did the same;
  - the same page on localhost vs prod only paired if you kept the names
    character-identical by hand.

  No single field fixes all three — the URL breaks the third (which is why `name`
  was chosen over it), the label breaks the first two. So identity is its own
  field now, derived from the part of a URL that survives both:

  | field  | job                                      | default                 |
  | ------ | ---------------------------------------- | ----------------------- |
  | `id`   | join key — diff, baselines, fingerprints | the URL's path + search |
  | `name` | display label, free to change            | the redacted URL        |
  | `url`  | where it was captured                    | —                       |

  Config entries take an optional `id` to collapse routes the path separates, or
  to separate two sites that share one. Two pages with the same id is a **hard
  error** naming both URLs and the fix — silently blending two pages' findings is
  the worst outcome this model can produce.

  The rule is not new: `differentUrl` already compared path + search + hash and
  ignored the origin when deciding whether a checkpoint diff spanned two pages.
  This promotes it to the identity it was always implying, and both now read the
  same `pageIdOf` so a second definition can't drift into existence.

  **Breaking.** `ARTIFACT_SCHEMA_VERSION` and `BASELINE_SCHEMA_VERSION` are both
  `2`, because a finding's fingerprint now keys on the page's id rather than its
  label — the hashes in a pre-upgrade file were computed over a different tuple,
  and comparing the two schemes reports unchanged findings as fixed + new.

  The two formats are treated differently, and the asymmetry is the point:

  - **Artifacts are converted on read.** A v1 artifact holds the page `url` (→ the
    identity) and each finding's own components (rule, role, locator, …), so it
    can be re-keyed to produce exactly what a fresh capture of that page hashes.
    Nothing is guessed and nothing is lost — an old `a11y-snapshot.json` still
    diffs correctly against a new one, with no re-record.
  - **Baselines are refused by name.** A baseline stores no URL, only a label, so
    its identity cannot be derived from what it holds. Guessing was rejected
    outright: a wrong guess silently suppresses a real finding.

  **Upgrading a baseline.** Run `real-a11y snapshot --update-baseline`. It
  replaces an unreadable baseline rather than refusing it — refusing would be a
  dead end, since that is the command the refusal points you at — and says so, so
  the `+new/-stale` counts stay interpretable. **Any `note` you wrote on an entry
  does not survive**, and a note is the only part of a baseline nothing can
  regenerate, so recover those from version control before committing.

  The id is derived from the **redacted** url, so a `?token=…` never reaches the
  artifact, the fingerprints or the committed baseline through this new field.
  Schemes with no route — `data:`, `about:`, `blob:` — get no id at all and fall
  back to the display label, which is the pre-identity behaviour and the right
  answer for a content-addressed URL.

  **Two config entries that differ only by `rootSelector` are now an error.**
  Since the native-only migration both `audit` and `snapshot` read the whole
  document, so such a pair names one URL and measures the same thing twice — one
  page, one id. It used to warn and audit the page twice identically. Delete the
  redundant entry, or give one an explicit `id`.

  `import_checkpoint` no longer rewrites an imported page under the store label —
  it did that because a label was an identity, and the rewrite would now break the
  join it once repaired, so an artifact is stored as it arrived. Cross-tool diffs
  (MCP `export_checkpoint` → CLI `diff`) work as a result, which they never have.

  `diffLabeledCheckpoints` mostly stands down too: for a page with a real route
  both sides derive the same id and join on their own. It keeps its neutral
  re-fingerprint for one case — when **neither** side has a route (`data:`,
  `about:blank`), where the id falls back to the display label and two checkpoints
  of one unchanged page would otherwise report every finding as removed + re-added
  with no note explaining why. One routed side and one not stays a genuine
  mismatch and is not forced together.

  `A11Y_PAGES` entries take an optional `id`, matching config `urls` entries. Two
  pages resolving to one identity is a hard error, so the remedy has to be
  reachable from whichever page list you use — `A11Y_PAGES` is the documented
  drop-in for the CI guide, and "rewrite it as a config file" is not an answer.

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

- 0cf3860: Internal restructure: the daemon's `SessionRegistry` moved into the private workspace package `@real-a11y-dev/session-registry` (bundled into the CLI dist), so the upcoming MCP session support can embed the identical scheduling, identity-pinning, and idle-timeout semantics. No behavior change — the registry code, its tests, and the daemon E2E suite are unchanged apart from the package boundary and consumer-neutral error types.
- 8cc6078: fix: `FlagValues` admits the array values `parseArgs` actually produces

  `FlagValues` was `Record<string, string | boolean | undefined>`, but three flags
  are declared `multiple: true` — `--audit-origin`, `--step` and
  `--ignore-view-line` — so `node:util.parseArgs` hands back a `string[]` for them
  and always has.

  Nothing misbehaved at runtime, because the commands already guard with
  `Array.isArray(...)`. The cost was to the type: those guards read as dead code
  to both a reader and the compiler while being the branch that actually fires,
  and one call site had already been patched by hand to accept `string[]` locally.
  `FlagValue` is now a named alias carrying the array arm, used by every parser
  helper.

  The type was wrong for as long as it existed because the files that pass real
  array values — the tests — were excluded from typechecking.

- fea46b0: Declare each command's producer support once, on the command table.

  Which commands accept `--producer native` was recorded in three places that could disagree: a `supportsNative` boolean passed in at each of five `producerOf` call sites, a hand-written `"native works with: audit, tree, outline"` list inside the refusal hint, and the Producer column in the docs. The hint's list is the one that had already drifted — it is offered to someone who just hit a refusal, so a stale entry sends them at a command that will refuse them too.

  `CommandSpec` now carries `producers` (and `group`, the command reference's section). `producerOf` reads support from the table instead of taking it as an argument, and builds the hint's alternatives from the same place — filtered to commands that both support native and actually expose `--producer`, so the act commands (native-only, no such flag) are never suggested as somewhere to pass it.

  No behavior change: the same commands accept native, and the hint reads the same today. It just can't fall out of step tomorrow.

  **Superseded in this same release.** `--producer` was removed entirely — each surface now has exactly one correct producer, so there is nothing to choose and no refusal hint to keep current. `producers` and `group` outlive the flag: `producers` became a description of which producer a command _reads_ (still the fact that decides whether `--root` applies, and still what `docs/surface.json` publishes), and deriving it from the table rather than a hand-written list is what kept that removal honest.

- adeffcf: `snapshot` now rejects a typed `--root` instead of silently ignoring it.

  `snapshot` scopes each page by that page's `urls[].rootSelector` — that's what
  makes its artifact a faithful record of the config, and what keeps two snapshots
  of the same route comparable. It never read `--root`, but it accepted the flag
  and dropped it, exiting 0 with an artifact whose `v1:` fingerprints looked like
  they came from a scope that was never applied. It now errors (exit 2) and points
  at `urls[].rootSelector`, or `audit --root` for a one-off scoped run.

  A project-wide `defaults.root` is unaffected: it's config aimed at `audit`, not
  an instruction for this run, so `snapshot` still ignores it silently rather than
  failing every run. `snapshot --help` no longer lists `--root`.

- Updated dependencies [37f5859]
- Updated dependencies [37f5859]
- Updated dependencies [4e3c10a]
- Updated dependencies [b2ccee0]
- Updated dependencies [37f5859]
- Updated dependencies [bbbcb04]
- Updated dependencies [823d1cc]
- Updated dependencies [0aa04c5]
- Updated dependencies [135ccc3]
- Updated dependencies [6785622]
- Updated dependencies [43f085c]
- Updated dependencies [b304069]
- Updated dependencies [0a41085]
- Updated dependencies [c10cfad]
- Updated dependencies [a4cfac8]
  - @real-a11y-dev/browser@0.1.0-beta.12
  - @real-a11y-dev/snapshot@0.1.0-beta.12
  - @real-a11y-dev/audit@0.1.0-beta.12
  - @real-a11y-dev/serialize@0.1.0-beta.12

## 0.1.0-beta.1

### Minor Changes

- a7191a1: Adopt the accessibility gate on a codebase that already has findings. `real-a11y snapshot --update-baseline` records today's findings in a committed `.a11y-baseline.json`; `--baseline <file>` then suppresses exactly those, and the new `--fail-on` on `snapshot` (default `never`) counts only what's left — so the build fails on genuinely **new** findings while known debt is tracked, visible, and non-blocking.

  Report truth, gate policy: suppressed findings stay in every artifact and report, marked `"suppressed": true` — the baseline changes what fails the build, never what you can see. Matching reuses the same two-tier identity matcher as `diff`, so a renumbered `:nth-of-type` locator or a re-indented subtree doesn't silently un-suppress an accepted finding. A baselined finding that gets fixed produces a stale-entry warning (never a failure); `--update-baseline` prunes stale entries deterministically and carries forward the `note` field of every entry that still matches — annotate accepted debt with ticket links and they survive the rewrite. Malformed or version-mismatched baselines are hard errors (fail-closed), because a silently-ignored baseline would un-gate everything it was supposed to accept.

  Also exported from the programmatic API: `loadBaseline`, `applyBaseline`, `buildBaseline`, `serializeBaseline`, and the `Baseline`/`BaselineEntry`/`BaselinePage` types.

- cfa60ad: `a11y.config.json` becomes a **project config** in the Jest/ESLint sense: a new `defaults` block seeds any flag you don't pass, on **every** command (today only `snapshot` read a config).

  ```json
  {
    "defaults": {
      "device": "iPhone 13",
      "waitUntil": "networkidle",
      "failOn": "error"
    },
    "urls": ["http://localhost:3000/", "http://localhost:3000/about"]
  }
  ```

  ```sh
  real-a11y audit http://localhost:3000   # iPhone 13, networkidle, fail-on error — no flags
  real-a11y audit                         # audits every URL in the config — no URL to re-type
  ```

  - **`urls` names your routes once.** Entries are bare URL strings (name defaults to the URL) or `{ url, name?, rootSelector?, sourcePath? }` objects. A bare `real-a11y audit` (or `snapshot`) with no positional audits the whole list; single-view commands (`tree`/`outline`/`tabs`/`list`) still take one URL. `urls` is **optional** — a `defaults`-only config is valid — and `pages` is kept as the former name.
  - **Precedence:** `flag > env var > config defaults > built-in`. An explicit flag always wins; `--no-config` (now accepted by every command) opts a run out. Defaults are **scoped to each command** — a default only seeds a flag that command declares, and never one an explicit flag mutually excludes (so `defaults.device` can't reach the emulation-free `login`, nor defeat an explicit `--cdp`).
  - **Validated by the same parsers as flags** — a config default becomes a "virtual flag," so `defaults.failOn: "sometimes"` errors exactly like `--fail-on sometimes`, and the config loader stays strict/fail-closed (an unknown or mistyped `defaults` key is a hard error). `format` is validated per command — `format: "sarif"` works for `snapshot`, errors on `audit`.
  - **Config-settable:** `root`, `device`, `viewport`, `waitUntil`/`settleMs`/`timeoutMs`, `headful`, `storageState`, `auditOrigins`, `format`, `rules`, `failOn`, `annotate`, `includeGeneric`, `baseline`, `ignoreViewLine`, `maxLines`, `maxPages`, `explain`. Path defaults (`storageState`, `baseline`) resolve relative to the config file, so a committed config is portable.
  - **Not settable** (deliberately): the per-run/destination flags (`output`, `quiet`, `verbose`) and the security-sensitive `allow-file`/`cdp`.
  - Discovery is the cwd `a11y.config.json` (or `--config <file>`); it's loaded once and shared, so `snapshot` doesn't parse it twice. This also finally wires `config.failOn`, which was validated-but-ignored before.
  - Top-level `rules`/`failOn`/`device` are kept as back-compat shorthand for `defaults.*` (`defaults` wins if both are set).

- 3a0e81b: `diff` and `snapshot` gain `--only <findings | views>` — report a single axis: `--only findings` (the accessibility problems) or `--only views` (the tree/outline/tab-order structure). On `diff` it trims the report for focused CI comments; on `snapshot` it shapes the `--format md` report (`--md --only views` exports a page set's views; `--md --only findings` a findings report).

  It's strictly an **output** filter: the exit gate is computed from the full findings either way, so `--only views` in a CI job can't silently disable enforcement — the run can exit non-zero while showing only structure. What explains a gating exit: on `diff`, the always-present one-line findings summary; on `snapshot`, a stderr note (`real-a11y: gate: N unsuppressed finding(s) …`) — the views-only report itself is a pure structure export with no findings content. In `diff --format json`, the filtered axis's arrays are omitted (`views`/`structural` under `--only findings`; `new`/`changed`/`removed` under `--only views`); the summary and per-page `structuralDiff` boolean always ship.

  `snapshot --only … --format json` writes a **partial artifact**: the filtered axis is stripped from the pages and the new `meta.only` field records the capture mode (additive — full artifacts carry `meta.only: null`, schemaVersion stays 1). Partial artifacts are machine exports, not diff inputs: `diff` rejects them with exit `2` and a re-generate hint, because an empty-because-filtered axis is indistinguishable from empty-because-clean and would read as everything-new or all-removed. (Caveat: CLI versions before this release don't know `meta.only` and would diff a partial artifact without complaint — regenerate with matching versions, as with any artifact.) `sarif`/`junit`/`jsonl` are findings-shaped by construction and reject `--only`.

  Designed as one enum flag rather than a `--findings-only`/`--views-only` pair: contradictory states are unrepresentable, and a config default (`"defaults": { "only": "findings" }`) is overridable from the command line by passing the other value. Under `--only findings`, view-axis modifiers (`--explain`, `--max-lines`, `--ignore-view-line`) are uniformly inert rather than errors, so an `a11y.config.json` `defaults: { "explain": true }` can coexist with an explicit filter.

- 31deea2: `--producer native` — audit Chromium's own accessibility tree from the CLI.

  The default (`--producer dom`, unchanged) injects the page-bundle and walks the light DOM in the page. `--producer native` instead reads Chromium's own accessibility tree over CDP (`@real-a11y-dev/browser`'s `nativeTree`) and serializes + audits it in Node — so it reaches structure no in-page walk can, most visibly a `<video controls>`'s play/scrubber/mute controls, which live in a closed user-agent shadow root:

  ```sh
  real-a11y tree https://example.com/player --producer native   # media controls appear
  real-a11y audit https://example.com/player --producer native  # and get audited
  real-a11y outline https://example.com --producer native
  ```

  Native is whole-document and read-only, so the flag is accepted only where that fits: `audit`, `tree`, and `outline`. Commands that carry a tab sequence (`tabs`, `inspect`, `snapshot`) or run the in-page `listByRole` (`list`) reject `--producer native` with guidance, and `--producer native` can't be combined with `--root` (it audits the whole document).

  `@real-a11y-dev/snapshot` gains `projectNativeTree(tree, options?)` — the shared projection that turns a native `ExtractionResult` into the same `CleanSnapshot` the DOM producer yields (serialize + audit in Node, empty tab order). It's what the CLI's native path builds on, and it's reusable by any consumer opting into the native producer.

- 1b862d1: CI interop reporters and diff-side baselines. `snapshot --format` now speaks `sarif`, `junit`, and `jsonl` alongside `json` (still the default) and `md` (`--md` stays as shorthand):

  - **`sarif`** — SARIF 2.1.0 for GitHub code scanning (upload with `codeql-action/upload-sarif@v4` and findings land in the Security tab), Azure DevOps, and the VS Code SARIF viewer. Built to survive the known interop traps: results anchor to repo **file paths** (the page's `sourcePath` from the config, else the config file — never a bare page URL, which GitHub silently won't display), so `sarif` requires `--config`; alert identity is supplied via `partialFingerprints.primaryLocationLineHash` = the stable `v1:` fingerprint, so alerts neither collapse nor churn on unrelated edits; `automationDetails.id` is scoped per config, not per page; and baseline-suppressed findings are excluded entirely, because GitHub ignores SARIF `suppressions[]`.
  - **`junit`** — one suite per page, one failing case per finding, baselined findings as `skipped`, a passing placeholder for clean pages (empty suites read as "no tests ran" in some ingesters), XML-escaped throughout.
  - **`jsonl`** — one finding per line for `jq`/grep pipelines; no framing records; suppressed findings flagged.

  `diff` now takes `--baseline <file>` too: a NEW finding the baseline accepts renders as `new (baselined)` — reported, never gating — closing the loop with `snapshot --update-baseline`. The `a11y.config.json` page entries gain a `sourcePath` field (carried into the snapshot artifact) for SARIF anchoring. Reporters are exported from the programmatic API as `renderSarif`, `renderJUnit`, and `renderJsonl`.

  The structural (tab-order) view diff no longer explodes on an insertion: the serialized tab list is numbered, so adding one focus stop used to renumber every stop after it and report ~40 "changed" lines. The tab view now compares by stop content (the `NN.` counter is dropped before diffing), so one inserted stop is one added line — the tree and outline views are unchanged, keeping indentation depth and heading `(level N)`.

- 7e612e4: `snapshot` now takes a **URL positional**, like every other command — the config is optional, for multi-page/policy:

  ```sh
  real-a11y snapshot https://example.com -o base.json    # single page, no config
  real-a11y snapshot                                     # pages from a11y.config.json
  ```

  Pages resolve in precedence order: **positional URLs → `A11Y_PAGES` → `a11y.config.json`**. A positional URL's page name defaults to the URL (matching `audit`/`tree`). This removes the inconsistency where `snapshot` was the only command that couldn't audit a URL you just type — making the snapshot → diff flow usable without writing a config first.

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

- d693a00: Make `diff` focus-aware. Now that serialized snapshots mark the focused element with `[focused]` (see `@real-a11y-dev/serialize`), the `diff` command:

  - **Excludes the marker from the structural diff.** Focus isn't structure, so a pure focus move (same elements, only the focused one differs) no longer shows as phantom add/remove churn in the multiset views or the `--explain` statements.
  - **Reports the transition under `--explain`** as a `Focused element changed: <from> → <to>` statement (or "focus now starts on…" / "focus no longer starts anywhere…" when it appears or vanishes). On a page where only focus moved, that one statement is the entire structural summary.

  The literal unified diff still shows the `[focused]` line change, so the raw view stays faithful.

  Note: when comparing a base snapshot captured with an older CLI (no marker) against a PR snapshot from this version, an autofocused page shows a one-line focus change. Regenerate both sides after upgrading, as with any baseline.

- ba4ba95: New package `@real-a11y-dev/snapshot` — the snapshot engine, extracted from `@real-a11y-dev/cli`. It owns the deterministic finding fingerprints, the diffable `a11y-snapshot.json` artifact, the findings/views/unified diff, and baselines, depending on nothing but `@real-a11y-dev/audit` and `@real-a11y-dev/core`. It's Node-only (`node:crypto`) and never enters the page bundle, which makes it the single place a snapshot is captured and compared — so a snapshot taken by the CLI and diffed by the MCP server (or vice-versa) is byte-for-byte identical. The `CliError` the artifact and baseline readers used to throw is now a domain `SnapshotFormatError`.

  **Breaking for `@real-a11y-dev/cli`: it no longer exposes a programmatic `.` library entry — the CLI is a command, not a library.** Everything the old `api` surface re-exported (fingerprints, the artifact, the findings/views/unified diff, baselines, sanitization) now lives in `@real-a11y-dev/snapshot`; import it from there instead. The `real-a11y` binary — its commands, flags, output, and exit codes — is byte-for-byte unchanged (verified against the CLI e2e suite). The CLI also drops its direct `@real-a11y-dev/core` dependency (it followed the engine into `snapshot`) and gains `@real-a11y-dev/snapshot`.

### Patch Changes

- e2eca34: New package `@real-a11y-dev/browser` — the browser driver, extracted from `@real-a11y-dev/mcp` (the `BrowserSession`) and `@real-a11y-dev/testing` (the injected page-bundle and its IIFE build). It is the one place that touches Playwright: `BrowserSession` drives a real Chromium and injects the page-bundle that installs `window.__realA11y__`. Deps: `@real-a11y-dev/audit` + `@real-a11y-dev/serialize` + `@real-a11y-dev/core`, with an optional `playwright` peer.

  This completes the platform re-layering. The CLI, the MCP server, and the testing Playwright adapter now all drive the browser through this single package, so a tree captured by any of them is byte-for-byte identical — the bundle is built and resolved in exactly one place.

  - **`@real-a11y-dev/mcp`** imports `BrowserSession` from `@real-a11y-dev/browser` and **drops its `@real-a11y-dev/testing` dependency entirely** — the page-bundle was its last tie to the test-helper package. It also **removes the `./browser` subpath export**: import `BrowserSession` / `A11ySession` / `OpenOptions` / … from `@real-a11y-dev/browser` instead of `@real-a11y-dev/mcp/browser`.
  - **`@real-a11y-dev/cli`** imports the browser session from `@real-a11y-dev/browser` and **drops its `@real-a11y-dev/mcp` dependency** (it only wrapped mcp for the browser). Installing the CLI no longer pulls in the MCP SDK.
  - **`@real-a11y-dev/testing`** keeps its public API unchanged — `@real-a11y-dev/testing/playwright`'s `attach()` behaves identically. Internally its adapter now injects `@real-a11y-dev/browser`'s page-bundle (via the exported `PAGE_BUNDLE_PATH`) instead of building its own.

  Verified byte-for-byte against the CLI, MCP, and testing e2e suites.

- 642634e: `real-a11y diff` output now reports **two clearly labeled axes** so the counts can't be misread. The markdown header was a single `0 new · 0 changed · 0 fixed · structure changed on 1 page` line — which made an all-clean findings count sitting next to a structure change read as a contradiction. It's now:

  ```
  ### Accessibility diff

  **Findings** (gate CI): 0 new · 0 changed · 0 fixed — none changed
  **Structure** (advisory): changed on 1 page — new or reordered headings, landmarks, or tab stops
  ```

  _Findings_ are the accessibility problems that gate CI; _structure_ is the shape of the semantic tree (advisory, never gates) — so adding a valid new section moves the structure without introducing a single new finding. The terminal (`pretty`) summary is likewise labeled `findings:`.

- 6a1e5b8: `real-a11y diff` now warns on stderr when the two snapshots share no page `name` at all. Pages join by name, never URL, so two snapshots taken with positional URLs (whose names then default to URLs differing by host/port) matched nothing: every page read as added/removed, no structure was ever compared, and `--explain` silently had nothing to add — a diff that looked like it worked but compared nothing. The report and exit code are unchanged; only the warning is new.
- 84535a1: Add **a11y snapshot checkpoints** to the MCP server — six tools that give an AI agent the CLI's snapshot + diff power mid-session: capture a page, change something (deploy, feature toggle, DOM edit), then ask what accessibility findings are new / changed / fixed, with the _same_ `v1:` fingerprint identity the CI a11y-diff bot uses.

  - `checkpoint_findings` / `diff_findings` — snapshot the current page under a name, then re-snapshot and diff against it.
  - `diff_checkpoints` — diff two already-stored checkpoints.
  - `list_checkpoints` / `export_checkpoint` / `import_checkpoint` — inspect the store, and bridge to/from CLI-generated `a11y-snapshot.json` artifacts.

  Checkpoints are in-memory, LRU-capped (20), and **survive navigation by design** — so you can `checkpoint_findings("prod")`, open a preview URL, and `diff_findings("prod")` for a cross-deploy accessibility diff in one session. `close_browser` clears them.

  `@real-a11y-dev/snapshot` gains **`buildSnapshotPage()`** — the single capture→fingerprint assembler the CLI's `snapshot` command and the MCP server both call, so their fingerprints are identical (guarded by a cross-tool golden test). `@real-a11y-dev/cli`'s snapshot command re-points to it with byte-for-byte identical output.

- cd87cd2: Import the audit engine from its canonical home, `@real-a11y-dev/audit`, instead of through `@real-a11y-dev/testing`'s re-export — production packages no longer reach the findings engine through the test-helper package.

  - **`@real-a11y-dev/cli` no longer depends on `@real-a11y-dev/testing` at all.** `Finding` / `A11yRule` / `ALL_RULES` / `INTERACTIVE_ROLES` now come from `@real-a11y-dev/audit`, and `ROLE_FILTER_GROUPS` from `@real-a11y-dev/core` (its real home). Installing the CLI no longer pulls in a test-runner-oriented package.
  - **`@real-a11y-dev/mcp`** imports `Finding` / `A11yRule` / `ALL_RULES` from `@real-a11y-dev/audit`. It still depends on `@real-a11y-dev/testing` for one thing only — the browser page-bundle (`page-bundle.iife.global.js`) it injects at runtime — and that remaining tie is removed when the browser layer is extracted to its own package.

  Pure re-point: the re-exported symbols are identical (audit is where they were always defined), so there is no public API or output change. Verified byte-for-byte against the CLI and MCP e2e suites.

- Updated dependencies [beae032]
- Updated dependencies [cafe048]
- Updated dependencies [9d080eb]
- Updated dependencies [cf426d3]
- Updated dependencies [e2eca34]
- Updated dependencies [31deea2]
- Updated dependencies [84535a1]
- Updated dependencies [0680dc9]
- Updated dependencies [ba4ba95]
  - @real-a11y-dev/audit@0.1.0-beta.11
  - @real-a11y-dev/browser@0.1.0-beta.11
  - @real-a11y-dev/snapshot@0.1.0-beta.11

## 0.1.0-beta.0

### Minor Changes

- 18dda52: New package `@real-a11y-dev/cli` — the Real A11y engine as a shell command (`real-a11y`), for one-shot audits, scripts, and CI gates. `real-a11y audit <url>` prints every violation grouped by rule with per-instance CSS locators and exits `1` on errors by default (`--fail-on error|warning|never`), so a passing pipeline means the page really has no findings; exit codes `0/1/2` are a frozen contract. `tree`, `outline`, `tabs`, `list`, and `inspect` print the perception views — what a screen reader actually hears — straight from one extraction.

  Built for automation: `--format json` emits a stable envelope (`schemaVersion: 1`) in which every finding carries a stable `v1:` fingerprint (the identity that phase-2 `diff` and baselines will match on); under GitHub Actions the CLI additionally emits grouped `::error`/`::warning` annotations and a job-summary report automatically. Local builds audit directly (`real-a11y audit ./dist/index.html`); `--device`, `--viewport`, `--root`, `--wait-until/--settle/--timeout`, `--headful`, and `--cdp` (attach to a logged-in Chrome) cover dynamic and authenticated pages.

  Hardened by default: everything returned from the audited page is sanitized at the browser boundary (terminal escape/bidi injection, hostile page realms, secret-bearing URLs are redacted in every sink), reports are deterministic (no timestamps, stable ordering), and human output never conveys severity by color alone. Playwright is an optional peer dependency, lazily imported, with actionable errors when it (or Chromium) is missing. Zero new runtime dependencies.

- e736c75: Track accessibility regressions across a PR. `real-a11y snapshot` audits a whole page set (from `a11y.config.json` or the `A11Y_PAGES` env) and writes one diffable JSON artifact — findings with stable `v1:` fingerprints plus the tree/outline/tabs views per page (or `--md` for a human report). `real-a11y diff base.json pr.json` then classifies the two as **new / changed / fixed** and exits 1 only on NEW findings at/above `--fail-on`, so pre-existing debt never blocks a PR and fixes never gate.

  The diff is finding-identity-aware, not a line diff: a two-tier matcher (exact fingerprint, then greedy best-match per rule on locator/context/tag similarity) means a renumbered `:nth-of-type` locator, a re-indented subtree, or an inserted sibling reads as unchanged — only a real violation change is reported. `diff` is pure (no browser). Adds the strict, fail-closed `a11y.config.json` loader (a typo'd key is an error, so a mistake can't silently un-gate CI), `pretty` / `json` / `md` diff output, and the `diffFindings` / `diffArtifacts` / `parseSnapshotArtifact` programmatic API.

- 18dda52: Audit pages behind a login, without ever handing the tool a password. `real-a11y login <url> --save auth.json` opens a visible browser, you log in by hand (MFA/SSO/passkeys all work), press Enter, and the session is saved; `--storage-state auth.json` on `audit`/`inspect`/`tree`/`outline`/`tabs`/`list` then audits as that logged-in user. The saved file is written `0o600` and the command warns if it lands un-gitignored inside a repo.

  Under a loaded session, auditing is **origin-pinned**: extraction is refused if a page redirects off the target's origin (exit 2), so a stray or hostile redirect can't pull an unintended authenticated page into a report — `--audit-origin <origin>` allows a known SSO bounce. Storage-state files are validated up front with catalog-style errors that never echo their contents, `--storage-state` conflicts with `--cdp`, and an expired session surfaces an advisory "may have expired — re-run login" note. `login` is interactive-only (exits 2 with a clear hint in CI). Session storage isn't captured by storage state — `--cdp` remains the interactive fallback for apps that keep auth there.

### Patch Changes

- Updated dependencies [d8eaaf7]
- Updated dependencies [7a56937]
- Updated dependencies [9c3517c]
- Updated dependencies [18dda52]
- Updated dependencies [32fc4e6]
- Updated dependencies [18dda52]
  - @real-a11y-dev/testing@0.1.0-beta.10
  - @real-a11y-dev/mcp@0.1.0-beta.0
