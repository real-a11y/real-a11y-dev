---
title: "@real-a11y-dev/mcp — tools reference"
description: Every tool the Real A11y MCP server exposes — open_page, audit_page, the view tools, the checkpoint tools, the act tools, the timeline tools — with parameters and examples.
---

# MCP tools reference

The Real A11y MCP server exposes **twenty-two tools** to an MCP client (Claude Code, Claude Desktop, Cursor, and any other MCP-capable assistant). Each tool drives a real Chromium page and reports what a screen reader would actually perceive — computed roles, accessible names, and the defects assistive tech announces as broken — not what the HTML source claims.

Every page tool takes an optional **`session`** — a name (1–32 characters from `A–Z a–z 0–9 _ -`) selecting an independent live page with its own findings checkpoints and tree checkpoint. Omit it everywhere and the server behaves as a single-page tool (the `default` session). A typical run is [`open_page`](#open-page) → an audit or view tool ([`audit_page`](#audit-page), [`inspect_page`](#inspect-page), or a `get_*` view) → [`close_browser`](#close-browser). To interact, the loop is [`checkpoint_tree`](#checkpoint-tree) → an [act tool](#act) ([`click_element`](#click-element), [`type_text`](#type-text), [`focus_element`](#focus-element)) → [`diff_tree`](#diff-tree). To see what happened **between** two moments — focus dropping to the page and coming back, a status shown and replaced — read the [timeline](#timeline): each act tool returns the one its action caused, and [`start_timeline`](#start-timeline) / [`stop_timeline`](#stop-timeline) record across calls. Calls within one session are **serialized automatically** (a second call waits its turn instead of racing the first's navigation); different sessions run in parallel, each in its own browser. Sessions launch lazily on first use, are capped by [`REAL_A11Y_MCP_MAX_SESSIONS`](#real-a11y-mcp-max-sessions), and close on the [idle timeout](#real-a11y-mcp-session-idle-timeout-ms) or [`close_browser`](#close-browser). The `session` name selects a page context only — auth stays [operator-configured](#environment) and identical across sessions, never a tool parameter.

Every read is built from **Chromium's own accessibility tree**, read over CDP. There is no `producer` parameter: each surface has exactly one correct producer, so there is nothing to choose. Each read is the whole page, or one element of it when you pass a `rootSelector` ([Reading one element](#reading-one-element)), less what you name in `exclude` ([Leaving part of the page out](#leaving-part-of-the-page-out)). [`get_tab_order`](#get-tab-order) and [`start_timeline`](#start-timeline) take a `rootSelector` too, and there it is where an in-page walk starts: one name, two mechanisms. It includes the page's `<iframe>`s: each frame's document sits under its `html-iframe` row, and the audit checks the controls inside it, while `heading-order` and `landmark-structure` judge the page's own document only. That holds for a frame Chromium runs in a process of its own too (under site isolation, a cross-site or `sandbox`ed `<iframe>`), and the action tools act inside one the same way. Tool output is capped at **40,000 characters**; a larger page is truncated with a note naming the lever that tool actually has — a `rules` subset, a `rootSelector` to read one region, or a smaller sibling read such as [`get_heading_outline`](#get-heading-outline). [`export_checkpoint`](#export-checkpoint) is the one exception: a JSON artifact can't be truncated and stay parseable, so it fails instead.

Server behavior is configured entirely through [environment variables](#environment) — saved-login sessions, origin pinning, `file://` access, CDP attach. Credentials are never tool parameters, so session tokens stay out of the agent's context. On startup the server validates that configuration and **refuses to start** on a malformed storage-state file or an invalid origin (see [Environment](#environment)).

## All tools at a glance

Click a tool for its parameters.

**Session**

<!-- surface:begin mcp-tools-session -->

| Tool | Purpose |
| --- | --- |
| [`open_page`](#open-page) | Navigate to a URL and ready it for queries — call first. |
| [`close_browser`](#close-browser) | Close one named browser session, or all of them. |
| [`list_sessions`](#list-sessions) | List the live named sessions — URL, busy state, timestamps. |

<!-- surface:end mcp-tools-session -->

**Audit**

<!-- surface:begin mcp-tools-audit -->

| Tool | Purpose |
| --- | --- |
| [`audit_page`](#audit-page) | Every accessibility violation, grouped with CSS locators + severity — the flagship. |
| [`inspect_page`](#inspect-page) | Findings **plus** tree + outline from one read. |

<!-- surface:end mcp-tools-audit -->

**Views**

<!-- surface:begin mcp-tools-views -->

| Tool | Purpose |
| --- | --- |
| [`get_semantic_tree`](#get-semantic-tree) | Role + accessible-name tree — what a screen reader traverses. |
| [`get_heading_outline`](#get-heading-outline) | Heading outline (h1–h6) in document order. |
| [`get_tab_order`](#get-tab-order) | Focusable elements in keyboard Tab order — the one in-page read. |
| [`list_elements`](#list-elements) | Every element of one category (link / button / form / landmark / image / heading). |

<!-- surface:end mcp-tools-views -->

**Findings checkpoints**

<!-- surface:begin mcp-tools-findings-checkpoints -->

| Tool | Purpose |
| --- | --- |
| [`checkpoint_findings`](#checkpoint-findings) | Snapshot the page's findings under a name (survives navigation). |
| [`diff_findings`](#diff-findings) | Re-snapshot the page and diff it against a checkpoint: new / changed / fixed. |
| [`diff_checkpoints`](#diff-checkpoints) | Diff two already-stored checkpoints (no re-snapshot). |
| [`list_checkpoints`](#list-checkpoints) | List stored checkpoint labels with finding counts. |
| [`export_checkpoint`](#export-checkpoint) | Export a checkpoint as a snapshot JSON artifact (CLI-compatible). |
| [`import_checkpoint`](#import-checkpoint) | Load an external snapshot artifact as a checkpoint. |

<!-- surface:end mcp-tools-findings-checkpoints -->

**Tree checkpoints and timeline**

<!-- surface:begin mcp-tools-tree-checkpoints -->

| Tool | Purpose |
| --- | --- |
| [`checkpoint_tree`](#checkpoint-tree) | Capture the current tree as an interaction-diff baseline. |
| [`diff_tree`](#diff-tree) | Diff the tree since `checkpoint_tree` — what an interaction changed. |
| [`start_timeline`](#start-timeline) | Start recording focus moves, live-region announcements and the clicks, keys and typing that caused them, in order. |
| [`stop_timeline`](#stop-timeline) | Stop the recording and return its lines (and, on request, its events as JSON). |

<!-- surface:end mcp-tools-tree-checkpoints -->

**Act**

<!-- surface:begin mcp-tools-act -->

| Tool | Purpose |
| --- | --- |
| [`click_element`](#click-element) | Real click at the node matched by role + accessible name. |
| [`type_text`](#type-text) | Replace a text field's value; the result never echoes the text. |
| [`focus_element`](#focus-element) | Move real keyboard focus; flags text fields for a follow-up `type_text`. |

<!-- surface:end mcp-tools-act -->

## Session

Bracket every audit with these. `open_page` navigates and readies a page; `close_browser` tears sessions down; `list_sessions` shows what is live. Every page tool's optional **`session`** parameter names which live page it operates on — see the [overview](#mcp-tools-reference) for the semantics.

### `open_page`

*Session · mutates its session's page · call first.*

Navigate the browser to a URL and inject the extraction engine so the page is ready for queries. On dynamic sites (SPAs, consent dialogs) set `waitUntil: "networkidle"` and/or `settleMs` so the page settles before extraction. Pass `device` to audit the **mobile or tablet** layout — which can differ substantially from desktop (a `menubar` collapses to a hamburger `button`, content is hidden or reordered).

Parameters:

- **`url`** — string (absolute URL) — **required** — the page to open. Only `http`, `https`, and `data:` are allowed; `file://` is refused unless [`REAL_A11Y_MCP_ALLOW_FILE=1`](#real-a11y-mcp-allow-file).
- **`waitUntil`** — `"load"` \| `"domcontentloaded"` \| `"networkidle"` \| `"commit"` — optional (default `"load"`) — navigation wait state. `"networkidle"` is the most reliable "the SPA finished rendering" signal, at the cost of latency.
- **`settleMs`** — integer, 0–15000 — optional (default `0`) — extra fixed wait after the wait state for late JS and consent dialogs to settle.
- **`timeoutMs`** — integer, 0–120000 — optional (default `30000`) — navigation timeout.
- **`device`** — string — optional — a Playwright device name (`"iPhone 13"`, `"Pixel 7"`, `"iPad Pro 11"`) to emulate. Omit for desktop. Not supported over [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp).
- **`viewport`** — object `{ width: integer, height: integer }` (both positive) — optional — explicit viewport override, layered on top of `device`.
- **`locale`** — string (BCP 47 language tag) — optional — the page's language, e.g. `"fr-FR"`. Sets `navigator.language`, `Accept-Language` and the default of every `Intl` formatter, so dates, numbers and text the page formats for its reader reach the tree as that reader hears them. Chromium's own control names (a date field's "Day", "Month", "Year") stay in the browser's language. Omit for the browser's default. A tag that isn't BCP 47 is refused before the page opens. Not supported over [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp).
- **`timezoneId`** — string (IANA time zone name) — optional — the page's time zone, e.g. `"Asia/Tokyo"`. Omit for the time zone of the machine running the server. A name that isn't an IANA time zone is refused before the page opens. Not supported over [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp).
- **`session`** — string, `1–32` characters from `A–Z a–z 0–9 _ -` — optional (default `"default"`) — the named session to open the page in. Every page tool takes this parameter with the same meaning; it is documented once here.

An agent calls this before any other tool, e.g. to open a signup flow's mobile layout before auditing it:

```json
{ "url": "https://example.com/signup", "waitUntil": "networkidle", "settleMs": 500, "device": "iPhone 13" }
```

The reply reports the resolved URL — **redacted**, like every URL this server prints, since a redirect chain can end on a one-time token — the page title, sanitized because it is page-controlled, any device/viewport emulation, a `Locale:` and a `Time zone:` line when you passed those, a `Context:` line when a changed `device`, `viewport`, `locale` or `timezoneId` rebuilt the session's browser context (cookies, storage and page state from earlier calls are gone; a configured storage state is loaded again), and the **browser mode** — headless is the default, so without that line a human watching for a window concludes the browser never opened; over a CDP attach it reports the attach instead, since the window belongs to the browser it joined.

The tool description also states the **session** state, because an agent that can't tell whether it's looking at a logged-out page will either try to log in or misreport what it audited. Three cases:

| Server started with | What the agent is told |
| --- | --- |
| [`REAL_A11Y_MCP_STORAGE_STATE`](#real-a11y-mcp-storage-state) | Pages open **already authenticated** — don't visit a login page. |
| [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp) | Pages inherit whatever sessions **that** browser holds — check what you got. If it's logged out, only the human at that window can sign in; no variable changes it. |
| neither | Pages behind auth open **logged out** — here are the two variables that fix it. |

The CDP row is its own case rather than a flavour of "unauthenticated": an attach never carries a storage state (the two are mutually exclusive), yet it reuses the attached browser's own context, so its pages usually *are* signed in. Telling that agent to restart with `REAL_A11Y_MCP_CDP` would prescribe the setup already in force.

In all three, there is deliberately **no credential parameter** — auth is operator-configured so session tokens never enter the agent's context.

### `close_browser`

*Session · tears sessions down.*

Close a named browser session and free its resources, or every live session at once. Over a CDP attach it closes only the tabs the server created and disconnects — it never closes the user's own Chrome or their other tabs.

Closing a session also **discards that session's saved findings checkpoints** — [`export_checkpoint`](#export-checkpoint) anything that needs to outlive it first. This is the *only* thing that discards them; the [idle timeout](#real-a11y-mcp-session-idle-timeout-ms) closes the browser and keeps them.

Parameters:

- **`session`** — string — optional (default `"default"`) — the session to close. Closing a session that isn't open reports that rather than failing.
- **`all`** — boolean — optional (default `false`) — close **every** live session instead of just one.

The two are **not combinable**: `all=true` together with a `session` is refused rather than silently closing everything, since a destructive tool doing more than it was asked is the expensive kind of surprise.

### `list_sessions`

*Session · read-only · takes no arguments.*

List every live named session: its name, current URL (redacted the same way the CLI's `session list` redacts), whether a call is running on it right now, and created / last-used timestamps. Sessions are created lazily by the first tool call that names them, so an empty list just means nothing has opened a page yet.

Parameters: none — and unknown ones are **rejected**, like every other tool here. `list_sessions({session})` is not a filtered view; it is a mistake, and it says so instead of quietly returning the full list.

## Reading one element

*`rootSelector` on [`audit_page`](#audit-page), [`inspect_page`](#inspect-page), [`get_semantic_tree`](#get-semantic-tree), [`get_heading_outline`](#get-heading-outline), [`list_elements`](#list-elements), [`checkpoint_findings`](#checkpoint-findings) and [`checkpoint_tree`](#checkpoint-tree).*

Each of those reads the whole page unless you pass `rootSelector`, a CSS selector for one element. The read is then that element and what it holds in Chromium's accessibility tree:

```json
{ "rootSelector": "#checkout" }
```

```
Scoped to rootSelector "#checkout": that element and what it holds, not the whole page.

form "Card"
  textbox "Name"
  button "Pay"
```

A scoped result opens with that line, so findings from one region never read as the page's. A whole-page result has no such line and is byte for byte what it was before the parameter existed.

The selector is `document.querySelector`'s: the **first match in the page's own document**, not inside an `<iframe>` or a shadow root. There is no default: leave it out for the whole page. A selector that names the document's own `<body>` or `<html>` (`body`, `:root`, `body.app`) reads the whole page too, and is reported as that, with no scope line.

### What a selector may say

A `rootSelector` says what an element is and where it is, never what state it is in. Every read withholds what a user typed into a field and what they chose in one ([what a field shows](#real-a11y-redact-input)), and a selector answers one question whatever the read prints: does it match. `input[type=password]:placeholder-shown` would match while the field is empty and match nothing once it holds something, and `input[value^="4"]` asks about the value itself wherever a framework mirrors it into the attribute, as React does. So the server takes this grammar, and refuses the rest:

- **Taken:** type, id, class and attribute selectors, `*`, the combinators (descendant, `>`, `+`, `~`) and selector lists (`,`), `:is()`, `:where()`, `:not()`, `:has()`, `:lang()`, `:root`, `:scope`, and the `:nth-child()`, `:nth-last-child()`, `:nth-of-type()`, `:nth-last-of-type()`, `:first-child`, `:last-child`, `:only-child`, `:first-of-type`, `:last-of-type` and `:only-of-type` pseudo-classes. What `:is()`, `:not()`, `:has()` and `:nth-child(… of …)` hold is held to the same grammar.
- **Refused:** every other pseudo-class (`:checked`, `:placeholder-shown`, `:valid`, `:in-range`, `:autofill`, `:focus`, `:empty`, `:dir()`, …), every pseudo-element, and an attribute selector on `value`, `checked`, `selected`, `aria-checked`, `aria-selected`, `aria-pressed`, `aria-current`, `aria-valuenow`, `aria-valuetext` or `aria-invalid`, by presence or by value. So is one on an attribute that can point at the chosen item: `tabindex` and `autofocus`, since a list's one tab stop is its chosen option, and every ARIA attribute that names another element by id (`aria-activedescendant`, `aria-controls`, `aria-describedby`, `aria-details`, `aria-errormessage`, `aria-flowto`, `aria-labelledby`, `aria-owns`). And one on `aria-description`, which a page can put on that option alone. Any other attribute is taken: `[data-testid="cart"]`, `[aria-label="Card"]`, `input[type=password]`.
- **Also refused with [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input):** an attribute selector on `href`, `src`, `poster` or `id`, which the reads withhold inside a rich-text editor. An id selector (`#checkout`) is taken.

The selector is read as Chromium reads it, so an escape (`:\63 hecked`), a comment, or a case change does not get past the check. A refused selector is a tool error that names the part, refused before anything reaches the page, on every tool that takes a `rootSelector` ([`get_tab_order`](#get-tab-order) and [`start_timeline`](#start-timeline) too) or an [`exclude`](#leaving-part-of-the-page-out), with or without `REAL_A11Y_REDACT_INPUT=1`:

```
rootSelector "input:checked" uses :checked. A rootSelector says what an element is and where it is, never what state it is in: …
```

No grammar can close a page that copies a choice into an attribute or a class of its own (`data-state="checked"`, `.is-filled`): this closes the platform's own. The CLI's `--root` and `--exclude` and the Playwright adapter's `rootSelector` and `exclude` are the operator's and the test author's own input, and take any selector.

The page is read whole and then cut at the element:

- **Every line is the whole tree's line.** A node inside the root has the role, name and states it has in an unscoped read, and a value the whole tree withholds stays withheld, [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) included. The first line is the element's own row; an element with no row of its own, such as a bare `<div>`, prints what it holds from the left margin.
- **What is inside follows Chromium's tree, not the markup.** The controls Chromium draws for a `<video controls>`, each `<iframe>`'s document and a shadow host's content come with the root. What an element inside the root owns through `aria-owns` is in; what one outside it owns is out.
- **The scope never widens.** An overlay mounted outside the root (a toast, a dialog portaled to `<body>`) is not in a scoped read. Behind an open modal dialog a root outside the dialog reads empty, as Chromium's tree is: scope to the dialog to read it.
- **A root with nothing in the tree says so.** An element hidden from assistive technology (`aria-hidden`, `display: none`, `hidden`), an inert one, one behind an open modal dialog and an empty one (a mount point read before the app rendered) all read as an empty tree. That is the true answer, and the result opens with it rather than passing quietly:

  ```
  Scoped to rootSelector "#toast", which has nothing in the accessibility tree (the element is empty, hidden, inert, or behind an open modal dialog), so nothing was read.
  ```

  With an [`exclude`](#leaving-part-of-the-page-out) that matched something, the reasons end in `, or holds only what exclude leaves out`.

- **A selector that names no element is refused.** It is a tool error naming the selector, never an empty result and never the whole page in its place:

  ```
  rootSelector "#nope" matched no element on the page. Pass a CSS selector that matches an element in the page's own document (not inside an <iframe> or a shadow root), or omit rootSelector for the whole page.
  rootSelector "a[" is not a valid CSS selector. Pass one document.querySelector accepts, such as main or #app, or omit rootSelector for the whole page.
  The page kept replacing the element rootSelector "main" matches while it was read. Let the page settle, then read again.
  ```

  The third is a page still rendering: the read is made again when the page replaces the element under it, and fails after three tries. Open the page with a `settleMs` or `waitUntil: "networkidle"`.

- **A scoped audit can't say the page has no `<h1>` or `<main>`.** A root that holds neither gets two `Skipped: Not checked: …` lines instead of two findings: the page may well have both, outside the root. Everything else `heading-order` and `landmark-structure` check runs on what the root holds. Read the whole page to check for the two.
- **A rule that looks above an element finds nothing above the root.** `image-alt` leaves out an icon inside a named button, because the button's name is what a screen reader reads. Scope to the icon itself and the button is not in the read, so the icon is reported. Scope to the control, not to what is inside it.
- **The act tools still find their target on the whole page.** A scoped read is a smaller view, not a mode: [`click_element`](#click-element) resolves `role` + `name` against the whole tree, so a name that is unique inside the root can still be ambiguous on the page.

A checkpoint remembers its root. [`diff_findings`](#diff-findings) and [`diff_tree`](#diff-tree) take no `rootSelector` of their own: each reads the page again at the root its checkpoint was captured at, so the two sides are the same element.

[`get_tab_order`](#get-tab-order) and [`start_timeline`](#start-timeline) run in the page, and their `rootSelector` (default `"body"`) is where that walk starts: the tab order inside the element, or what a timeline records. It keeps to the [same grammar](#what-a-selector-may-say), and a selector that names no element, or is not one, is refused in the words of the first two refusals above: never the whole page in its place, and never a recording of it.

Neither walk may hold part of a choice that [every read withholds](#views). Under a roving `tabindex` a list's one tab stop is its chosen option, so a tab order of one option has a stop in it only when that is the one, and a recording inside it sees focus arrive only then. Such a root is refused, in the same words whichever option is chosen:

```
rootSelector "#month-3" is part of a choice every read withholds: where the tab stop or the focus is would say what was chosen. Pass an element that holds the whole field, its popup included, or omit rootSelector for the whole page.
```

An element that holds the whole choice is a root like any other: the popup itself, also inside the combobox that names it, or where a field controls two lists, or a list takes in options from elsewhere with `aria-owns`, what is around all of them. A field that names a list, a grid or a menu is taken at its word. One with an active option (`aria-activedescendant`) that names none of those with items in it doesn't say which list is its own, so beside one a root holds every list, grid and menu on the page, or none. That holds for what a card's expiry month or year opens, and with [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) for every listbox.

A page can mount a popup, or link one to its field, once a recording runs. So the element a recording started on is asked about again after each [act tool](#act), before [`open_page`](#open-page) leaves the page, and when [`stop_timeline`](#stop-timeline) reads it, whatever its selector matches by then. The recorder asks the same in the page each time focus moves, wherever to, so a list that links itself while the page is on its way out is found too. After a navigation, or once the page has replaced that element, there is nothing more to ask: the lines kept came from before. One whose root came to hold part of such a choice meanwhile is dropped, and `stop_timeline` answers with a tool error in place of its lines:

```
The recording is dropped: while it ran, rootSelector "#month-3" came to hold part of a choice every read withholds, and where focus went would say what was chosen. Record an element that holds the whole field, its popup included, or omit rootSelector for the whole page.
```

## Leaving part of the page out

*`exclude` on [`audit_page`](#audit-page), [`inspect_page`](#inspect-page), every [view](#views), [`checkpoint_findings`](#checkpoint-findings), [`checkpoint_tree`](#checkpoint-tree) and the [act tools](#act).*

A page under development holds things that are not the page: a dev overlay, a chat widget, a staging banner. `exclude` is a list of CSS selectors, and the read is the page without what they match, or anything in it:

```json
{ "exclude": ["#dev-overlay", ".chat-widget"] }
```

```
Excluded: #dev-overlay (1 element)
Excluded: .chat-widget (0 elements)

h1 Orders
```

Each selector is `document.querySelectorAll`'s: **every match in the page's own document**, not inside an `<iframe>` or a shadow root. What a match holds goes with it, an `<iframe>`'s document and a shadow host's content included.

- **The result opens with what went.** One `Excluded:` line per selector, with how many elements it matched, after the [scope line](#reading-one-element) when there is one. A read asked to leave nothing out has no such line, and is byte for byte what it was before the parameter existed.
- **A selector that matches nothing is not an error.** It says `(0 elements)`, so a widget that was renamed shows up as a `0`.
- **The audit is still the page's.** Every check runs, the missing-`<h1>` and missing-`<main>` ones included, as if the element weren't there. That is the difference from a [`rootSelector`](#reading-one-element), which reads one element and can't speak for the page.
- **Names don't change.** A button named by `aria-labelledby` from an excluded element is still announced by that name, so it keeps it. So does a paragraph or a heading: exclude a `<span>` inside one and its text is still in the line that reads the whole.
- **[`get_tab_order`](#get-tab-order) numbers the stops that are left**, with no gaps. It refuses a selector that leaves out [part of a withheld choice](#reading-one-element), since which stop is left would say what was chosen; one that leaves out the whole popup is fine.
- **An open modal dialog still covers the page**, excluded or not: what is behind it stays out of the read, as it is for a screen reader.
- **The two combine.** With a `rootSelector`, the root is cut first and the matches inside it are left out. A root that is itself inside an excluded element is refused: `rootSelector "main" names an element inside what exclude leaves out.`
- **A checkpoint remembers its list.** [`diff_findings`](#diff-findings) and [`diff_tree`](#diff-tree) take no `exclude` of their own: each leaves out of the current page what its checkpoint left out, so what changed in the overlay is never in the diff. Their `Excluded:` lines count the larger of the two reads.
- **An act tool picks its target from what is left.** Give it the list your reads were given, and `role`, `name` and `nth` mean what they meant there: a button that shares its name with one in the overlay is not ambiguous. A target inside the excluded part is refused, and nothing is dispatched:

  ```
  The button named "Switch variant" is inside what exclude leaves out, so it can't be acted on. Drop the selector that holds it from exclude to act on it.
  ```

  Without `exclude`, an act tool looks at the whole page, whatever the last read left out. Its [timeline](#act) covers the whole page either way, as [`start_timeline`](#start-timeline) does, which takes no `exclude`.

An entry keeps to the [same grammar](#what-a-selector-may-say) as a `rootSelector`, for the same reason: a count answers a question too, and `input:checked (1 element)` would say what was chosen. One outside it, or one that is not CSS, is a tool error naming the selector:

```
exclude "input:checked" uses :checked. An exclude selector says what an element is and where it is, never what state it is in: …
exclude "a[" is not a valid CSS selector. Pass selectors document.querySelectorAll accepts, such as #dev-overlay or .ad, or omit exclude to leave nothing out.
```

This project's own panels, such as the [React panel](/packages/react) or a mounted inspector, are left out of every read without asking, and no line says so.

## Audit

The reason the server exists. Both tools report violations a screen reader would announce; [`inspect_page`](#inspect-page) adds the three views from the same extraction.

### `audit_page`

*Read-only · the whole page, or [one element](#reading-one-element) of it · the primary tool.*

Run the accessibility rules against the current page and return every violation — unlabeled interactive controls (and unnamed tree items, tooltips, meters and progress bars), form controls labeled only by title or aria-describedby, images missing alt text (not an icon inside a named button, tab or option, whose children are presentational), skipped/missing/duplicate heading levels, unlabeled dialogs, broken landmark structure, and controls that share an accessible name. Findings come back grouped and counted (so "17 unlabeled links" is one row, each with its CSS locator) plus a machine-readable JSON block.

Parameters:

- **`rules`** — array of `"no-unlabeled-interactive"` \| `"label-title-only"` \| `"image-alt"` \| `"heading-order"` \| `"dialog-labeled"` \| `"landmark-structure"` \| `"unique-interactive-names"` — optional — a subset of rules to run. Omit to run all.
- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to read instead of the whole page. Omit for the whole page; one that matches nothing, or is outside the [selector grammar](#what-a-selector-may-say), is refused.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. Omit to leave nothing out.

Audits **Chromium's own accessibility tree**, read over CDP, so it reaches structure no in-page walk can — most visibly a `<video controls>`'s user-agent-shadow media controls. Findings carry CSS locators, so that reach costs nothing in actionability. No single selector crosses an `<iframe>` or a shadow root, so a finding inside one starts with the `<iframe>`'s or the host's locator, then ` >>> ` (`#logo >>> a > img`), chained through each one on the way down. Chromium only.

While a modal dialog is open, Chromium leaves the rest of the page out of its tree, so the missing-`<h1>` and missing-`<main>` checks can't run. They are skipped, not reported as issues, and the result says so on one `Skipped:` line each, after the issues (or after `No accessibility issues found.`). Skips aren't counted in the `N issue(s)` header. When there are issues, the JSON block that follows them also carries the skips as `skipped`; a page with no issues prints no JSON block, as before, so the `Skipped:` lines are where to read them. A second `<h1>` or `<main>` and a skipped heading level are still reported. [`inspect_page`](#inspect-page) shows the same lines. [`diff_findings`](#diff-findings) and [`diff_checkpoints`](#diff-checkpoints) leave a skipped check's finding out of both sides, so a checkpoint saved with the dialog closed doesn't report `Missing <h1>` as fixed once it opens, and say so: `Not compared: Missing <h1> — the check was skipped on the current page (a modal dialog was open), so it reads as neither fixed nor new.`

```
No accessibility issues found.
Skipped: Not checked: Missing <h1> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.
Skipped: Not checked: Missing <main> — a modal dialog is open, so the rest of the page is out of the accessibility tree. Audit again with the dialog closed.
```

With a `rootSelector`, the same two checks are skipped for the other reason there is: the tree holds one element, and the page may have its `<h1>` and `<main>` outside it. A root that holds an `<h1>` or a `<main>` is checked as on the whole page.

```
Scoped to rootSelector "#promo": that element and what it holds, not the whole page.

No accessibility issues found.
Skipped: Not checked: Missing <h1> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.
Skipped: Not checked: Missing <main> — the tree was read from one element, not the whole page, so it can't say whether the page has one. Read the whole page to check.
```

An agent calls this to get the full defect list, or narrows it to the rules it cares about, to the region it is working on, or to the app without the tools mounted beside it:

```json
{ "rules": ["dialog-labeled", "no-unlabeled-interactive"] }
{ "rootSelector": "#checkout" }
{ "exclude": ["#dev-overlay"] }
```

### `inspect_page`

*Read-only · the whole page, or [one element](#reading-one-element) of it · prefer on dynamic pages.*

Return the audit findings **and** the semantic tree and heading outline — all derived from **one** read, so they are guaranteed to describe the same instant. The element focused at capture time is marked `[focused]`, so the agent can see, e.g., that opening a dialog moved focus into it. Prefer this over separate [`audit_page`](#audit-page) + `get_*` calls on moving pages (SPAs, pages with consent dialogs), where each separate call could catch a different state.

There is **no tab-order section**: the tree this reads carries none, and printing an empty block would read as *nothing on this page is focusable* — a very different claim from *not measured here*. Call [`get_tab_order`](#get-tab-order) for the keyboard sequence.

Parameters:

- **`rules`** — array of the rule ids above — optional — subset for the findings section. Omit to run all.
- **`includeGeneric`** — boolean — optional (default `false`) — include generic container nodes (`role=generic`) in the tree, among them a `<div>` of text, named from its own text.
- **`states`** — boolean — optional (default `true`) — print each node's `{…}` states block. Pass `false` for lines without blocks, byte for byte the text from before they existed, e.g. to compare with tree text captured then.
- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to read instead of the whole page. Omit for the whole page; one that matches nothing, or is outside the [selector grammar](#what-a-selector-may-say), is refused.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. Omit to leave nothing out.

An agent calls this for a consistent picture of the page, or of one region of it, in a single round-trip:

```json
{ "includeGeneric": false }
```

## Views

Token-efficient perception primitives — the individual slices of what a screen reader traverses. All are read-only. All read Chromium's own tree, whole or at [one element](#reading-one-element), except [`get_tab_order`](#get-tab-order). Each can [leave part of the page out](#leaving-part-of-the-page-out).

### `get_semantic_tree`

*Read-only · the whole page, or [one element](#reading-one-element) of it.*

Return the page's accessibility tree as a deterministic, indented role + accessible-name outline — what a screen reader would traverse — read from **Chromium's own accessibility tree** over CDP. The element focused at capture time is marked `[focused]`. Stable across runs and token-efficient.

This is the vocabulary the [act tools](#act) target in, so a node you aim at by role + name here is the same node they dispatch against.

A node's states, description and announced properties show in a `{…}` block after its name — `checkbox "Subscribe" {checked=false}`, `button "Menu" {expanded=false, haspopup=menu}` — so a checked and an unchecked box read differently. [What a line carries](/packages/testing/snapshots#what-a-line-carries) lists each key and when it shows.

A field shows what it holds, the way a screen reader announces it — a text field's text, a `<select>`'s chosen option, a slider's `aria-valuetext` (else its number), a rich-text editor's content:

```
textbox "Email" = "jane@example.com"
textbox "Password" = "[redacted]"
combobox "Country" = "France" {expanded=false, haspopup=menu}
```

A field whose markup marks it secret — `type="password"`, or an `autocomplete` of `current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month` or `cc-exp-year` — reads `[redacted]` when it holds anything: never its text, never its length. Nothing says which choice it holds either, inside the field or in its popup: a listbox, menu, grid, tree or dialog it controls (`aria-controls`), owns (`aria-owns`) or points `aria-activedescendant` into, or one a combobox around it holds. No item there shows `selected`, nor `checked` if it is an option, menu item or radio, nor `pressed` or `current`. In [`get_tab_order`](#get-tab-order), a stop that is one of those items (an option, a radio, a day in a date grid) keeps its role but reads `"[redacted]"` (`option "[redacted]"`, `button "[redacted]"`): under a roving `tabindex` the popup's one stop is its chosen item, so its name would say which it is. A name built around a withheld one (a button holding text labelled by the card field, an option holding a "chosen" mark) reads `[redacted]` too. [`inspect_page`](#inspect-page), [`list_elements`](#list-elements), [`get_tab_order`](#get-tab-order) and [`diff_tree`](#diff-tree) show values the same way; [findings checkpoints](#findings-checkpoints) leave them out unless asked.

A server started with [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) shows no value at all, and withholds what was typed into a rich-text editor (a `contenteditable` composer, a `designMode` document): the editor's structure is kept, a name computed from its text reads `[redacted]` and a paragraph inside it reads unnamed, while a name from the page's own markup (an `aria-label`, an image's `alt`) is kept. That holds for every tool built on this tree — `diff_tree`, `audit_page`, `inspect_page`, `list_elements`. [`get_tab_order`](#get-tab-order) is the in-page walk, not built on it, and the strict mode reaches it there: no stop shows a value, and a stop whose name would carry typed editor text reads `[redacted]`. A link typed into an editor is not a Tab stop, so it never appears in it; a `contenteditable="false"` island such as a mention chip is one, and keeps its name.

Parameters:

- **`includeGeneric`** — boolean — optional (default `false`) — include generic container nodes (`role=generic`), among them a `<div>` of text, named from its own text: `generic "A window splitter is a moveable separator."`.
- **`states`** — boolean — optional (default `true`) — print each node's `{…}` states block. Pass `false` for lines without blocks, byte for byte the text from before they existed, e.g. to compare with tree text captured then.
- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to read instead of the whole page. Omit for the whole page; one that matches nothing, or is outside the [selector grammar](#what-a-selector-may-say), is refused.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. Omit to leave nothing out.

An agent calls this to reason about page structure or diff it against another rendering.

### `get_heading_outline`

*Read-only · the whole page, or [one element](#reading-one-element) of it.*

Return the heading outline (`h1`–`h6` in document order) as an indented list — the structure a screen-reader user navigates by heading. Derived from Chromium's own accessibility tree.

Parameters:

- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to read instead of the whole page. Omit for the whole page; one that matches nothing, or is outside the [selector grammar](#what-a-selector-may-say), is refused. The outline is then the headings inside it.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. Omit to leave nothing out.
- **`session`** — string — optional (default `"default"`) — the [named session](#open-page) to read.

An agent calls this to flag skipped levels or a missing/duplicate `h1`.

### `get_tab_order`

*Read-only · the one in-page read.*

Return the focusable elements in the order a keyboard user reaches them with Tab — numbered, each with role + accessible name and its states and description in a `{…}` block (`checkbox "Subscribe" {checked=false}`). This is the in-page walk, so a few keys differ from [`get_semantic_tree`](#get-semantic-tree)'s: see [where the producers differ](/packages/testing/snapshots#what-a-line-carries). The stop focused at capture time is marked `[focused]`. Surfaces focus traps, illogical order, and unreachable controls.

The stops are the ones Chromium tabs to. A radio group is one stop, on its checked radio, else its first (`Tab` forward; `Shift+Tab` enters a group with nothing checked at its last radio, which the list does not model). A focusable control inside `aria-hidden="true"` is a stop too, as in Chromium: it is listed at its own place and marked `[aria-hidden]`, since keyboard focus lands there and a screen reader announces nothing. An `<a>` without an `href` is not one, not even with `role="button"`, which is the keyboard bug worth catching. Nor is a control disabled directly or by its `<fieldset>`, or an element whose `tabindex` is not an integer, such as `""`. An `aria-disabled` control is a stop, because `aria-disabled` announces a state and leaves focus alone.

So is the `<summary>` that toggles a `<details>`, such as an FAQ accordion's question, listed as `generic`, named by its text and carrying `{expanded}` or `{expanded=false}`. Only the first `<summary>` child of a `<details>` is a stop. A second one, or a summary anywhere else, is plain text to Chromium.

Nothing in the body of a closed `<details>` is a stop, not even a `<details>` nested in it. Chromium renders a closed disclosure as its summary alone, so Tab reaches the body only once it opens.

An image map's `<area href>` is a stop while the image using its map is rendered. It is listed at the area's own place in the document, which is where Chromium tabs to it, wherever the image sits. Hiding the image, or making it `inert`, takes its map's areas out. So does hiding the `<map>` or making it `inert`: Chromium still tabs to an area there, but leaves it out of its accessibility tree, and `get_tab_order` follows the tree.

Parameters:

- **`rootSelector`** — string — optional (default `"body"`) — CSS selector for the element the walk starts at, in the [selector grammar](#what-a-selector-may-say).
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. The stops that are left are numbered without gaps. Omit to leave nothing out.
- **`states`** — boolean — optional (default `true`) — print each stop's `{…}` states block. Pass `false` for stops without blocks.

**Built from the in-page DOM walk — the only source there is, not a fallback.** Chromium's accessibility tree knows whether a node is *focusable*, but not the *sequence*: `tabindex` never reaches a native node, and ordering by it is DOM/layout work the AX tree doesn't expose. Because this one runs in the page, its `rootSelector` is where that walk starts, with `body` as the default. The other reads' [`rootSelector`](#reading-one-element) cuts Chromium's tree at an element and has no default.

A rich-text editor counts the way Chromium counts it. Each `contenteditable` region is one stop, named by its label and never by what was typed into it. A link inside the editor is not a stop, because Chromium can't focus it, unless it sits in a `contenteditable="false"` island such as a mention chip.

An agent calls this to check keyboard operability of a form or menu.

### `list_elements`

*Read-only · the whole page, or [one element](#reading-one-element) of it.*

List every element of one category as role + accessible name + CSS locator — a focused view of one kind of element (e.g. `image` pairs with the `image-alt` rule, `form` with labeling). Listed from Chromium's own accessibility tree, so it agrees node for node with [`get_semantic_tree`](#get-semantic-tree) and [`audit_page`](#audit-page). No single selector crosses an `<iframe>` or a shadow root, so an element inside one is located from the frame's own `<iframe>` or the shadow root's host, then ` >>> `, then its path inside (`#checkout >>> body > form > button`, `#logo >>> a > img`). The prefixes chain through every frame and shadow root on the way down (`#frame >>> x-card >>> button`).

Parameters:

- **`filter`** — `"heading"` \| `"link"` \| `"button"` \| `"form"` \| `"landmark"` \| `"image"` — **required** — the category to list.
- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to read instead of the whole page. Omit for the whole page; one that matches nothing, or is outside the [selector grammar](#what-a-selector-may-say), is refused. The locators stay whole-page paths (`body > main > form > button`).
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. Omit to leave nothing out.

An empty category says why, because "none" otherwise answers three different questions the same way — the page has none of these, nothing was extracted, or the category doesn't cover the role you meant:

```
(none — filter "image" matched 0 of 412 nodes; it looks for role img)
(none — the tree is empty, so nothing could match filter "image"; the page may not have loaded, or extraction failed)
```

The role list matters more than it looks. `image` looks for exactly `img`, so a page whose graphics are `figure`s reports none — and `landmark` includes the `form` role while `form` does **not**, since that filter looks for the fields. Both read as a bug until the roles are visible.

An agent calls this to review one element type without pulling the whole tree:

```json
{ "filter": "image" }
```

## Findings checkpoints

Give the agent the CLI's snapshot + diff power mid-session: capture the page's findings under a name, change something (deploy, feature toggle, DOM edit), then ask what's **new / changed / fixed** — with the same `v1:` fingerprint identity the CI a11y-diff bot uses. Checkpoints are held in memory (LRU-capped at 20) and **survive navigation by design**, so you can checkpoint one deploy and diff another — and they survive the [idle timeout](#real-a11y-mcp-session-idle-timeout-ms) closing the browser, because that workflow routinely spans more than 15 minutes. `close_browser` clears the store.

These capture the accessibility _problems_. To capture the tree _structure_ and diff what an interaction changed, see [tree checkpoints](#tree-checkpoints) — which survive navigation as data, but report a replaced document rather than diffing across one.

### `checkpoint_findings`

_Snapshots the current page into the named store._

Snapshot the current page's accessibility findings and store them under `name`; re-saving a name overwrites it. Fingerprints go through the same `buildSnapshotPage` the CLI's `snapshot` command uses, so a checkpoint is directly comparable to a CI baseline.

Parameters:

- **`name`** — string — required — the checkpoint label (the store key).
- **`rules`** — array of the rule ids [`audit_page`](#audit-page) takes — optional — subset for the findings. Omit to run all.
- **`values`** — boolean — optional (default `false`) — capture each field's value in the checkpoint's tree view, as the live views show it (a sensitive field still `[redacted]`). Off by default because a checkpoint becomes an artifact that can be exported, committed and posted — the same opt-in as the CLI's `snapshot --values`. It covers each field's own value; a name Chromium builds from what a field or editor holds (a heading typed into an editor) stays, except for sensitive fields — [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) withholds those too. A checkpoint captured with values is exported only when [`export_checkpoint`](#export-checkpoint) is asked for them too. Ignored under [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input).
- **`states`** — boolean — optional (default `true`) — print each node's `{…}` states block in the checkpoint's tree view, as [`get_semantic_tree`](#get-semantic-tree) does. The checkpoint remembers which: [`diff_findings`](#diff-findings) re-reads the page the same way, and an export records it in `meta.states`, as the CLI's `snapshot` does (`--no-states` there).
- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to capture instead of the whole page. The checkpoint records it, as the CLI's `--root` does: it is the page's `root` in an export and part of the page's identity, so a checkpoint of one region and one of the whole page are two pages, and [`diff_findings`](#diff-findings) reads the page at the same root.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. The checkpoint records the list, as the CLI's snapshot does: it is the page's `exclude` in an export, and [`diff_findings`](#diff-findings) leaves the same out of the current page. Unlike the root it is no part of the page's identity.

Built from the same producer `real-a11y snapshot` uses — which is what lets a checkpoint captured here be diffed by the CLI, and vice versa. The exported artifact records which views it measured (`meta.views`) and omits the tabs view rather than storing an empty one.

The recorded URL is read **when the checkpoint is taken**, not when `open_page` ran — a [`click_element`](#click-element) can navigate, so those are not the same address. It is what the diff tools compare to decide whether two sides are the same page.

### `diff_findings`

_Read-only · re-snapshots the current page and diffs it against a stored checkpoint._

Re-snapshot the current page and diff it against checkpoint `name`: which findings are **NEW** (the only class that gates CI), **CHANGED**, or **FIXED**, plus an advisory structural summary. Use after a change, or after navigating to a different deploy of the same page.

Parameters:

- **`name`** — string — required — the checkpoint to diff against.

The re-snapshot carries the same rule subset the checkpoint was captured with, so rules the base never ran can't surface as spurious NEW — and captures field values only if the checkpoint did, so a filled field never reads as structural drift. Likewise `{…}` states blocks: an artifact captured before they existed (no `meta.states`), imported with [`import_checkpoint`](#import-checkpoint), is compared against a re-read without them, so its stateful lines don't all read as changed. No state is compared then, so a note above the header says so: a checkpoint captured with `states` on shows a flipped checkbox or a collapsed disclosure. A diff against a different page gets no structural summary, and so neither this note nor the field-values one.

The root is re-read the same way. A checkpoint captured with a `rootSelector`, or imported from an artifact the CLI captured at a `--root`, is compared with the **same element** of the current page, and the result opens with the [scope line](#reading-one-element). That is what makes the diff like for like: against the whole page, every finding outside the root would arrive as NEW. When no element matches the checkpoint's root on the current page there is nothing to compare, and the diff is refused rather than answered with `0 new`:

```
Checkpoint "checkout" is scoped to one element, and diff_findings reads the current page at the same root: rootSelector "#checkout" matched no element on the page. There is nothing on the current page to compare the checkpoint with: open the page that has that element, or save a new checkpoint.
```

What the checkpoint [left out](#leaving-part-of-the-page-out) is left out of the current page too, an imported artifact's list included, and the result opens with the `Excluded:` lines. An imported list is held to the [selector grammar](#what-a-selector-may-say) when the page is read: one outside it refuses the diff, rather than comparing against a page with more in it.

The header names the operation and the checkpoint it read, so an output can be traced back to its input when several are stored:

```
Live page vs. saved checkpoint "prod": 1 new, 0 fixed, 0 changed, 12 unchanged.
```

The headline cross-deploy workflow — diff prod against a preview in one session:

```json
// open_page("https://example.com")       → checkpoint_findings({ "name": "prod" })
// open_page("https://preview.example.com") → diff_findings({ "name": "prod" })
```

That works because only the **origin** differs. Checkpoints deliberately survive navigation, so it is just as easy to check one route and diff another by accident — and there the structural summary would report the whole page as rewritten. When the two sides are different pages, the diff says so and drops that section:

```
Live page vs. saved checkpoint "pricing": 3 new, 3 fixed, 0 changed, 0 unchanged.
NOTE: different page — the base was captured at `https://example.com/pricing`,
this side at `https://example.com/careers`. The structural summary is suppressed:
two different pages differ almost everywhere, so it would describe a rewrite, not
a regression. The findings are NOT compared either — these are two pages, so the
base's are reported fixed and this side's new.
```

"Different page" means the **path, query or fragment** differs. Host, port and scheme are ignored on purpose: that is exactly the prod-vs-preview diff above, and the structural summary is the whole point of it. An address that can't be parsed is never treated as a mismatch — silently dropping the section on a guess would be worse than printing a noisy one.

### `diff_checkpoints`

_Read-only · diffs two stored checkpoints._

Diff two already-stored checkpoints against each other (no re-snapshot): which findings are new / changed / fixed going from `base` to `head`.

Parameters:

- **`base`** — string — required.
- **`head`** — string — required.

Its header says no browser was read, so a stored-vs-stored comparison is never mistaken for a live one:

```
Saved checkpoints: "prod" → "preview" (no re-snapshot): 0 new, 2 fixed, 0 changed, 9 unchanged.
```

When only one of the two carries `{…}` states blocks (one captured with `states: false`, or imported from an artifact captured before they existed), a note above the header says so: every node with a state or description then reads as a changed tree line. Findings are unaffected. Two different pages get no structural summary, and so no note.

Two checkpoints that [left out](#leaving-part-of-the-page-out) the same things open with their `Excluded:` lines. When the lists differ, a note says so instead, since what only one side left out arrives as new or fixed:

```
NOTE: different content excluded on each side — the base excluded #dev-overlay, this side nothing. …
```

Same different-page rule as [`diff_findings`](#diff-findings) — two checkpoints of unrelated routes diff their findings and skip the structural summary.

### `list_checkpoints`

_Read-only._

List the stored checkpoint labels with their finding counts and approximate tree sizes. A checkpoint captured with field values says `(with field values)`, and one whose tree carries no `{…}` states blocks (captured with `states: false`, or imported from an artifact from before them) says `(no {…} states blocks)`, and one that [left something out](#leaving-part-of-the-page-out) says what, `(excludes #dev-overlay)`, so you can tell before [`diff_checkpoints`](#diff-checkpoints) whether two trees compare like for like.

Parameters:

- **`session`** — string — optional (default `"default"`) — whose checkpoint store to list.

Like the other checkpoint-only tools ([`diff_checkpoints`](#diff-checkpoints), [`export_checkpoint`](#export-checkpoint), [`import_checkpoint`](#import-checkpoint)), this never touches the page: naming a session that has no browser open reads that session's store without launching one or counting against [`REAL_A11Y_MCP_MAX_SESSIONS`](#real-a11y-mcp-max-sessions).

### `export_checkpoint`

_Read-only._

Return a stored checkpoint as a Real A11y snapshot artifact — the same `a11y-snapshot.json` the CLI writes (same `schemaVersion`, same fingerprints). Persist it to your own file to diff across sessions, or feed it to the CI a11y-diff.

The artifact has to come back as **one valid JSON string**, so it is never truncated — a checkpoint over the 40,000-character cap fails instead. A `rules` subset shrinks the findings, never the tree, and a `rootSelector` on [`checkpoint_findings`](#checkpoint-findings) captures one region instead of the page, which is a different page from the whole one; the error reports both sizes so you can tell which. To *compare* an oversized checkpoint, diff it in-session with [`diff_findings`](#diff-findings) / [`diff_checkpoints`](#diff-checkpoints), which need no export. To *keep* one, capture the page with the CLI instead — `real-a11y snapshot <url> --output a11y-snapshot.json` writes the identical artifact to a file, uncapped.

An artifact carries field values only when the checkpoint was captured with them **and** you ask here too: exporting a checkpoint that holds values without `values: true` is refused, so values captured for an in-session diff can't slip into a file on a default. The exported artifact records `meta.values: true`, and importing it back keeps that. A checkpoint whose tree carries `{…}` states blocks exports with `meta.states: true`; one captured with `states: false` exports without it.

A checkpoint captured while a modal dialog hid the page exports with the checks its audit skipped, as a `skipped` array on the page (each entry with its `reason`), and [`import_checkpoint`](#import-checkpoint) restores them. A diff of the imported checkpoint against the page with the dialog closed then still says `Not compared: Missing <h1> — …` rather than reporting it as new. A checkpoint captured with a `rootSelector`, like an artifact the CLI captured at a `--root`, carries its `root` and its own skips, with `reason: "scoped"`. A diff of two captures at the same root says nothing of those checks, since neither side could hold the finding; against a capture that did run them, the note reads `(the read was scoped to one element)`.

Parameters:

- **`name`** — string — required.
- **`values`** — boolean — optional (default `false`) — export a checkpoint that was captured with field values. A checkpoint captured without them exports the same either way.

### `import_checkpoint`

_Loads an external artifact into the store._

Load an externally-held Real A11y snapshot artifact (e.g. a CLI-generated baseline) into the store under `name`, so a live page can be diffed against it. Input is validated strictly; the artifact's first page is stored.

Parameters:

- **`name`** — string — required — the label to store it under, and **only** a label. The imported page keeps the identity it arrived with (derived from its URL), so a CLI-written artifact of `/pricing` diffs against a live page at `/pricing` whatever you call it here. Earlier releases rewrote the page under this label, which made an imported artifact join on the store name instead of the route — the reason the cross-tool diff didn't work before.
- **`artifact`** — string — required — a serialized Real A11y snapshot artifact (JSON).

## Tree checkpoints

Where the [findings checkpoints](#findings-checkpoints) answer _"what accessibility problems changed?"_, these answer _"what did that interaction change?"_ — the precise structural delta of a click, a keypress, or a dialog opening.

Both are pure data held outside the page, so neither dies with it. They differ in what a navigation costs them: a snapshot checkpoint **survives** one, while a tree checkpoint's node identities belong to the document it was captured from — Chromium reallocates every one of them when the document is replaced. So the checkpoint outlives the navigation, but the comparison does not, and [`diff_tree`](#diff-tree) reports **the document was replaced** rather than a diff claiming the whole page changed. Capture, interact, diff — then re-capture if you navigated.

Both tools read Chromium's own accessibility tree, the same producer the [act tools](#act) target, so an action and the diff describing it speak one vocabulary.

### `checkpoint_tree`

_Captures the current tree as a comparison point._

Capture the current accessibility tree as the baseline for an interaction diff. Then interact with the page and call [`diff_tree`](#diff-tree). Re-capturing re-baselines.

Parameters:

- **`rootSelector`** — string — optional — CSS selector for [one element](#reading-one-element) to capture instead of the whole page. [`diff_tree`](#diff-tree) then compares that same element.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out), each match with everything in it. [`diff_tree`](#diff-tree) then leaves out the same.

Scope it to the region a step should change, and the diff is that region's: a click that also moves focus or updates a counter elsewhere on the page adds nothing to it. A root that is hidden until the step shows it works too. The checkpoint is of an empty tree, and says so, and the diff is everything that appeared:

```json
// checkpoint_tree({ "rootSelector": "#toast" }) → click_element({ "role": "button", "name": "Save" }) → diff_tree()
```

```
Scoped to rootSelector "#toast": that element and what it holds, not the whole page.

+ status "Saved"
```

### `diff_tree`

_Read-only · diffs the live tree against the checkpoint._

Diff the current accessibility tree against the one captured by `checkpoint_tree`: which nodes were **added**, **removed**, or **changed**, plus a `focus:` line when focus moved. This is what makes an interaction's effect legible — e.g. that opening a dialog added a `dialog` node _and_ moved focus into it, or that a "Load more" button appended twelve links but left focus stranded.

Takes no parameters beyond `session`: it re-reads what the checkpoint read, the whole page or the element its `rootSelector` named, less what its `exclude` left out, and compares that against the captured tree.

A field's value is part of what changed for a screen reader, so after a [`type_text`](#type-text) the diff shows what the field now holds — and a sensitive field only that it holds something:

```
~ textbox "Email": a11y.value (unset) → "jane@example.com"
~ textbox "Password": a11y.value (unset) → "[redacted]"
```

Under [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) no value line appears.

If the page navigated or reloaded in between, this says so — naming where the page started and where it ended up — instead of emitting a diff in which every node was removed and every node added. Call `checkpoint_tree` again to start a new comparison.

A checkpoint scoped to an element the step removed from the page gets the same kind of answer, not an error: `The element the checkpoint is scoped to (rootSelector "#promo") is no longer on the page, so everything the checkpoint holds was removed`. So does one the step moved into what the checkpoint [leaves out](#leaving-part-of-the-page-out): `… is now inside what its exclude leaves out, so everything the checkpoint holds left the read`. The checkpoint is kept, so asking again answers the same. If the page navigated, the answer is the navigation one above, whether or not the new page has an element matching the selector.

A page that stays put is diffed, however much of it left the tree. Opening a modal `<dialog>` makes the rest of the page inert, so Chromium's tree holds only the dialog: the diff shows the dialog added and everything behind it removed, because that is what a screen reader can now reach. Closing it shows the reverse.

Errors if no checkpoint exists for the session yet.

## Act

The write side of the same tree every read tool uses: dispatch a real click, replace a text field's value, or move real keyboard focus — over CDP, against the node matched in **Chromium's own accessibility tree**. Chromium only.

Targeting is deliberately **role + accessible name**, never a CSS selector or a node id. The tools resolve the target against a fresh tree immediately before every dispatch — the same view [`get_semantic_tree`](#get-semantic-tree) prints — so a node you aim at by one name can't come back in a report under another, and if role and name can't reach a control, assistive technology can't reach it either. That is an accessibility finding rather than a targeting inconvenience.

All three tools share these parameters:

- **`role`** — string — required — ARIA role exactly as the tree prints it (`button`, `link`, `textbox`, `checkbox`, `menuitem`, …).
- **`name`** — string — optional — accessible name; case-insensitive, whitespace-normalized **exact** match against the tree [`get_semantic_tree`](#get-semantic-tree) returns. Pass `""` to target an unlabeled control; omit to match any name. A field's value is never its name, so target a field by its label, not what it holds. A node whose name was withheld reads `[redacted]` in the tree — inside a rich-text editor under [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input), or a cell named after a password field it contains — so it can't be told apart by its text; pick one with `nth`, or target the editor itself.
- **`nth`** — integer ≥ 1 — optional — 1-based pick among the role+name-filtered matches, in document order.
- **`exclude`** — string[] — optional — CSS selectors for what to [leave out](#leaving-part-of-the-page-out) when finding the target. Pass the list your reads were given, so all three above pick from the same tree; a target inside what it leaves out is refused. Omit to look at the whole page.

When several nodes match and no `nth` was given, the tool errors and **lists the candidates as `nth=1 · role "name"` lines** — the remedy is copy-paste. A **disabled** target is refused with the cause (the page would silently ignore the action, and the empty diff that followed would mislead). A match with no backing DOM element (a synthesized node such as the document root) is refused before any CDP traffic.

The payoff is the loop: [`checkpoint_tree`](#checkpoint-tree) first, act, then [`diff_tree`](#diff-tree) — the diff is the answer to _"what did that action change for a screen reader?"_.

Each tool's result also carries the **timeline its action caused**: the click, key or typing the page received from it, then every focus move and live-region announcement, in the order the page met them, from just before the dispatch to when the action returned. The first line is the one the tool has always returned; the timeline follows after a blank line, under a `Timeline —` heading, one line per event in the [timeline format](#timeline):

```text
Clicked button "Delete draft". Call diff_tree to see what this changed.

Timeline — what a keyboard and screen-reader user met during this click, in order (up to when it returned):
click     button "Delete draft"
focus     (none)
announce  status "Deleting…"
```

The `click` line names what the page received the click on, which is how you'd see a click land on something other than the target. `type_text` prints a `type` line naming the field, never the text; `focus_element` sends no click, key or typing itself, so one in its timeline is the page's own, from a handler that ran when focus moved. Where focus was before the action isn't printed: it isn't something the action did. With nothing at all, the section says `Timeline: nothing recorded` instead. The timeline ends when the action returns, so what a timer or a fetch does afterwards isn't in it — record across calls with [`start_timeline`](#start-timeline) for that. While a `start_timeline` recording is running on the session, an act tool records nothing of its own and says its lines come with [`stop_timeline`](#stop-timeline). Once the page has ended that recording (a navigation), it hears nothing more, so the act tool records its own again and says the agent's recording ended.

### `click_element`

_Acts on the page · targets by role + accessible name · Chromium only._

Dispatch a **real** click against the matched element. It can submit forms, toggle state, and **navigate** — if it does, [`diff_tree`](#diff-tree) reports that the document was replaced instead of a diff, and you re-checkpoint.

The click is a synthesized pointer sequence dispatched on the element, and it **moves focus as a mouse click does**: at the press, before the click event, to the element or its nearest focusable ancestor, and off whatever had focus when there is none. So its [timeline](#act) starts with that focus line, and `diff_tree`'s `focus:` line says where focus landed. A page that cancels `mousedown` (a custom select keeping focus on its trigger) keeps focus where it was, as it does for a real click.

An agent calls this to open the dialog it is about to audit, expand a disclosure, or demonstrate that an unlabeled-but-reachable button actually does something:

```json
{ "role": "button", "name": "Save", "nth": 2 }
```

### `type_text`

_Acts on the page · replaces the field's value · the result never echoes the text._

Set the value of the matched text field (role is usually `textbox`, `searchbox`, or `combobox`). The value is applied through the prototype value setter with `input`/`change` events, so framework-controlled inputs (React et al.) register it. As a browser's own, `input` is composed and `change` is not, so the page's listeners on the document hear typing into a field inside a shadow root. It **replaces** the field's current value rather than appending.

Additional parameter:

- **`text`** — string — required — the text to enter. **Never echoed back in the result.** The field's value is page content, though: [`diff_tree`](#diff-tree) afterwards shows what the field holds — `a11y.value (unset) → "…"`, a password or payment field as `[redacted]` — so an agent can confirm the text landed. [`REAL_A11Y_REDACT_INPUT=1`](#real-a11y-redact-input) keeps every value out of every result. If the page reads the text back in a live region (`Checking jane@example.com…`), the [timeline](#act) prints it as `[REDACTED]`, in any case and with any whitespace between its words, since the page may collapse a newline or change the case. Only text of three characters or more is masked: anything shorter occurs in nearly every line.

There is deliberately **no credential parameter**, and this tool must not be used to log in — a password typed here would enter the agent's context. For pages behind auth, start the server with [`REAL_A11Y_MCP_STORAGE_STATE`](#real-a11y-mcp-storage-state) or [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp) instead.

```json
{ "role": "textbox", "name": "Search", "text": "keyboard traps" }
```

### `focus_element`

_Acts on the page · moves real keyboard focus._

Move keyboard focus to the matched element — what a keyboard user's <kbd>Tab</kbd> journey would land on, teleported. The result says whether the target is a text field (and its input type), so the agent knows a [`type_text`](#type-text) should follow. Pairs with [`get_tab_order`](#get-tab-order) for focus-order work.

```json
{ "role": "searchbox", "name": "Search docs" }
```

## Timeline

A [tree diff](#diff-tree) compares two moments, so it can't see what happened between them: focus dropping to the page and coming back, a status shown and replaced on the way. The timeline lists exactly that — every **focus move** and **live-region announcement**, beside the **click**, **key** or **typing** that caused it, in the order the page met them:

```text
focus     button "Delete draft"
click     button "Delete draft"
focus     (none)
announce  status "Deleting…"
focus     button "New draft"
announce  status "Draft deleted."
```

`focus     (none)` is focus dropping to the page. `click` names what the page received a click on, `press` a key that types no text (`press     Escape`), and `type` the field typing went into (`type      textbox "Search"`), never the characters. A `Space` or `Enter` typed into a field the recorder can't see prints nothing, except inside the closed shadow root of a custom element that takes focus and has a widget role (a `treeitem` hosting a rename field), where it prints: that shows where words and lines broke, never a word. [Lines for what the user did](/packages/testing/flow#lines-for-what-the-user-did) has the rules. A focused node assistive tech can't reach ends in `[hidden]`, an announcement whose `aria-live` sets a politeness its role doesn't imply ends in `{live=assertive}`, and one from a region put on the page already holding its message ends in `{inserted}` (`{live=polite, inserted}` with both), and one from a region shown from hidden already holding it in `{revealed}`, since most screen readers announce such a region in neither case; an `alert`, announced on arrival, prints no flag. With `events: true` a flagged announce event carries `inserted: true` or `revealed: true`. The lines are the CLI's [`timeline stop`](/packages/cli/commands#timeline-subcommand), byte for byte.

The [act tools](#act) each return the timeline of their own action. These two record across calls: for a flow of several steps, or an effect that comes after the action returns.

The order exists only in the page — Chromium's accessibility tree has no announcement event — so the recorder runs there, injected only while a timeline records, never into every audited page. That makes it the second view built from the in-page walk, after [`get_tab_order`](#get-tab-order), and its names come from this project's accessible-name computation rather than Chromium's. It prints no producer header.

What a recording doesn't cover:

- **A navigation ends it.** The lines from before it are kept, and a last line says where the page went: its URL redacted, and what `type_text` typed masked there too, as typed or percent-encoded. Record again on the new page.
- **The main frame only.** Focus moves and announcements inside an `<iframe>` aren't recorded.
- **At most 10,000 events.** A busy `log` region can announce without end; past the cap a last line says events were dropped. The result is also held to the 40,000-character tool output cap.
- **Closed shadow roots and UA-internal nodes** stay invisible, as they are to every in-page walk.

Field values follow [`REAL_A11Y_REDACT_INPUT`](#real-a11y-redact-input): a focus line never carries a field's value, and under strict mode a focused name or an announcement built from what was typed into a rich-text editor reads `[redacted]`. What [`type_text`](#type-text) typed reads `[REDACTED]` wherever the page reads it back.

### `start_timeline`

_Starts a recording on its session's page · injects the recorder · Chromium only._

Start recording the session's page until [`stop_timeline`](#stop-timeline). One recording per session: a second `start_timeline` is refused until the first is read, even when the page already ended it.

Parameters:

- **`rootSelector`** — string — optional (default `"body"`) — CSS selector for what to record: only what happens inside it, in the [selector grammar](#what-a-selector-may-say). One that matches nothing is refused with the selector named.

```json
{ "rootSelector": "main" }
```

### `stop_timeline`

_Stops the recording and returns it._

Return the recording's lines, one per event, followed by a note when the page ended it first: a navigation, the page closing, or the page replacing the recorded root without a navigation (Turbo swapping `<body>`, a route remounting `<main>`). The lines from before that are kept. With nothing recorded it returns `(nothing recorded)`; with no recording running, an error naming `start_timeline`. A recording whose root [came to hold part of a withheld choice](#what-a-selector-may-say) while it ran is dropped, and the answer is an error that says so.

Parameters:

- **`events`** — boolean — optional (default `false`) — also return the events as a fenced JSON block, `{ "end": "stopped" | "navigated" | "closed" | "detached", "truncated"?: true, "events": […] }`, for an agent that parses. The events are the core recorder's, cleaned and masked as the lines are. A JSON block that would pass the 40,000-character output cap is left out whole, with a line saying so, rather than cut into JSON that won't parse: a recording is read once.

```json
{ "events": true }
```

## Environment

Set these on the server process — most clients accept an `"env"` object alongside `command` / `args`. All are read by the stdio entry point at startup; the storage-state and origin values are **validated before the server accepts any tool call**.

### `REAL_A11Y_MCP_CDP`

*string (URL) · optional.*

Attach to an already-running Chrome over the DevTools protocol (e.g. `http://localhost:9222`, or a `ws://` / `wss://` browser endpoint, which can be on another machine) instead of launching a fresh browser — the interactive way to audit a login. A remote endpoint is a credential: keep it out of a committed client config — see [A browser on another machine](/guide/authenticated-pages#a-browser-on-another-machine). Device/viewport, locale and time zone emulation are **not** available over CDP (it reuses the running browser's own context). Use a throwaway profile, not your everyday Chrome:

```sh
chrome --remote-debugging-port=9222 --user-data-dir=/tmp/a11y-cdp
```

### `REAL_A11Y_MCP_HEADFUL`

*`"1"` · optional.*

Set to `1` to launch a visible browser instead of headless. Ignored when [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp) is set — a CDP attach reuses the running browser, window state and all.

[`open_page`](#open-page)'s reply names the mode it's actually in, so a human watching for a window knows whether to expect one. Over CDP it reports the attach rather than a launch mode, and doesn't offer this variable as a fix — it has no say there.

### `REAL_A11Y_MCP_ALLOW_FILE`

*`"1"` · optional.*

Set to `1` to permit auditing `file://` URLs. Off by default — an agent that can open `file:///…/.env` and read the DOM back is a local-file exfiltration risk. `data:` URLs are always allowed (caller-supplied inline content, not a filesystem read).

### `REAL_A11Y_MCP_STORAGE_STATE`

*string (path) · optional.*

Path to a saved login session — a Playwright storage-state JSON (cookies + origin storage) — loaded into every launched context so pages open already authenticated. Create it out-of-band (e.g. the CLI's `login` helper); it is **never** a tool parameter, so session tokens stay out of the agent's context. When set, [`open_page`](#open-page) tells the agent the session is active so it won't try to log in. At startup the server verifies the path is a readable file containing a valid storage-state shape (`"cookies"` / `"origins"`) and refuses to start otherwise; errors quote the path only, never its contents. Cannot be combined with [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp) (a CDP connection carries its own session).

### `REAL_A11Y_MCP_INIT_SCRIPT`

*string (path) · optional.*

Path to a JavaScript file run in every page the server opens, before the page's own scripts, on each load — including a page an action navigates to. Use it for state your tests set up before they navigate and a saved session can't carry, such as the `sessionStorage` a dev-only mock layer reads. Like [`REAL_A11Y_MCP_STORAGE_STATE`](#real-a11y-mcp-storage-state), it is operator configuration and **never** a tool parameter: an agent that could pass a script could run any code in the pages it audits, signed-in ones included. The server reads it at startup and refuses to start if the file is missing or doesn't parse. If it throws in a page's top frame, [`open_page`](#open-page) fails with an error naming it and what it threw, rather than leave the agent a page in its default state. Each script runs in its own function scope, so leave anything for the page on `window` or in storage. Under [`REAL_A11Y_MCP_CDP`](#real-a11y-mcp-cdp) it runs in the tabs the server opens, never in the attached browser's other tabs.

### `REAL_A11Y_MCP_ALLOWED_ORIGINS`

*comma-separated origins · optional.*

Origins that auditing is pinned to — enforced on the **final** URL after redirects, so a redirect can't route to an unintended site. The pin covers the page's `<iframe>`s too: a frame whose document comes from another origin isn't read or acted in, and its row stays empty (a `srcdoc`, `about:blank` or `data:` frame holds the page's own markup and is read). The pin applies **whenever this variable is set**, with or without a loaded session. It's strongly recommended alongside [`REAL_A11Y_MCP_STORAGE_STATE`](#real-a11y-mcp-storage-state) — and the server prints a startup warning if a session is loaded _without_ it — but the pin itself doesn't depend on a session. Each entry is normalized to its origin at startup, and an invalid value refuses to start.

```json
{
  "env": {
    "REAL_A11Y_MCP_STORAGE_STATE": "/absolute/path/to/auth.json",
    "REAL_A11Y_MCP_ALLOWED_ORIGINS": "https://app.example.com,https://admin.example.com"
  }
}
```

### `REAL_A11Y_MCP_MAX_SESSIONS`

*integer · optional (default `4`).*

Cap on concurrently live [named sessions](#session). Each session is its own browser, so the cap is what keeps an agent typo in `session` from accumulating Chromiums; a call naming a new session beyond it fails with an error pointing at [`list_sessions`](#list-sessions) and [`close_browser`](#close-browser). Calls to already-live sessions are unaffected.

### `REAL_A11Y_MCP_SESSION_IDLE_TIMEOUT_MS`

*integer (ms) · optional (default `900000` = 15 minutes).*

How long the server keeps sessions alive with no tool call before closing them all — the same idle discipline as the CLI daemon's `--session-idle-timeout`. `0` disables the timer; values are capped at one hour. Only the browsers close: the server process stays up, and the next tool call relaunches its session from scratch. **Saved findings checkpoints survive the timeout** — the cross-deploy workflow (checkpoint prod, review, diff a preview later) routinely spans more than 15 minutes, and silently dropping the baseline would re-baseline against the new page and report zero regressions. Only [`close_browser`](#close-browser) discards them. (A tree checkpoint is bound to the live page and does not survive.)

Both variables must be non-negative integers; anything else — hex, a fraction, a stray character — refuses to start rather than run a limit nobody chose. Unset, empty, or whitespace-only means the default (never `0`, which would disable the timer).

### `REAL_A11Y_REDACT_INPUT`

Set to `1` for the strict mode: **no field value and no rich-text editor content** in any tool result. By default the live reads show what each field holds, the way a screen reader announces it, and withhold only fields whose markup marks them secret (`type="password"`, a credential or payment `autocomplete`) as `[redacted]` — so what users entered in ordinary fields, and drafts in a composer, reach the agent's context and the model provider behind it. Turn this on when that is not acceptable: a page whose plain text fields hold secrets the markup doesn't mark, or a deployment where field contents must never leave the machine. Under it, `diff_tree` reports no value changes, `checkpoint_findings` ignores `values`, and inside an editor a name computed from the typed text reads `[redacted]` — in the [timeline](#timeline) too, where an announcement of an editor's text reads `[redacted]` as well. `1` / `true` turn it on; unset, `0` or `false` leave it off; any other value refuses to start rather than guess.

```json
"env": { "REAL_A11Y_REDACT_INPUT": "1" }
```

::: tip Proxy
There is no `REAL_A11Y_MCP_PROXY` variable — Chromium doesn't honor `HTTP_PROXY`/`HTTPS_PROXY` on its own, and a proxy is a **programmatic** `BrowserSession` constructor option, not read from the environment by the stdio server. Configure it only if you embed `BrowserSession` directly. There, a `bypass` that names a loopback host (`localhost`, `127.0.0.1`, …) keeps every loopback host off the proxy, whichever Playwright you run.
:::
