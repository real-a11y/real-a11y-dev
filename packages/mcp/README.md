# @real-a11y-dev/mcp

> A Model Context Protocol (MCP) server that exposes the Real A11y semantic
> accessibility tree — and its audits — to AI agents.

Unlike a general browser-automation MCP (which hands an agent the browser's raw
accessibility snapshot and a selector engine), this server is **audit-first,
act-capable**: its flagship tool tells an agent what a real screen reader would
announce as _broken_, and its action tools drive the page **through that same
tree** — click, type, and focus target role + accessible name, so anything the
agent can operate is something assistive tech can reach, and `diff_tree`
reports what each action changed. The tree-inspection tools are perception
primitives layered underneath.

## Tools

Twenty-two tools, grouped. Every page tool takes an optional `session` — a name
selecting an independent live page with its own checkpoints; calls within one
session are serialized automatically, and different sessions run in parallel.
Omit it everywhere for the single default page. Every tool reads **Chromium's
own accessibility tree**
over CDP — the whole page, or one element of it with `rootSelector`, less what
`exclude` names, and reaching structure no in-page walk can — except
`get_tab_order`, which is the one view that tree cannot produce (see
[below](#one-producer-per-surface)). Full parameter reference:
**[real-a11y.dev/packages/mcp/tools](https://real-a11y.dev/packages/mcp/tools)**.

**Session**

| Tool | Purpose |
| --- | --- |
| `open_page` | Navigate to a URL and ready it for queries (call first). `waitUntil` / `settleMs` settle dynamic pages; `device` audits the **mobile/tablet** layout. |
| `close_browser` | Close one named session (or `all: true` for every one — not both). Discards that session's findings checkpoints — `export_checkpoint` first if one needs to outlive it. |
| `list_sessions` | List the live named sessions — URL (redacted), busy state, timestamps. |

**Audit**

| Tool | Purpose |
| --- | --- |
| `audit_page` | **Flagship.** Findings — empty-name controls, `label-title-only` (form `title`/`aria-describedby` only), missing alt, heading gaps, unlabeled dialogs, broken landmarks — grouped, each with a CSS locator + severity (inside an `<iframe>` or a shadow root, the `<iframe>`'s or host's locator, then ` >>> `). While a modal dialog is open, or when the read is one element (`rootSelector`), the missing-`<h1>`/`<main>` checks are skipped and listed on `Skipped:` lines. |
| `inspect_page` | Findings **plus** semantic tree and heading outline — all from **one** read, so they can't disagree. Prefer on dynamic pages. |

**Views**

| Tool | Purpose |
| --- | --- |
| `get_semantic_tree` | Deterministic role + accessible-name outline of the page, each node's states in a `{…}` block (`checkbox "Subscribe" {checked=false}`). |
| `get_heading_outline` | Heading structure (h1..h6) in document order. |
| `get_tab_order` | Focusable elements in keyboard Tab order. The one in-page read: its `rootSelector` is where the walk starts. |
| `list_elements` | Every element of one category (`link`/`button`/`form`/`landmark`/`image`/`heading`) as role + name + locator. |

**Findings checkpoints** — capture the page's findings under a name, then diff what's **new / changed / fixed** with the same `v1:` fingerprints the CI a11y-diff uses. Survive navigation, so you can checkpoint one deploy and diff another.

| Tool | Purpose |
| --- | --- |
| `checkpoint_findings` | Snapshot the current page's findings under a name: the whole page, or one element with `rootSelector`, less what `exclude` names. |
| `diff_findings` | Re-snapshot the page as the checkpoint read it, at its root and without what it left out, and diff against it. |
| `diff_checkpoints` | Diff two already-stored checkpoints (no re-snapshot). |
| `list_checkpoints` | List stored checkpoint labels with finding counts. |
| `export_checkpoint` | Export a checkpoint as a snapshot JSON artifact (CLI-compatible). |
| `import_checkpoint` | Load an external snapshot artifact as a checkpoint. |

Diffing prod against a preview is the headline workflow, so only the **origin** is
allowed to differ. When the two sides are different pages — a different path,
query or fragment — the diff tools say so and drop the advisory structural
summary, which across unrelated routes describes a rewrite rather than a
regression. The findings are not compared either: on two different pages the
base's are reported fixed and this side's new.

**Tree checkpoints** — capture the tree, interact, then see exactly what an interaction changed for a screen reader. Held outside the page, so a navigation is reported as a replaced document rather than silently losing the baseline.

| Tool | Purpose |
| --- | --- |
| `checkpoint_tree` | Capture the current tree as an interaction-diff baseline: the whole page, or one element with `rootSelector`, less what `exclude` names. |
| `diff_tree` | Diff the tree since `checkpoint_tree`, at the same root and without what it left out — nodes added / removed / changed, plus focus move. |

**Act** — the write side of that same tree. Targets are described the way
the tree prints them — **role + accessible name** (plus a 1-based `nth` when
several match), never a CSS selector or node id. If role and name can't reach a
control, assistive technology can't reach it either — that's a finding, not a
targeting gap. The loop: `checkpoint_tree` → act → `diff_tree`. Chromium only.

| Tool | Purpose |
| --- | --- |
| `click_element` | Dispatch a real click at the matched node. Can submit and navigate — if it navigates, `diff_tree` says so instead of diffing. |
| `type_text` | Replace a text field's value (input/change events fire, so framework-controlled inputs register it). The result never echoes the typed text; `diff_tree` shows what the field then holds. |
| `focus_element` | Move real keyboard focus; reports whether the target is a text field so a `type_text` can follow. |

Each act tool's result also lists the **timeline** its action caused, after the
line it has always returned and a blank line, under a `Timeline —` heading: the
click, key or typing the page received (`click     button "Delete draft"`;
`focus_element` sends none itself, so one there is the page's own), then each
focus move and live-region announcement, in order, up to when the action
returned. `focus     (none)` is focus dropping to the page — the bug a
before/after `diff_tree` can't see. What `type_text` typed (3 characters or more)
reads `[REDACTED]` wherever the page reads it back. `click_element` dispatches a synthesized
pointer sequence that moves focus as a mouse click does, to what it clicks (or
its nearest focusable ancestor) before the click event, so its first focus line
is the click's own and any after it are the page's.

**Timeline** — record across calls, for a flow of several steps or an effect that
comes after an action returns (a timer, a fetch).

| Tool | Purpose |
| --- | --- |
| `start_timeline` | Start recording focus moves, live-region announcements and the clicks, keys and typing that caused them, in order. `rootSelector` is the element it records inside. |
| `stop_timeline` | Stop and return the lines (`focus     button "New draft"`, `announce  status "Draft deleted."`); `events: true` adds them as JSON. |

```text
focus     button "Delete draft"
click     button "Delete draft"
focus     (none)
announce  status "Deleting…"
focus     button "New draft"
announce  status "Draft deleted."
```

The order exists only in the page, so the recorder runs there, injected only
while a timeline records — the second in-page view after `get_tab_order`, with
no producer header. A navigation ends a recording and keeps the lines before it;
it records the main frame only, keeps at most 10,000 events, and follows
`REAL_A11Y_REDACT_INPUT=1` like every other read.

### One producer per surface

Every read above is built from **Chromium's own accessibility tree**, read over
CDP. It reaches structure no in-page walk can — most visibly a
`<video controls>`'s play/scrubber/mute controls, which live in a closed
user-agent shadow root — and it is the same tree the act tools target, so a node
you click by name can't come back in a report under another one.

A field shows what it holds, the way a screen reader announces it —
`textbox "Email" = "jane@example.com"` — in `get_semantic_tree`,
`inspect_page`, `list_elements`, `get_tab_order` and `diff_tree`, so an agent
can confirm what `type_text` landed. A field whose markup marks it secret
(`type="password"`, a credential or payment `autocomplete`) reads `[redacted]`:
never its text, never its length, and nothing in it or in its popup (a listbox,
menu, grid, tree or dialog it controls, owns or points `aria-activedescendant`
into, or one a combobox around it holds) says which choice is made: no
`selected`, no `checked` on an option, menu item or radio, no `pressed`, no
`current`. In `get_tab_order`, a stop that is one of those items reads
`"[redacted]"` (`option "[redacted]"`): under a roving `tabindex` the popup's one stop is its
chosen item. A name built around a withheld one (a button holding text labelled by the card field, an option holding a "chosen" mark) reads `[redacted]` too. Findings checkpoints leave values out unless
`checkpoint_findings` and `export_checkpoint` are both passed `values: true`.
Start the server with `REAL_A11Y_REDACT_INPUT=1` to keep every field value and
all rich-text editor content out of every read built on this tree — inside a
`contenteditable` composer the structure is kept, but a name computed from the
typed text reads `[redacted]`, as does a name taken from a field or an editor
by `aria-labelledby` or a `<label>`. (`get_tab_order`, the in-page walk below,
withholds the same way: no values, and a name that would carry typed editor
text reads `[redacted]`.)

Each node's states, description and announced properties follow its name in a
`{…}` block (`checkbox "Subscribe" {checked=false}`) in `get_semantic_tree`,
`inspect_page`, `get_tab_order` and a findings checkpoint's tree. Each of those
tools takes `states: false` for lines without blocks; a checkpoint remembers
which, `diff_findings` re-reads the page the same way (and notes when that
means no state is compared), and an exported artifact records it in
`meta.states`. `diff_checkpoints` notes a pair where only one side carries
blocks.

There is no `producer` parameter: each surface has exactly one correct
producer, so there was nothing left to choose.

**`rootSelector` reads one element instead of the page.** `audit_page`,
`inspect_page`, `get_semantic_tree`, `get_heading_outline`, `list_elements`,
`checkpoint_findings` and `checkpoint_tree` take a CSS selector: the first match
in the page's own document, never inside an `<iframe>` or a shadow root. The
page is still read whole and then cut at the element, so every line is the line
the whole tree has, and a value the whole tree withholds stays withheld. The
result opens with `Scoped to rootSelector "main": that element and what it
holds, not the whole page.`, so one region's findings never read as the page's.

- Leave it out for the whole page; there is no default. `body` or `html` is the
  whole page too.
- A selector that matches nothing, or is not valid CSS, is a tool error naming
  it. It is never read as the whole page.
- A selector says what an element is and where it is, never what state it is
  in. Every read withholds what a user typed or chose, and a selector that
  matched on it would answer by matching, so a `rootSelector` on any tool
  (`get_tab_order` and `start_timeline` too) is refused, before anything
  reaches the page, when it uses a pseudo-class other than `:is()`,
  `:where()`, `:not()`, `:has()`, `:lang()`, `:root`, `:scope` and the
  structural ones (`:nth-child()`, `:first-of-type`, …), a pseudo-element,
  or an attribute selector on `value`, `checked`, `selected`, `aria-checked`,
  `aria-selected`, `aria-pressed`, `aria-current`, `aria-valuenow`,
  `aria-valuetext` or `aria-invalid`, or on one that can point at the chosen
  item: `tabindex`, `autofocus` and the ARIA attributes that name another
  element by id (`aria-activedescendant`, `aria-labelledby`, `aria-controls`,
  …), or on `aria-description`. With `REAL_A11Y_REDACT_INPUT=1` also one on
  `href`, `src`, `poster` or `id` (`#checkout` is taken), which strict mode
  withholds inside a rich-text editor. Escapes and comments don't get past it.
- A root with nothing in the tree (hidden, inert, behind an open modal dialog, or
  empty) reads empty, and the result says so.
- The scope never widens: a toast or a dialog portaled outside the root is not
  in a scoped read.
- An audit of one element skips the missing-`<h1>` and missing-`<main>` checks
  (`Skipped: Not checked: …`): the page may have both outside it.
- A checkpoint remembers its root. `diff_findings` and `diff_tree` take no
  selector of their own and read the page again at the checkpoint's.
- The act tools still find their target on the whole page.

**`exclude` reads the page without part of it**: a dev overlay, a chat widget, a
staging banner. `audit_page`, `inspect_page`, the four views,
`checkpoint_findings`, `checkpoint_tree` and the act tools take a list of CSS
selectors (`{ "exclude": ["#dev-overlay"] }`). Every match in the page's own
document goes, with everything in it, and the result opens with one line per
selector: `Excluded: #dev-overlay (1 element)`.

- A selector that matches nothing is not an error. It says `(0 elements)`.
- The audit is still the page's: every check runs on what is left, so a page
  whose only `<h1>` was left out is reported as missing one. That is the
  difference from `rootSelector`.
- A name computed from excluded content is kept, as a screen reader still reads
  it. `get_tab_order` numbers the stops that are left without gaps.
- A selector is held to the same grammar as a `rootSelector`: the count would
  answer by matching too.
- A checkpoint remembers its list, through an export and an import.
  `diff_findings` and `diff_tree` take no `exclude` and leave out what the
  checkpoint did; `diff_checkpoints` notes a pair that left out different things.
- An act tool given `exclude` picks its target from what is left, and refuses one
  inside what it leaves out. Without it, it looks at the whole page. Timelines
  always cover the whole page.

A read includes the page's `<iframe>`s: each frame's document sits under its
`html-iframe` row, the audit checks the controls inside it, and a finding there is
located from the frame's own `<iframe>`, then ` >>> `, then its path inside the
frame. `heading-order` and `landmark-structure` judge the page's own document
only, and `unique-interactive-names` compares each frame's controls on their
own. That holds for a frame Chromium runs in a process of its own (under site
isolation, a cross-site or `sandbox`ed `<iframe>`) too, and the action tools act
inside one the same way.

**`get_tab_order` is the exception, and not a fallback.** Chromium's tree knows
whether a node is *focusable*, but not the *sequence*: `tabindex` never reaches a
native node, and ordering by it is DOM/layout work the AX tree doesn't expose.
So tab order is built from the in-page walk — the only source there is — and
its `rootSelector` (default `body`) is where that walk starts: the same name as
the native reads' parameter, a different mechanism. A walk that holds part of
what a withheld choice is made in, one option of a card's expiry month say, or
leaves part of it out with `exclude`, is refused, whichever option is chosen:
the list's one tab stop is its chosen item, so whether the walk has a stop would
say which that is. `start_timeline` refuses such a root too, and
`stop_timeline` drops a recording whose root came to hold one while it ran.
Name the whole popup, or something around it.

Because a native tree carries no tab order, `inspect_page` has no tab-order
section at all. It doesn't print an empty one: an empty block reads as *nothing
on this page is focusable*, which is a very different claim from *not measured
here*. Call `get_tab_order` for the sequence.

Chromium only.

### Consistency & determinism

- **`inspect_page`** derives its findings, tree, and outline from a single
  extraction, so a report can't be internally inconsistent (e.g. an audit finding
  referencing a node the tree doesn't show) on a page that changes between
  separate calls. This is also why it carries no tab order: a second,
  DOM-derived read would describe a different instant.
- **`open_page`'s `waitUntil` / `settleMs`** let dynamic pages (SPAs, consent
  dialogs) reach a stable state before extraction, so results don't vary run to
  run. Use `waitUntil: "networkidle"` and/or a `settleMs` buffer for heavy SPAs.
- **`open_page`'s `device` / `viewport`** emulate a phone or tablet, so you audit
  the tree users on that device actually get — a responsive site can differ
  substantially from desktop (hamburger nav, hidden content, touch-only
  controls). Open the same URL at desktop and `device: "iPhone 13"` to diff them.

## How it works

It reuses the exact pieces the testing package already ships:

1. Playwright drives a real browser (a real browser is required — the engine
   depends on layout/`getComputedStyle` to decide AT exposure).
2. The pre-built IIFE page-bundle from `@real-a11y-dev/testing` is evaluated in
   the page via `page.evaluate()`, setting `globalThis.__realA11y__`. (It is run
   this way rather than `addScriptTag` so it works on pages served under a
   Trusted Types CSP — `require-trusted-types-for 'script'` — which blocks the
   `<script>` injection `addScriptTag` uses.)
3. Each tool then routes through `page.evaluate()` and calls the shared
   `collectFindings` / serialize helpers.

## Install & run

Playwright is a peer dependency, which npm installs with the server, `npx -y` included, as does pnpm by default; with Yarn, add `playwright` yourself. A Chrome binary is required too:

```bash
npx -y @real-a11y-dev/cli install   # downloads Chrome for Testing, first time only
```

That runs the CLI's installer, which needs Node.js 22.12 or newer; the server finds the browser it installs. Use the scoped name: `npx real-a11y install` works only where `@real-a11y-dev/cli` is already installed, and anywhere else asks the registry for an unscoped package that isn't ours. (`npx playwright install chromium` also works — `install` just sidesteps the version-mismatch pitfall that command can hit.) The server also honors `REAL_A11Y_CHROME_PATH` to launch a specific binary directly, and `REAL_A11Y_BROWSERS_DIR` to point at a non-default cache directory.

Wire it into an MCP client — no install step needed, `npx -y` fetches the
package, and Playwright with it, on first run (use the package name, not the
bare `real-a11y-mcp` bin, since the client launches it from an arbitrary
working directory):

```json
{
  "mcpServers": {
    "real-a11y": { "command": "npx", "args": ["-y", "@real-a11y-dev/mcp"] }
  }
}
```

To pin the version instead, add it to your project (`pnpm add -D
@real-a11y-dev/mcp playwright`) and point `command`/`args` at the local install.

> **Scoping.** A read is the whole page unless the call passes `rootSelector`
> or `exclude` (see [above](#one-producer-per-surface)). Output is capped at 40,000
> characters so a large page can't blow the agent's context budget; the
> truncation note names the lever that tool actually has — a `rules` subset, a
> `rootSelector` to read one region, an `exclude` to leave one out, or a smaller
> sibling read.

### Environment

On every start the server names the browser and the audit origins on stderr
(stdout carries the protocol), so the client's MCP log shows how it was set up:

```
real-a11y MCP server running on stdio
  browser: Playwright 1.66.1's own Chromium headless shell (no real-a11y install in /home/you/.cache/real-a11y)
  audit origins: https://app.example.com
```

The `browser:` line is worded like the CLI's `--verbose` one. Over
`REAL_A11Y_MCP_CDP` it says `the one already running, attached over
REAL_A11Y_MCP_CDP (no binary chosen)` and never prints the endpoint.
`audit origins: any (REAL_A11Y_MCP_ALLOWED_ORIGINS not set)` means no pin.

| Var | Effect |
| --- | --- |
| `REAL_A11Y_MCP_CDP` | Attach to a running Chrome over CDP (e.g. `http://localhost:9222`, or a `ws://` / `wss://` endpoint, which can be remote) instead of launching one — audit pages behind a login you're already signed into. A remote endpoint is a credential; see [Authenticated pages](https://real-a11y.dev/guide/authenticated-pages#a-browser-on-another-machine). |
| `REAL_A11Y_MCP_HEADFUL` | `1` launches a visible browser instead of headless. Ignored under `REAL_A11Y_MCP_CDP` (the attached browser keeps its own window state); `open_page` reports which mode it's actually in. |
| `REAL_A11Y_MCP_ALLOW_FILE` | `1` permits auditing `file://` URLs. Off by default: an LLM-driven server that can open `file:///…/.env` and read the DOM back is a local-file exfiltration primitive. |
| `REAL_A11Y_MCP_STORAGE_STATE` | Path to a Playwright storage-state file — audit pages behind a login as that saved session. Create it out-of-band (e.g. `real-a11y login`); it's never a tool parameter, so session tokens never enter the agent's context. The server refuses to start if the file is missing or malformed. |
| `REAL_A11Y_MCP_INIT_SCRIPT` | Path to a JavaScript file run in every page before the page's own scripts, on each load — for state your tests set up before navigating that a saved session can't carry (a `sessionStorage` key, say). Operator configuration, never a tool parameter. The server refuses to start if the file is missing or doesn't parse, and `open_page` fails, naming it, if it throws in the page. |
| `REAL_A11Y_MCP_ALLOWED_ORIGINS` | Comma-separated origins that auditing is restricted to (origin pinning), with or without a storage state; the startup banner names them, or says `any` when the variable isn't set. **Strongly recommended** alongside `STORAGE_STATE`: without it, a redirect could audit an unintended site with your session. The pin covers the page's iframes too: a frame from another origin isn't read. |
| `REAL_A11Y_MCP_MAX_SESSIONS` | Cap on concurrently live named sessions (default 4) — each session is its own browser, so this keeps a `session` typo from accumulating Chromiums. |
| `REAL_A11Y_MCP_SESSION_IDLE_TIMEOUT_MS` | Idle ms before all sessions close (default 900000 = 15 min; 0 disables; capped at 1 hour). The server stays up, the next call relaunches, and saved findings checkpoints survive — only `close_browser` discards those. |
| `REAL_A11Y_REDACT_INPUT` | `1` is the strict mode: no field value and no rich-text editor content in any tool result. By default fields show what they hold (sensitive ones as `[redacted]`), so ordinary field contents and composer drafts reach the agent's context. Any value other than `1`/`true`/`0`/`false` refuses to start. |

Auth material is always operator-configured, never a tool parameter — the agent
just benefits from a session you set up. Use a dedicated low-privilege test
account, and keep the storage-state file out of version control.

## Programmatic use

For scripting audits without an MCP client, the route is the **CLI**, not a
library — `@real-a11y-dev/cli` runs the same engine and prints machine formats:

```sh
npx -y @real-a11y-dev/cli audit https://example.com --format json -o report.json
```

`snapshot` / `diff` gate a PR, `--session <name>` keeps one browser alive across
invocations, and `click` / `type` / `focus` / `interact` act on the page and
print the tree diff each action caused. Full reference:
<https://real-a11y.dev/packages/cli/commands>.

What that leaves out is an in-process Node API. `@real-a11y-dev/browser` — the
Playwright-backed session this server drives — was published through
`0.1.0-beta.13` and is workspace-internal from `0.1.0-beta.4` of this package
on, bundled into it, the CLI and the testing adapter, with nothing to install by
that name. This package still exports
`BrowserSession` and its session types (`A11ySession`, `BrowserSessionOptions`,
`PageSnapshot`, `SnapshotOptions`), because `buildServer` takes an `A11ySession`
and a custom `SessionManager` has to name that contract — an embedding surface
that arrives with the whole MCP SDK, not a standalone session package. If you
already hold a Playwright `Page`, `attach(page)` from
`@real-a11y-dev/testing/playwright` runs the same helpers against it.

## Status

Beta, published on npm. Part of the `@real-a11y-dev` family (`core`, `testing`,
`validate`, …); API and tool surface may still change before 1.0.
