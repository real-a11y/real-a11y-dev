---
title: "@real-a11y-dev/cli — commands & flags reference"
description: Every real-a11y command and flag — audit, inspect, snapshot, diff, login, and the shared browser / output / config / gate flags — each with type, default, and examples.
---

# Commands & flags

Every invocation is `real-a11y <command> [url...] [flags]`. Seventeen commands
ship — [`install`](#install), [`audit`](#audit-url), [`inspect`](#inspect-url),
[`tree`](#tree-url), [`outline`](#outline-url), [`tabs`](#tabs-url),
[`list`](#list-category-url), [`timeline`](#timeline-subcommand), [`interact`](#interact-url-step-step),
[`click`](#click-url-role-role), [`type`](#type-url-role-role-text-value),
[`focus`](#focus-url-role-role), [`session`](#session-subcommand),
[`snapshot`](#snapshot-url), [`diff`](#diff-base-json-pr-json),
[`show-report`](#show-report-dir), and [`login`](#login-url-save-file). Run `real-a11y <command> --help` for a command's
own flags.

<!-- surface:begin cli-unreleased -->

::: info Not in the published release yet
Some of what this page documents is on `main` but not in `@real-a11y-dev/cli` 0.1.0-beta.17, so
installing from npm today will not have it:

- `audit --base-url`
- `audit --locale`
- `audit --timezone-id`
- `click --base-url`
- `click --locale`
- `click --timezone-id`
- `focus --base-url`
- `focus --locale`
- `focus --timezone-id`
- `inspect --base-url`
- `inspect --locale`
- `inspect --timezone-id`
- `interact --base-url`
- `interact --locale`
- `interact --timezone-id`
- `list --base-url`
- `list --locale`
- `list --timezone-id`
- `login --base-url`
- `outline --base-url`
- `outline --locale`
- `outline --timezone-id`
- `snapshot --base-url`
- `snapshot --locale`
- `snapshot --timezone-id`
- `tabs --base-url`
- `tabs --locale`
- `tabs --timezone-id`
- `timeline --base-url`
- `timeline --locale`
- `timeline --timezone-id`
- `tree --base-url`
- `tree --locale`
- `tree --timezone-id`
- `type --base-url`
- `type --locale`
- `type --timezone-id`

:::

<!-- surface:end cli-unreleased -->

Findings and reports go to **stdout**; progress, warnings, and errors go to
**stderr** — so `-o` / a pipe never mixes the two.

**Exit codes are frozen:**

<!-- surface:begin cli-exit-codes -->

| Code | Meaning |
| --- | --- |
| `0` | Clean — no findings at or above [`--fail-on`](#fail-on-level). |
| `1` | Findings at or above the threshold (the CI gate). |
| `2` | Usage or navigation error. |

<!-- surface:end cli-exit-codes -->

View commands ([`tree`](#tree-url), [`outline`](#outline-url),
[`tabs`](#tabs-url), [`list`](#list-category-url)) aren't gates — they exit `0`
unless something actually failed. Neither are the act commands
([`interact`](#interact-url-step-step), [`click`](#click-url-role-role),
[`type`](#type-url-role-role-text-value), [`focus`](#focus-url-role-role)):
they exit `0` when every step lands, and `2` when one can't be reached.

**Environment variables:**

- **`A11Y_PAGES`** — a JSON `[{ "name": …, "url": … }]` array, the page set for
  [`audit`](#audit-url) and [`snapshot`](#snapshot-url) when no URL is passed.
  An entry takes an optional `"rootSelector"`, the element to read that page
  at, and an optional `"exclude"`, a list of what to leave out of it, as a
  config [`urls`](/packages/cli/configuration#urls) entry does.
  Each entry also takes an optional `"id"` — the page's identity, which defaults
  to the URL's path. Set it only to separate two routes that collide (two sites
  both rooted at `/`) or to join two the path keeps apart; see
  [`urls`](/packages/cli/configuration#urls).
- **`A11Y_SNAPSHOT_OUT`** — default output path for [`snapshot`](#snapshot-url)
  when [`-o`](#o-output-file) is omitted.
- **`HTTPS_PROXY`**, else **`HTTP_PROXY`** (either in lowercase too) — the proxy
  a launched Chrome uses, credentials in the URL included; ignored with
  [`--cdp`](#cdp-endpoint). The hosts in **`NO_PROXY`** skip it, and a `NO_PROXY`
  that names a loopback host (`localhost`, `127.0.0.1`, …) keeps every loopback
  host off it. One that names none sends loopback through the proxy too.

Human (`pretty`) output is **English-only** and may be reworded between
releases. The machine formats — `json`, `sarif`, `junit`, `jsonl`, and the
`v1:` fingerprints — are a **frozen contract**: within `0.x`, changes are
additive-only. Never rely on the wording of a `pretty` line; key on the JSON.

## All commands at a glance

Every browser-driving command reads **Chromium's own accessibility tree** over
CDP, except [`tabs`](#tabs-url) and [`timeline`](#timeline-subcommand) — the two
views that tree cannot produce. Click a command for its flags.

**Setup**

<!-- surface:begin cli-commands-setup -->

| Command | Purpose |
| --- | --- |
| [`install`](#install) | Download Chrome for Testing into Real A11y's own cache — run once. |
| [`login <url> --save <file>`](#login-url-save-file) | Log in by hand and save the session for `--storage-state`. |

<!-- surface:end cli-commands-setup -->

**Audit** — the gates: these exit `1` on findings at or above [`--fail-on`](#fail-on-level).

<!-- surface:begin cli-commands-audit -->

| Command | Purpose |
| --- | --- |
| [`audit <url...>`](#audit-url) | Every violation, grouped by rule with locator + severity — the flagship. |
| [`inspect <url>`](#inspect-url) | Findings **plus** tree + outline from one read. |

<!-- surface:end cli-commands-audit -->

**Views** — never gates; they exit `0` unless something actually failed.

<!-- surface:begin cli-commands-view -->

| Command | Purpose |
| --- | --- |
| [`tree <url>`](#tree-url) | The semantic tree — role + accessible name, as a screen reader traverses it. |
| [`outline <url>`](#outline-url) | Heading outline (h1–h6) in document order. |
| [`tabs <url>`](#tabs-url) | Focusable elements in keyboard Tab order — an in-page read. |
| [`list <category> <url>`](#list-category-url) | One category — heading, link, button, form, landmark, image. |
| [`timeline <subcommand>`](#timeline-subcommand) | Focus moves and live-region announcements between commands on a `--session` — the second in-page read. |

<!-- surface:end cli-commands-view -->

**Act** — Chromium only. Exit `0` when every step lands, `2` when one can't be reached.

<!-- surface:begin cli-commands-act -->

| Command | Purpose |
| --- | --- |
| [`interact <url> --step`](#interact-url-step-step) | Run ordered steps, then print the tree diff they produced. |
| [`click <url> --role`](#click-url-role-role) | Real click at the element matched by role + accessible name. |
| [`type <url> --role --text`](#type-url-role-role-text-value) | Replace a text field's value; the value is never echoed back. |
| [`focus <url> --role`](#focus-url-role-role) | Move real keyboard focus; the `[focused]` marker moves in the diff. |

<!-- surface:end cli-commands-act -->

**Session** — manage the background browser daemons that [`--session`](#session-name) reuses.

<!-- surface:begin cli-commands-session -->

| Command | Purpose |
| --- | --- |
| [`session <subcommand>`](#session-subcommand) | List, stop, or stop-all named daemon sessions. |

<!-- surface:end cli-commands-session -->

**Artifacts**

<!-- surface:begin cli-commands-artifact -->

| Command | Purpose |
| --- | --- |
| [`snapshot [url...]`](#snapshot-url) | Audit a page set → one diffable JSON artifact (or `--md`). |
| [`diff <base.json> <pr.json>`](#diff-base-json-pr-json) | Findings-aware diff of two artifacts — new / changed / fixed. Pure: no browser. |
| [`show-report [dir]`](#show-report-dir) | Open your tests' snapshot report in the browser, and follow new runs as they happen. |

<!-- surface:end cli-commands-artifact -->

## Commands

Each command below lists the flag **groups** it accepts. Shared flags are
documented once, in [Flags](#browser-page) — the per-command list only links
to them, plus any command-specific flags.

### `install`

Download [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing)
— Google's versioned, non-auto-updating Chrome build — into Real A11y's own
cache and use it for every launched session from then on. A setup command: it
takes no URL and doesn't drive a browser itself. Idempotent — a bare re-run
does zero network work and exits `0` instantly when the cached build is still
present. Prints the resolved executable path on **stdout**; progress goes to
stderr.

```sh
real-a11y install                           # latest Stable, first time only
real-a11y install --channel beta            # track a channel
real-a11y install --version 131.0.6778.87   # exact build — works even if the
                                             # Chrome for Testing version
                                             # endpoint is unreachable
real-a11y install --force                   # reinstall even if already present
```

Playwright (the npm package) is still the driver — this replaces only the
`npx playwright install chromium` browser download. Every browser-driving
command then picks it up automatically; see
[`--chrome-path`](#chrome-path-file) for the full resolution order. Sessions
launched with [`--cdp`](#cdp-endpoint) attach to your own Chrome and never use
this binary.

The cache is `REAL_A11Y_BROWSERS_DIR` when that is set, and otherwise the
platform's cache directory. `install --verbose` prints the one it used.

| Platform | Cache directory                                                  |
| -------- | ---------------------------------------------------------------- |
| Linux    | `$XDG_CACHE_HOME/real-a11y` (else `~/.cache/real-a11y`)          |
| macOS    | `~/Library/Caches/real-a11y`                                     |
| Windows  | `%LOCALAPPDATA%\real-a11y` (else `~\AppData\Local\real-a11y`) |

**Flags:** [`--channel`](#channel-name) · [`--version`](#version-buildid) ·
[`--force`](#force) · [Config](#config) · [`-q, --quiet`](#q-quiet) ·
[`--verbose`](#verbose) · [`-h, --help`](#h-help).

### `audit <url...>`

The flagship gate. Audits one or more pages against the semantic-tree rules and
prints violations grouped by rule — each with a CSS **locator** and
**severity**. Exits `1` on errors with no extra flags. A failed page becomes an
`error` entry (exit `2`) while the others still report. Under GitHub Actions it
also emits grouped `::error` annotations and a job summary.

With no URL, it audits every entry in `A11Y_PAGES` or the config's `urls`.

[`--root`](#root-selector) audits one element and what it holds instead of the
whole page, and the report says so: a `Root: main` line above the page's
findings, `root` on the page in `--format json`. A config route is audited at
its own [`rootSelector`](/packages/cli/configuration#urls), else at
[`defaults.root`](/packages/cli/configuration#root); a typed `--root`
overrides both for the run. A root that matches nothing fails that page.

[`--exclude`](#exclude-selector) audits the page without the elements that
match, such as a dev overlay. The result is still the whole page's, so a page
whose only `<h1>` is in the overlay is reported as missing one.

`image-alt` skips an unnamed image inside a named element whose children are
presentational in WAI-ARIA (`button`, `checkbox`, `radio`, `switch`, `tab`,
`option` and the like): a screen reader meets `<button aria-label="Open
settings"><svg>…</svg></button>` by the button's name, never the icon. An
unnamed image inside a link, or inside a button with no name, is still reported.

Two things leave the missing-`<h1>` and missing-`<main>` checks with nothing to
answer from, and then they are **skipped**, not reported:

- **A modal dialog is open.** Chromium's tree holds only the dialog, so the
  rest of the page is not there to look in.
- **The read is scoped to one element** ([`--root`](#root-selector), or a
  page's `rootSelector`) that holds no `<h1>`, or no `<main>`. One element
  can't say whether the page has one. A root that holds one is checked as
  usual, and so is everything else those rules look at inside it: a skipped
  heading level, a second `<h1>`, two `<main>`s.

Each prints a `Skipped: Not checked: Missing <h1> — …` line under the page
(`--format json`: a `skipped` array on the page, each entry with its `reason`,
`"modal"` or `"scoped"`; GitHub Actions: a `::notice` annotation). A skip is
not a finding. It never counts in the totals and never trips
[`--fail-on`](#fail-on-level). `inspect` and `snapshot` say the same, and every
other check still runs on what the tree shows.

```sh
real-a11y audit http://localhost:3000
real-a11y audit http://localhost:3000 --root main
real-a11y audit http://localhost:3000 --exclude "#dev-overlay"
real-a11y audit https://stage.example.com --device "iPhone 13" --fail-on warning
real-a11y audit ./dist/index.html --format json -o report.json
```

**Flags:** [Browser & page](#browser-page) · [Output](#output) ·
[Config](#config) · [`--rules`](#rules-ids) · [`--fail-on`](#fail-on-level)
(default `error`) · [`--no-annotate`](#no-annotate) ·
[`--root`](#root-selector) · [`--exclude`](#exclude-selector).

### `inspect <url>`

Findings **plus** the semantic tree and heading outline — all from **one** read
of Chromium's own accessibility tree, so the views can never disagree, and the
findings always agree with [`audit`](#audit-url). Views print first; the gate
outcome is the last thing on screen. Single URL.

That tree carries no tab order, so this command prints none — and prints no
empty section either, which would read as *nothing here is focusable*. Run
[`tabs`](#tabs-url) for the sequence.

```sh
real-a11y inspect http://localhost:3000
```

**Flags:** [Browser & page](#browser-page) · [Output](#output) ·
[Config](#config) · [`--rules`](#rules-ids) · [`--fail-on`](#fail-on-level)
(default `error`) · [`--no-annotate`](#no-annotate) ·
[`--include-generic`](#include-generic) · [`--no-states`](#no-states) ·
[`--root`](#root-selector) · [`--exclude`](#exclude-selector).

### `tree <url>`

Print the semantic tree — what a screen reader perceives, role by role. Single
URL; always exits `0`.

```sh
real-a11y tree https://example.com
real-a11y tree https://example.com/player   # reaches user-agent-shadow media controls
real-a11y tree https://example.com --root main   # one element and what it holds
```

A node's states, description and announced properties print in a `{…}` block
after its name, the way a screen reader presents them beyond role and name:

```
checkbox "Subscribe" {checked=false}
button "Menu" {expanded=false, haspopup=menu}
textbox "Email" {required, invalid, description="We never share it"}
```

[What a line carries](/packages/testing/snapshots#what-a-line-carries) lists
each key and when it prints. A [`snapshot`](#snapshot-url) artifact's tree
prints the same blocks. [`--no-states`](#no-states) leaves them out, here and in
`tabs`, `inspect` and `snapshot`. [`tabs`](#tabs-url) prints blocks too, but it is the
in-page walk, so a few keys differ from `tree`'s (`current`, a
pristine required checkbox): see
[where the producers differ](/packages/testing/snapshots#what-a-line-carries).

A field prints what it holds, the way a screen reader announces it — a text
field's text, a `<select>`'s chosen option, a slider's `aria-valuetext` (else
its number), a file input's file names, a rich-text editor's content. A field
that holds a secret — `type="password"`, or an `autocomplete` of
`current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`,
`cc-exp`, `cc-exp-month` or `cc-exp-year` — prints `[redacted]` when it holds
anything, never the text and never its length, and nothing says which choice
it holds: not inside the field, and not in its popup, a listbox, menu, grid,
tree or dialog it controls (`aria-controls`), owns (`aria-owns`) or points
`aria-activedescendant` into, or one a combobox around it holds. No item there
prints `selected`, nor `checked` if it is an option, menu item or radio, nor
`pressed` or `current`. In [`tabs`](#tabs-url), a stop that is one of those
items (an option, a radio, a day in a date grid) keeps its role but reads
`"[redacted]"` (`option "[redacted]"`, `button "[redacted]"`):
under a roving `tabindex` the popup's one stop is its chosen item, so its name
would say which it is. `tree` still names every item. A name built around a withheld one (a button holding text labelled by the card field, an option holding a "chosen" mark) reads `[redacted]` too. An empty field prints no
value:

```
textbox "Email" = "jane@example.com"
textbox "Password" = "[redacted]"
combobox "Country" = "France" {expanded=false, haspopup=menu}
slider "Volume" = "3"
```

The same values appear in [`tabs`](#tabs-url), [`list`](#list-category-url),
[`inspect`](#inspect-url) and the [`interact`](#interact-url-step-step) diff, and
in `--format json`. A committed [`snapshot`](#snapshot-url) artifact leaves them
out unless you pass [`--values`](#values).

[`--redact-input`](#redact-input) withholds every value, sensitive or not, and
all rich-text editor content (a `contenteditable` message box, a `designMode`
document). Inside an editor the structure is kept, but a name Chromium computed
from the typed text prints as `[redacted]`, and a text-only node such as a
paragraph prints unnamed:

```
textbox "Message"
  paragraph
    link "[redacted]"
  heading "[redacted]" (level 3)
  paragraph
    link "Mention Alice"
```

A name from the page's own markup inside the editor — an `aria-label`, an
image's `alt` — is kept. The same holds in `outline`, `list`, `audit`,
`snapshot` and the `interact` diff, which all read this tree. [`tabs`](#tabs-url)
is the in-page walk, and withholds the same way: under `--redact-input` it
prints no values, and a stop whose name would carry typed text — a button
labelled by the composer, a link around an editable span — prints
`[redacted]`, as it does here. A link typed into an editor is not a Tab stop,
so it never appears there; a `contenteditable="false"` island such as a
mention chip is, and keeps its name.

**Flags:** [Browser & page](#browser-page) (including
[`--redact-input`](#redact-input)) · [Output](#output) (`pretty | json`)
· [Config](#config) · [`--include-generic`](#include-generic) ·
[`--no-states`](#no-states) · [`--root`](#root-selector) ·
[`--exclude`](#exclude-selector).

### `outline <url>`

Print the heading outline (h1–h6) in document order. Single URL; always exits
`0`.

```sh
real-a11y outline https://example.com
```

**Flags:** [Browser & page](#browser-page) · [Output](#output) (`pretty | json`)
· [Config](#config) · [`--root`](#root-selector) ·
[`--exclude`](#exclude-selector).

### `tabs <url>`

Print every focusable element in keyboard **Tab** order. Single URL; always
exits `0`.

Built from the **in-page DOM walk**, as [`timeline`](#timeline-subcommand) is.
Chromium's accessibility tree
knows whether a node is focusable, but not the *sequence* — `tabindex` never
reaches a native node — so tab order is DOM work by nature, not a fallback.
[`--root`](#root-selector) starts that walk at one element.

The stops are the ones Chromium tabs to. A radio group is one stop, on its checked radio, else its first (`Tab` forward; `Shift+Tab` enters a group with nothing checked at its last radio, which the list does not model). A focusable control inside `aria-hidden="true"` is a stop too, as in Chromium: it is listed at its own place and marked `[aria-hidden]`, since keyboard focus lands there and a screen reader announces nothing. A frame (an `<iframe>`, or an `<object>` showing a document) is one stop where Tab enters it, whatever it holds. A scroll container whose content overflows and that holds no stop is one stop too, as in Chromium. An `<a>` without an `href` is not one,
not even with `role="button"`, which is the keyboard bug worth catching. Nor is
a control disabled directly or by its `<fieldset>`, or an element whose
`tabindex` is not an integer, such as `""`. An `aria-disabled` control is a
stop, because `aria-disabled` announces a state and leaves focus alone.

So is the `<summary>` that toggles a `<details>`, such as an FAQ accordion's
question, listed as `generic` and named by its text. Only the first `<summary>`
child of a `<details>` is a stop. A second one, or a summary anywhere else, is
plain text to Chromium.

Nothing in the body of a closed `<details>` is a stop, not even a `<details>`
nested in it. Chromium renders a closed disclosure as its summary alone, so Tab
reaches the body only once it opens.

An image map's `<area href>` is a stop while the image using its map is
rendered. It is listed at the area's own place in the document, which is where
Chromium tabs to it, wherever the image sits. Hiding the image, or making it
`inert`, takes its map's areas out. So does hiding the `<map>` or making it
`inert`: Chromium still tabs to an area there, but leaves it out of its
accessibility tree, and `tabs` follows the tree.

```sh
real-a11y tabs https://example.com
real-a11y tabs https://example.com --root "#app main"
```

A rich-text editor counts the way Chromium counts it. Each `contenteditable`
region is one stop, named by its label and never by what was typed into it. A
link inside the editor is not a stop, because Chromium can't focus it, unless it
sits in a `contenteditable="false"` island such as a mention chip:

```
01. textbox "Message"
02. link "Mention Alice"
```

**Flags:** [Browser & page](#browser-page) · [Output](#output) (`pretty | json`)
· [Config](#config) · [`--root`](#root-selector) ·
[`--exclude`](#exclude-selector) · [`--no-states`](#no-states).

### `list <category> <url>`

List every element in one category — as role, accessible name, and locator. The
category is the first positional; the URL follows. Single URL; always exits `0`.

Categories: `heading`, `link`, `button`, `form`, `landmark`, `image`.

```sh
real-a11y list image https://example.com
```

An empty category reports how much it scanned and which roles it looked for,
so "none" is never confusable with a page that failed to load:

```
(none — filter "image" matched 0 of 412 nodes; it looks for role img)
```

Worth knowing when a category surprises you: `image` looks for exactly `img`,
so a page whose graphics are `figure`s lists none, and `landmark` includes the
`form` role while `form` does not — that one lists the fields.

**Flags:** [Browser & page](#browser-page) · [Output](#output) (`pretty | json`)
· [Config](#config) · [`--root`](#root-selector) ·
[`--exclude`](#exclude-selector).

### `interact <url> --step '<step>'`

Drive a page through one or more steps, then print the **accessibility-tree
diff** those steps produced — the answer to "what did that actually change for
a screen reader?". Steps run in order and stop at the first failure. Single
URL; exits `0` when every step lands, `2` on a usage error or an unreachable
target. **Chromium only.**

A step is written the way the tree prints a node:

```
<verb> <role> ["<name>"] [nth=<n>] [= <text>]
```

- **verbs** — `click`, `type`, `focus`.
- **`"<name>"`** — the accessible name. Omit it to match any name; pass `""` to
  target an **unlabeled** control (the one an audit just flagged).
- **`nth=<n>`** — 1-based, document order. It's the spelling the ambiguity
  error prints, so the fix is copy-paste.
- **A pasted tree line** — a `{…}` states block and a `[focused]` marker right
  after the name are read and ignored, so `click checkbox "Subscribe" {checked=false}`
  works as pasted. A step targets a node by role and name, never by its states.
  Drop a pasted ` = "value"` or `(level N)` first: `=` introduces the text to
  type, and a level is not part of a step.
- **`= <text>`** — `type` only. Everything after the first `=` is the value, so
  query strings and base64 need no escaping.

```sh
real-a11y interact http://localhost:3000 --step 'click button "Open menu"'

real-a11y interact http://localhost:3000 \
  --step 'type textbox "Email" = someone@example.com' \
  --step 'click button "Sign in"'

real-a11y interact https://example.com --step 'click button "Save" nth=2'
```

Targets resolve against **Chromium's own** accessibility tree by role +
accessible name — never a CSS selector. If a control can't be reached that way,
assistive technology can't reach it either, and that is an accessibility
finding rather than a targeting inconvenience. Ambiguous matches list their
`nth=` candidates; a **disabled** target is refused, because the click would be
swallowed and the resulting empty diff would read as "that button does
nothing".

::: warning The actions are real
They submit forms, toggle state, and can **navigate**. A step that loads a new
document leaves the tree captured before it describing a page that no longer
exists, so no diff is possible — the run still succeeds and reports where it
landed.
:::

Targeting, acting, and the diff all read the **same** tree — Chromium's own,
over CDP. A node you aim at by one name therefore can't come back in the report
under another. They act on the whole page, so these commands take
no [`--root`](#root-selector): `nth=<n>` in a step (`--nth` on the single-step
commands) picks between matches. [`--exclude`](#exclude-selector) leaves an
element out of all three, so a step aimed at a control inside it is refused
with the reason. The tree includes the content of the page's
`<iframe>`s, each under its `html-iframe` row, and a step acts inside a frame the
same way, including one Chromium runs in a process of its own (under site
isolation, a cross-site or `sandbox`ed one).

The text a step types is **never echoed** — not in progress output, not in
[`--format json`](#f-format-fmt), where the step renders as `= ‹hidden›`. The
diff then shows what the field holds, the way a screen reader announces it, so
you can confirm the text landed:

```
~ textbox "Email": a11y.value (unset) → "someone@example.com"
~ textbox "Password": a11y.value (unset) → "[redacted]"
```

A password, one-time code or payment field only ever reads `[redacted]`.
[`--redact-input`](#redact-input) keeps every value — and everything typed into
a rich-text editor — out of the diff. Don't use `type` to log in: a password on
the command line is visible to other processes and lands in your shell history.
Use [`login`](#login-url-save-file).

Under [`--format json`](#f-format-fmt) the page object carries `steps` (the
steps that ran, rendered and redacted), `diff`, and `navigated` — the last so a
script can tell a new document was loaded (so there is no diff) without
matching prose. Opening or closing a modal `<dialog>` is not a navigation, even
though the page behind it leaves the tree while it is open: the diff shows what
a screen reader gained and lost.
`url` is the address the page **landed** on, which differs from the one you
passed when a step navigated.

**Flags:** `--step '<step>'` (repeatable, required) ·
[`--step-settle`](#step-settle-ms) ·
[Browser & page](#browser-page) (no `--root`) ·
[Output](#output)
(`pretty | json`) · [Config](#config) · [`--exclude`](#exclude-selector).

### `click <url> --role <role>`

Dispatch a real click at the element matched by role + accessible name, then
print the tree diff. Shorthand for a one-step
[`interact`](#interact-url-step-step), and bound by the same contract.

```sh
real-a11y click http://localhost:3000 --role button --name "Open menu"
real-a11y click http://localhost:3000 --role button --name "Save" --nth 2
real-a11y click http://localhost:3000 --role button --name ""   # unlabeled
```

**Flags:** `--role` (required) · `--name` · `--nth` ·
[`--step-settle`](#step-settle-ms) ·
[Browser & page](#browser-page) (no `--root`) ·
[Output](#output)
(`pretty | json`) · [Config](#config) · [`--exclude`](#exclude-selector).

### `type <url> --role <role> --text <value>`

Replace a text field's value (role is usually `textbox`, `searchbox`, or
`combobox`), then print the tree diff — a combobox popping its options, an
inline validation error appearing. The value is written through the element's
own prototype setter plus `input`/`change` events, so framework-controlled
inputs (React et al.) register it. As a browser's own, `input` is composed and
`change` is not, so the page's listeners on the document hear typing into a
field inside a shadow root.

```sh
real-a11y type http://localhost:3000 --role textbox --name "Email" --text you@example.com
```

The `--text` you pass is never echoed back, in any format; the diff shows what
the field then holds, as [`interact`](#interact-url-step-step) describes (a
password field as `[redacted]`). Don't use it to log in — see
[`login`](#login-url-save-file).

**Flags:** `--role` (required) · `--text` (required) · `--name` · `--nth` ·
[`--step-settle`](#step-settle-ms) ·
[Browser & page](#browser-page) (no `--root`) ·
[Output](#output)
(`pretty | json`) · [Config](#config) · [`--exclude`](#exclude-selector).

### `focus <url> --role <role>`

Move real keyboard focus to the matched element, then print the tree diff — the
focus move shows as the `[focused]` marker relocating. Pairs with
[`tabs`](#tabs-url) for focus-order work.

```sh
real-a11y focus http://localhost:3000 --role textbox --name "Email"
```

**Flags:** `--role` (required) · `--name` · `--nth` ·
[`--step-settle`](#step-settle-ms) ·
[Browser & page](#browser-page) (no `--root`) ·
[Output](#output)
(`pretty | json`) · [Config](#config) · [`--exclude`](#exclude-selector).

### `snapshot [url...]`

Audit a page set and write **one** JSON artifact — fingerprinted findings plus
the tree and outline views per page, with `meta.views` recording which views the
run measured. That artifact is the input to [`diff`](#diff-base-json-pr-json).

There is no tabs view: this reads Chromium's accessibility tree,
which carries no tab order. The artifact omits the view rather than storing an
empty one, so a diff reads it as *not measured* instead of *every tab stop was
removed*. `real-a11y tabs` is the keyboard sequence.

Pages, in precedence order: positional URLs, else `A11Y_PAGES`, else the config's
`urls` ([`--config`](#config-file) or auto-discovered). Output goes to
[`-o`](#o-output-file), else `A11Y_SNAPSHOT_OUT`, else stdout. Unlike the other
gates, [`--fail-on`](#fail-on-level) defaults to `never` here — snapshot just
writes the artifact unless you ask it to gate.

Each page is read at its own
[`rootSelector`](/packages/cli/configuration#urls) from the config's `urls`,
else at [`defaults.root`](/packages/cli/configuration#root), else whole. The
artifact records the root on each page (`"root": "main"`; `"body"` for the whole
document), `--format md` prints it under the page's heading, and it is part of
the page's `id`: a page read at `main` is a different page to
[`diff`](#diff-base-json-pr-json) and to a [baseline](#baseline-file) than the
whole document at the same URL. That is why `snapshot` takes no
[`--root`](#root-selector): one selector across the set would re-key every
page. A root that matches nothing makes that page an `error` entry. The
formats that name a page on one line carry the root beside it:
`--format junit` names the suite `Checkout (root: main)`, `--format sarif`
says the same in each result's message, and `--format jsonl` puts a `root` key
on each of the page's lines. A whole-page entry is what it was in all three.

What a page leaves out comes from the config too: its own
[`exclude`](/packages/cli/configuration#urls) and
[`defaults.exclude`](/packages/cli/configuration#exclude). `snapshot` takes no
[`--exclude`](#exclude-selector), so two captures of one config always leave
out the same things. The artifact records the list on each page
(`"exclude": [{ "selector": "#dev-overlay", "elements": 1 }]`), `--format md`
prints it under the page's heading, and the one-line formats carry it the way
they carry a root: `Checkout (excluded: #dev-overlay)`. It is no part of the
page's `id`.

In `--format junit`, a `<failure>` is a finding that fails the run, so the
test report agrees with the exit code. A finding under the gate is a
`<skipped>` case whose message says why: `baselined: …` for one the
[baseline](#baseline-file) accepts, `below --fail-on error (warning): …` for a
warning under `--fail-on error`. With no gate (`never`, the default) the
report is the only verdict, and every unsuppressed finding is a `<failure>`.

A check the audit skipped (the missing-`<h1>` and missing-`<main>` checks while
a modal dialog is open, or on a page read at a root that holds neither) is
recorded on the page as `skipped`, a list of `{ rule, message, reason }` where
`reason` is `"modal"` or `"scoped"`, and shown in each format's own way: a
`- Skipped: …` line in `md`, a `<testcase>` with `<skipped/>` in `junit`, a
line flagged `"skipped": true` (with the `reason`, and no severity or
fingerprint) in `jsonl`, and a `level: "note"` entry in
`invocations[0].toolExecutionNotifications`, tied to its rule, in `sarif`. It
never counts as a finding or trips the gate.

What a [baseline](#baseline-file) entry for a skipped check does depends on
why it was skipped. Under a modal dialog the entry is kept as it is, neither
reported stale nor pruned by [`--update-baseline`](#update-baseline): the
finding is still there once the dialog closes. On a page read at a root the
check does not run again while the page is read that way, so the entry is
stale and `--update-baseline` prunes it.

The artifact's tree view leaves field values out: it gets committed, uploaded
and posted into PR comments. [`--values`](#values) puts them in (a sensitive
field still reads `[redacted]`) and records `meta.values: true`, so a
[`diff`](#diff-base-json-pr-json) against an artifact without them can say why
every filled field changed. The opt-in covers each field's own value; a *name*
Chromium builds from what a field or editor holds — a heading typed into a
rich-text editor, a button wrapped around a filled input — is part of the
page's names and stays (a sensitive field's value never reaches one).
[`--redact-input`](#redact-input) withholds those too.

The tree view prints each node's `{…}` states block, as [`tree`](#tree-url)
does, and records `meta.states: true`. [`--no-states`](#no-states) leaves the
blocks out and the marker with them, which is how an artifact captured before
the blocks existed reads too.

```sh
real-a11y snapshot https://example.com -o base.json
real-a11y snapshot --config a11y.config.json --md -o report.md
real-a11y snapshot https://example.com --md --only views -o views.md
real-a11y snapshot --config a11y.config.json --update-baseline
real-a11y snapshot --config a11y.config.json --baseline .a11y-baseline.json --fail-on error
```

**Flags:** [Browser & page](#browser-page) · [Config](#config) ·
[`--rules`](#rules-ids) · [`--fail-on`](#fail-on-level) (default `never`) ·
[`--values`](#values) · [`--no-states`](#no-states) ·
[`--include-generic`](#include-generic) ·
[`-f, --format`](#f-format-fmt) (`json | md | sarif | junit | jsonl`) ·
[`--md`](#md) · [`--only`](#only-axis) (`findings | views`, md-report-only) ·
[`--baseline`](#baseline-file) ·
[`--update-baseline`](#update-baseline) · [`-o, --output`](#o-output-file) ·
[`-q, --quiet`](#q-quiet) · [`--verbose`](#verbose) · [`-h, --help`](#h-help).

### `diff <base.json> <pr.json>`

Classify the findings in two snapshot artifacts as **new / changed / fixed** —
robust to DOM churn (re-indentation, renumbered locators) that defeats a line
diff. Pure: no browser. Takes exactly two positional files. Exits `1` **only**
on NEW findings at or above [`--fail-on`](#fail-on-level); fixes and drift never
fail the build.

Default output is neutral — findings plus a real unified diff of the structure.
Add [`--explain`](#explain) for a plain-language summary, or report a single
axis with [`--only findings | views`](#only-axis) (an output filter — the exit
gate is unchanged).

Pages are matched by their **identity** — the URL's path, not the display label
and not the whole URL. Base and PR legitimately run on different hosts and ports,
so the origin is ignored: `localhost:3000/pricing` and `example.com/pricing` are
one page and compare normally, whatever either side calls them. Renaming a page
therefore changes nothing about what it is.

A page whose identity is on only one side is reported as added or removed and is
never compared, which is the right answer for genuinely different routes
(`/pricing` vs `/careers`). If nothing matches at all, `diff` warns on stderr
that it compared nothing — the report and exit code are unaffected. That now
means the two runs really did capture different routes, so check each entry's
`url`; it is no longer something a rename can cause.

To override the derived identity — to separate two sites that share a route, or
join two the path keeps apart — set an explicit `id` on the entry (config `urls`,
or `A11Y_PAGES` as `[{ id, name, url }]`).

The root a page was captured at is part of its derived identity, so a page
whose [`rootSelector`](/packages/cli/configuration#urls) changed between the
two captures is two pages to `diff`: the base's is removed, the PR's is added,
and every finding reads as fixed or new. `diff` says when that is what
happened, on stderr and in the report (`notes` in `--format json`): `a page
was captured at a different root on each side, so the two captures are
compared as different pages: Checkout (body → main)`. With an explicit `id`
on both sides the pair still joins, and the note says instead that what is
outside the smaller root reads as added or removed. Capture both sides at the
same root for a like-for-like diff.

A page whose two captures [left out](#exclude-selector) different things still
joins, and what only one side left out reads as added or removed, findings
included. `diff` says so in the same two places: `a page was captured with
different content excluded on each side: Checkout (nothing → #dev-overlay)`.
Only the selectors are compared, not how many elements each matched.

A page one side could not read is not compared: it is listed with the failure,
and nothing on it reads as fixed or new. That holds when the failed capture
is keyed on another root than the page's last good one. A `rootSelector` that
named the document's own `<body>` is read whole and keyed on the route alone,
and once it matches nothing the failed capture is keyed on the selector; `diff`
still pairs the two when they are the only captures of that route.

A check one side skipped (a capture taken with a modal dialog open, or at a
root that holds no `<h1>` or `<main>`) isn't compared: its finding is left out
of both sides and the page lists `not compared: Missing <h1> — the check was
skipped on the PR (a modal dialog was open), so it reads as neither fixed nor
new`, or `(the read was scoped to one element)`. So a base with a real
`Missing <h1>` never reads as fixed by a PR captured with a dialog open or at a
root, and the reverse never reads as new or fails the gate. `--format json`
carries it as `notCompared` on the page, with the `reason` (left out when the
two sides skipped the check for different reasons). A check both sides skipped
because both read the page at a root is not listed: neither capture could hold
the finding, so nothing was left out of the comparison.

The structural diff shows field values only when the artifacts carry them — it
follows whatever [`snapshot --values`](#values) captured. When just one side
does, every filled field reads as a changed line, so `diff` warns on stderr that
only the base (or the PR) snapshot carries field values. Findings are
unaffected: they never hold a value.

The same goes for `{…}` states blocks. An artifact records whether its tree
carries them (`meta.states`), and when only one side does — a baseline
captured before the blocks existed, or one taken with
[`--no-states`](#no-states) — every node with a state or description reads as a
changed line, and a `generic` kept for its state shows up as a new line with
its subtree nested under it. So `diff` warns on stderr that only the base (or
the PR) snapshot carries them. The same note is in the report, not only on stderr: pretty prints it,
`--format md` adds it as an italic footer line (so a CI comment explains the
churn), and `--format json` lists it in a `notes` array (empty on a
like-for-like pair).
Neither warning shows when the report compares
no tree line: under [`--only findings`](#only-axis), for two artifacts with no
page in common, or when every common page failed to open on one side.
Re-capture the baseline, or capture both sides with `--no-states`.

```sh
real-a11y diff base.json pr.json
real-a11y diff base.json pr.json --explain
real-a11y diff base.json pr.json --only findings
real-a11y diff base.json pr.json --format md --explain --max-pages 5 --max-lines 20 -o comment.md
```

**Flags:** [Config](#config) · [`--fail-on`](#fail-on-level) (default `error`) ·
[`--explain`](#explain) · [`--only`](#only-axis) (`findings | views`) ·
[`--max-lines`](#max-lines-n) ·
[`--max-pages`](#max-pages-n) · [`--baseline`](#baseline-file) ·
[`--ignore-view-line`](#ignore-view-line-regex) ·
[`-f, --format`](#f-format-fmt) (`pretty | json | md`) ·
[`-o, --output`](#o-output-file) · [`-q, --quiet`](#q-quiet) ·
[`--verbose`](#verbose) · [`-h, --help`](#h-help).

### `show-report [dir]`

Open the [snapshot report](/packages/testing/snapshots#the-snapshot-report) of
your tests in the browser, and keep it current. The page redraws as tests write
new snapshots, so it follows a watch-mode run in another terminal without a
reload. The report's own `index.html` shows the run that wrote it; this shows
whatever the tests recorded last.

It runs no tests and launches no browser of its own. The snapshots come from
`@real-a11y-dev/testing/reporter` (Vitest) or `/reporter/jest` (Jest), and
`[dir]` is that reporter's output folder, `a11y-snapshots` by default. Before
the first run the default folder needn't exist: the page fills in when the tests
start recording. A folder you name has to exist.

The page's URL goes to stdout, and the command runs until you press <kbd>Ctrl</kbd>+<kbd>C</kbd>,
which exits `0`. The server is reachable from your own machine only: see
[The report server](#the-report-server).

```sh
real-a11y show-report
real-a11y show-report reports/a11y
real-a11y show-report --port 8080 --no-open
```

**Flags:** [Config](#config) · [`--port`](#port-n) · [`--no-open`](#no-open) ·
[`-q, --quiet`](#q-quiet) · [`--verbose`](#verbose) · [`-h, --help`](#h-help).

### `login <url> --save <file>`

Open a visible browser, log in by hand — MFA, SSO, and passkeys all work,
because a human is driving — then press **Enter** to save the session to a file
you can later pass to [`--storage-state`](#storage-state-file). Interactive by
construction: it needs a TTY and fails fast in CI. Forces headful; no
device/viewport emulation, format, or output flags. The saved file holds live
session tokens — keep it out of version control (the command warns if it isn't).

```sh
real-a11y login https://app.example.com --save auth.json
real-a11y audit https://app.example.com/dashboard --storage-state auth.json
```

**Flags:** [`--save`](#save-file) (required) · [`--wait-until`](#wait-until-state)
· [`--settle`](#settle-ms) · [`--timeout`](#timeout-ms) · [Config](#config) ·
[`--verbose`](#verbose) · [`-h, --help`](#h-help).

### `timeline <subcommand>`

Record what a keyboard and screen-reader user meets **between** commands on a
[`--session`](#session-name): where focus goes, what live regions announce, and
the clicks, keys and typing that caused it, in the order the page met them. Every other view reads one moment; this one
reads what happened between two.

```sh
real-a11y timeline start http://localhost:3000 --session s --root main
real-a11y click http://localhost:3000 --session s --role button --name "Delete draft"
real-a11y timeline stop --session s
```

```
focus     button "Delete draft"
click     button "Delete draft"
announce  status "Deleting…"
focus     (none)
focus     button "New draft"
announce  status "Draft deleted."
```

A `click` line names what the page received a click on, a `press` line a key
that types no text (`press     Escape`), and a `type` line the field typing went
into (`type      textbox "Search"`), never the characters. `click` moves focus at
the press, as a real click does, so its own `focus` line comes before its click.
Here the button removes itself, and `focus     (none)` is focus dropping to the page.
A `Space` or `Enter` typed into a field the recorder can't see prints nothing, except inside the closed shadow root of a custom element that takes focus and has a widget role (a `treeitem` hosting a rename field), where it prints: that shows where words and lines broke, never a word. [Lines for what the user did](/packages/testing/flow#lines-for-what-the-user-did) has the rules.

- **`start <url>`** — open the page on the session (or reuse it, as every
  session command does) and start recording. Prints nothing on stdout; the
  progress line on stderr names the stop command. [`--root`](#root-selector)
  scopes what is recorded: only what happens inside it.
- **`stop`** — stop recording and print one line per event. Takes no URL: it
  reads the session's page as it is, and never navigates it. With
  [`--format json`](#f-format-fmt), the envelope's page carries `timeline` (the
  lines), `events` (the same events as data), `navigated`, and `end`
  (`stopped`, `navigated`, `closed` or `detached`). As on every `--session` command, pass it
  the browser flags the session was started with (`--headful`,
  `--storage-state`, `--cdp`, `--chrome-path`).

A **focus** line names the focused element as a Tab stop prints it, with
`[hidden]` when assistive tech can't reach it; `(none)` means focus fell to the
page. An **announce** line is the text a live region gained: an element with
`aria-live`, or a `status`, `alert` or `log`. Its role is named, with
`{live=…}` when `aria-live` sets a politeness the role doesn't imply, and
`{inserted}` when the region was put on the page already holding its message
(`announce  status "Saved." {inserted}`, or `{live=polite, inserted}` with
both). Most screen readers don't announce such a region, so write the message
into one already on the page. It ends in `{revealed}` when the region came
into view holding its message, shown from `hidden`, `display: none`,
`visibility: hidden`, `inert` or `aria-hidden`, its own or a container's, as
a status hidden by `.message:empty { display: none }` is: keep the empty region
in the accessibility tree instead. An `alert`, announced on arrival, prints no
flag, nor does a region added to, or shown in, a live container already on the
page; under `--redact-input` the flag stays and the text is still withheld.
With `--format json` a flagged announce event carries `inserted: true` or
`revealed: true`, and so does an alert that arrived on its own: the event
states the fact, and only the line leaves it off for an alert. The rules are
`recordTimeline`'s:
[Recording what happened in between](/packages/testing/flow#recording-what-happened-in-between).
What one synchronous run of the page's code does is read once, so text set and
cleared in it prints nothing.

Like [`tabs`](#tabs-url), this is built from the **in-page DOM walk**, for the
same reason: that order exists only in the page. Chromium's accessibility tree
has no announcement event, and can't see where a focus move fell among the
page's own changes. So names come from this project's accessible-name
computation, and can differ from [`tree`](#tree-url)'s for the same element.
The recorder is injected into the page only while a timeline records. The
output carries no producer header. It records the page's own document: focus
moves and announcements inside an `<iframe>` aren't in it, nor are changes
inside a shadow root as they happen.

The CLI's own [`click`](#click-url-role-role) moves focus as a real user's
click does, at the press and before the click event: to the element, or to
its nearest focusable ancestor, and off whatever had focus when there is none.
So a timeline around it starts with a focus line for the button, then the
click line. A page that cancels `mousedown` keeps focus where it was, as it
does for a real click.

**A recording lives in the page's document.** A navigation ends it — a link the
click followed, a reload, a form post. `stop` then prints the lines from before
it, and a last line saying so:

```
focus     link "Next page"
(a navigation ended the recording: the page moved to http://localhost:3000/next, and the lines above came before it)
```

So does a page that removes or replaces the recorded root without a navigation (a
single-page app's route change remounting `<main>`, Turbo swapping `<body>`):
a recorder on the old element would hear nothing again, so `stop` prints the
lines from before it and a note naming the root, and JSON says
`end: "detached"`. A page that closes or crashes ends it too.

A recording also ends when its session stops or idles out
([`--session-idle-timeout`](#session-idle-timeout-ms)). Then there is nothing
to stop: `stop` on a session that isn't running exits `2` without launching a
browser. A `start` while an ended recording hasn't been read exits `2` and asks
for the `stop` first.

**Field values and redaction.** No line carries a field's value. With
[`--redact-input`](#redact-input) on `start`, a focused name or an announcement
that would carry text typed into a rich-text editor reads `"[redacted]"`. A
`stop` with `--redact-input` of a recording started without it prints nothing
and exits `2`, since strict mode can only be applied as the page records; the
recording is kept, for a `stop` without the flag. The config's
[`redact`](/packages/cli/configuration#redact) patterns apply to the lines and
to the JSON events alike: to names, descriptions, state values and announced
text, never to a role, and to the landed URL in the navigation note and the
JSON `url`. A `stop` whose report can't be written (an unwritable `--output`)
keeps the recording for a retry.

One recording per session: a second `start` before `stop` exits `2`, and so do
`stop` with nothing recording, a `--root` that matches nothing, and either
subcommand without `--session`.

**Flags:** [Browser & page](#browser-page) · [`--session`](#session-name)
(required) · [`--root`](#root-selector) (`start` only) · [Output](#output)
(`pretty | json`, on `stop`) · [Config](#config).

### `session <subcommand>`

Manage the long-lived browser daemons that invocations with
[`--session`](#session-name) reuse. This command never launches a browser
itself; it only talks to already-running daemons.

- **`list`** — print every session, its pid, status, current URL, and whether it
  is busy. Add [`--format json`](#f-format-fmt) for machine-readable output.
- **`stop <name>`** — stop one session by name and remove its session directory.
- **`stop-all`** — stop every session in `~/.real-a11y/sessions/`. By default a
  session that is locked by a concurrent invocation only prints a warning and
  exits `0`; pass `--strict` to exit `2` so CI cleanup can retry.

Session names are sanitized for filesystem use: non-alphanumeric characters
become underscores and the name is truncated to 64 characters. On Windows the
daemon listens on a named pipe with a random per-session name
(`\\.\pipe\real-a11y-<id>`; the id is stored in the session directory and is
independent of the auth token); everywhere else it uses a Unix domain socket
under `~/.real-a11y/sessions/<name>/`.

Stale pidfiles/sockets are reported as `stale` instead of `running`, and
`stop`/`stop-all` remove them.

```sh
real-a11y session list
real-a11y session list --format json
real-a11y session stop checkout
real-a11y session stop-all
real-a11y session stop-all --strict
```

**Flags:** [Config](#config) · [`-f, --format`](#f-format-fmt) (list only) ·
[`--output`](#o-output-file) (list only) · [`--strict`](#strict) (stop-all
only) · [`-q, --quiet`](#q-quiet) · [`--verbose`](#verbose) ·
[`-h, --help`](#h-help).

A flag passed to a subcommand it doesn't apply to is rejected with an error
naming the right one (e.g. `session stop x --format json` fails with
"--format applies to `session list`") rather than being silently ignored.

## Flags

Grouped and documented once. The **Commands** line above each entry names which
commands accept it. An explicit flag always wins over an `a11y.config.json`
default; see [Configure once](/packages/cli#configure-once).

### All flags at a glance

Throughout this table, **browser commands** is the eleven that drive a page:
[`audit`](#audit-url), [`inspect`](#inspect-url), [`tree`](#tree-url),
[`outline`](#outline-url), [`tabs`](#tabs-url), [`list`](#list-category-url),
[`interact`](#interact-url-step-step), [`click`](#click-url-role-role),
[`type`](#type-url-role-role-text-value), [`focus`](#focus-url-role-role),
[`snapshot`](#snapshot-url).

**[Browser & page](#browser-page)**

| Flag | Type / values | Default | Commands |
| --- | --- | --- | --- |
| [`--root`](#root-selector) | CSS selector | `body` | `audit`, `inspect`, `tree`, `outline`, `list`, `tabs`, `timeline start` <sup>†</sup> |
| [`--exclude`](#exclude-selector) | CSS selector (repeatable) | none | `audit`, `inspect`, `tree`, `outline`, `list`, `tabs`, the act commands <sup>‡</sup> |
| [`--device`](#device-name) | Playwright device name | none | browser commands |
| [`--viewport`](#viewport-wxh) | `WIDTHxHEIGHT` | none | browser commands |
| [`--locale`](#locale-tag) | BCP 47 language tag | the browser's | browser commands |
| [`--timezone-id`](#timezone-id-zone) | IANA time zone name | the machine's | browser commands |
| [`--wait-until`](#wait-until-state) | `load \| domcontentloaded \| networkidle \| commit` | `load` | browser commands · `login` |
| [`--settle`](#settle-ms) | ms | `0` | browser commands · `login` |
| [`--step-settle`](#step-settle-ms) | ms | `200` | the act commands |
| [`--timeout`](#timeout-ms) | ms | `30000` | browser commands · `login` |
| [`--headful`](#headful) | boolean | `false` | browser commands |
| [`--cdp`](#cdp-endpoint) | CDP endpoint URL | none | browser commands |
| [`--chrome-path`](#chrome-path-file) | path to a browser binary | none | browser commands |
| [`--allow-file`](#allow-file) | boolean | `false` | browser commands |
| [`--base-url`](#base-url-url) | http(s) URL | none | browser commands · `login` |
| [`--storage-state`](#storage-state-file) | path to a saved session | none | browser commands |
| [`--audit-origin`](#audit-origin-origin) | origin (repeatable) | the target's own | browser commands |
| [`--init-script`](#init-script-file) | path to a JavaScript file | none | browser commands |
| [`--session`](#session-name) | string | cwd hash | browser commands |
| [`--session-idle-timeout`](#session-idle-timeout-ms) | ms | `900000` | browser commands |
| [`--redact-input`](#redact-input) | boolean | `false` | browser commands |
| [`--include-generic`](#include-generic) | boolean | `false` | `inspect`, `tree`, `outline`, `tabs`, `list`, `snapshot` |

<sup>†</sup> The other browser commands reject `--root`, saying why, rather
than accepting and ignoring it: `snapshot` reads each page at its own
`rootSelector` from the config, and the act commands act on the whole page.
There is no producer flag: each command has exactly one correct producer, so
there is nothing to choose.

<sup>‡</sup> `snapshot` rejects `--exclude` the same way: what each page leaves
out comes from the config.

**[Output](#output)**

| Flag | Type / values | Default | Commands |
| --- | --- | --- | --- |
| [`-f, --format`](#f-format-fmt) | enum, per command | first value | browser commands · `diff` |
| [`-o, --output`](#o-output-file) | path | stdout | browser commands · `diff` |
| [`-q, --quiet`](#q-quiet) | boolean | `false` | browser commands · `diff` · `install` · `show-report` |
| [`--verbose`](#verbose) | boolean | `false` | all |
| [`-h, --help`](#h-help) | boolean | — | all |

**[Config](#config)**

| Flag | Type / values | Default | Commands |
| --- | --- | --- | --- |
| [`--config`](#config-file) | path to `a11y.config.json` | auto-discovered | all |
| [`--no-config`](#no-config) | boolean | `false` | all |

**[Gate](#gate)**

| Flag | Type / values | Default | Commands |
| --- | --- | --- | --- |
| [`--rules`](#rules-ids) | comma-separated rule ids | all rules | `audit`, `inspect`, `snapshot` |
| [`--fail-on`](#fail-on-level) | `error \| warning \| never` | `error` (`never` for `snapshot`) | `audit`, `inspect`, `snapshot`, `diff` |
| [`--no-annotate`](#no-annotate) | boolean | `false` | `audit`, `inspect` |

**Command-specific**

| Flag | Type / values | Default | Commands |
| --- | --- | --- | --- |
| [`--step`](#interact-url-step-step) | step string (repeatable, ordered) | — | `interact` (**required**) |
| [`--role`](#click-url-role-role) | ARIA role | — | `click`, `type`, `focus` (**required**) |
| [`--name`](#click-url-role-role) | accessible name; `""` = unlabeled | any name | `click`, `type`, `focus` |
| [`--nth`](#click-url-role-role) | positive integer, 1-based | — | `click`, `type`, `focus` |
| [`--text`](#type-url-role-role-text-value) | the value to enter | — | `type` (**required**; `click` / `focus` reject it) |
| [`--channel`](#channel-name) | `stable \| beta \| dev \| canary` | `stable` | `install` |
| [`--version`](#version-buildid) | exact Chrome build id | — | `install` |
| [`--force`](#force) | boolean | `false` | `install` |
| [`--save`](#save-file) | path | — | `login` (**required**) |
| [`--md`](#md) | boolean | `false` | `snapshot` |
| [`--values`](#values) | boolean | `false` | `snapshot` |
| [`--no-states`](#no-states) | boolean | `false` | `tree`, `tabs`, `inspect`, `snapshot` |
| [`--only`](#only-axis) | `findings \| views` | both | `snapshot`, `diff` |
| [`--baseline`](#baseline-file) | path | none | `snapshot`, `diff` |
| [`--update-baseline`](#update-baseline) | boolean | `false` | `snapshot` |
| [`--explain`](#explain) | boolean | `false` | `diff` |
| [`--ignore-view-line`](#ignore-view-line-regex) | regex (repeatable) | none | `diff` |
| [`--max-lines`](#max-lines-n) | integer | full | `diff` |
| [`--max-pages`](#max-pages-n) | integer | all | `diff` |
| [`--port`](#port-n) | integer, `0` to `65535` | `9324` | `show-report` |
| [`--no-open`](#no-open) | boolean | `false` | `show-report` |

## Browser & page

Control the browser that renders the page before extraction. Accepted by every
browser-driving command — [`audit`](#audit-url), [`inspect`](#inspect-url),
[`tree`](#tree-url), [`outline`](#outline-url), [`tabs`](#tabs-url),
[`list`](#list-category-url), [`interact`](#interact-url-step-step),
[`click`](#click-url-role-role), [`type`](#type-url-role-role-text-value),
[`focus`](#focus-url-role-role), [`snapshot`](#snapshot-url).
[`login`](#login-url-save-file) takes only the settling flags
([`--wait-until`](#wait-until-state), [`--settle`](#settle-ms),
[`--timeout`](#timeout-ms)) and forces headful.

### `--root <selector>`

- **Type:** CSS selector · **Default:** `body` · **Commands:**
  [`audit`](#audit-url), [`inspect`](#inspect-url), [`tree`](#tree-url),
  [`outline`](#outline-url), [`list`](#list-category-url),
  [`tabs`](#tabs-url), [`timeline start`](#timeline-subcommand)

Read one element and what it holds instead of the whole page.

```sh
real-a11y tree  http://localhost:3000 --root main
real-a11y audit http://localhost:3000 --root "#checkout"
real-a11y tabs  http://localhost:3000 --root "#app main"
real-a11y timeline start http://localhost:3000 --session s --root main
```

The selector is `document.querySelector`'s: the **first match in the page's own
document**, not inside an `<iframe>` or a shadow root. `body` (the default) is
the whole page. A selector that matches nothing, or is not valid CSS, is an
error (exit `2`, or a failed page in a multi-page `audit`), never an empty
result. The message names the selector as you gave it: `--root "#nope"` for
the flag, `rootSelector "#nope"` for one from a page list.

A selector that names the document's own `<body>` or `<html>` (`html`,
`:root`, `body.app`) reads the whole page, and is reported as that: no
`Root:` line, no `root` in JSON, and the whole page's
[identity](/packages/cli/configuration#urls), so its findings match a
baseline of the whole page.

**On `audit`, `inspect`, `tree`, `outline` and `list`** the page is read whole,
from Chromium's accessibility tree, and then cut at the element:

- **Every line is the whole tree's line.** A node inside the root has the role,
  name and states it has in an unscoped read, and a value the whole tree
  withholds stays withheld. The first line is the element's own row.
- **What is inside follows Chromium's tree, not the markup.** The controls
  Chromium draws for a `<video controls>`, each `<iframe>`'s document and a
  shadow host's content come with the root. What an element inside the root
  owns through `aria-owns` is in; what one outside it owns is out.
- **An element with no row of its own**, such as a bare `<div>`, prints what it
  holds from the left margin.
- **A root with nothing in the tree prints nothing, and the run says why.**
  An element hidden from assistive technology (`aria-hidden`,
  `display: none`), an inert one, one behind an open modal dialog, and an
  empty one (a mount point read before the app rendered) all read as an empty
  tree. That is the true answer, so the exit code is what it would be, and
  stderr carries `warning: --root "#app" has nothing in the accessibility tree
  (the element is empty, hidden, inert, or behind an open modal dialog), so
  nothing was read.` An audit over an empty root has nothing to judge, so it
  finds no issue and [skips](#audit-url) the missing-`<h1>` and
  missing-`<main>` checks like any root without them: treat the warning as
  the result.
- **The scope never widens.** An overlay mounted outside the root (a toast, a
  dialog portaled to `<body>`) is not in a scoped read. Behind an open modal
  dialog the scoped tree is empty, as Chromium's is: scope to the dialog to
  read it.
- **A page still changing can fail the read.** If the page replaces the element
  while it is being read, the read is made again, and after three tries it
  fails, saying so. Let the page settle first ([`--settle`](#settle-ms),
  [`--wait-until`](#wait-until-state)).
- **A scoped report says so.** `audit` prints `Root: main` above the page's
  findings, and `--format json` carries `root` on the page (absent for a read
  of the whole document). The CI outputs, which name a page on one line, put
  it beside the name: `Checkout (root: main)` in the workflow
  [annotations](#no-annotate) and the step summary. A finding inside a root
  has a different fingerprint
  from the same finding in a whole-page run, so a
  [baseline](#baseline-file) of one never accepts the other. The closing
  `tip:` of a scoped `audit` suggests `inspect` with the same `--root`.
- **A scoped audit can't say the page has no `<h1>` or `<main>`.** A root that
  holds neither prints two `Skipped: Not checked: …` lines instead of two
  findings: the page may well have both, outside the root. Everything else
  `heading-order` and `landmark-structure` check runs on what the root holds.
  Read the whole page to check for the two.
- **A rule that looks above an element finds nothing above the root.**
  `image-alt` leaves out an icon inside a named button, because the button's
  name is what a screen reader reads. Scope to the icon itself and the button
  is not in the read, so the icon is reported. Scope to the control, not to
  what is inside it.

**On `tabs` and `timeline start`**, which run in the page, the selector starts
the in-page walk at the element: the tab order inside it, or what a timeline
records.

A project-wide [`defaults.root`](/packages/cli/configuration#root) is the
default for every command above. With pages from the config, `audit` reads
each at its own [`urls[].rootSelector`](/packages/cli/configuration#urls)
first, then `defaults.root`; a typed `--root` overrides both for the run.

**Two kinds of command take no `--root`**, and reject a typed one (exit `2`)
with the reason. [`snapshot`](#snapshot-url) reads each page at its own
`rootSelector` instead: its artifact is keyed on each page's root, and one
selector across the set would re-key every page. The act commands
([`interact`](#interact-url-step-step), [`click`](#click-url-role-role),
[`type`](#type-url-role-role-text-value), [`focus`](#focus-url-role-role)) act
on the whole page.

### `--exclude <selector>`

- **Type:** CSS selector, repeatable · **Default:** none · **Commands:**
  [`audit`](#audit-url), [`inspect`](#inspect-url), [`tree`](#tree-url),
  [`outline`](#outline-url), [`list`](#list-category-url),
  [`tabs`](#tabs-url), [`interact`](#interact-url-step-step),
  [`click`](#click-url-role-role), [`type`](#type-url-role-role-text-value),
  [`focus`](#focus-url-role-role)

Read the page without the elements that match, or anything in them: a dev
overlay, a chat widget, a staging banner.

```sh
real-a11y outline http://localhost:3000 --exclude "#dev-overlay"
real-a11y audit   http://localhost:3000 --exclude "#dev-overlay" --exclude ".chat-widget"
```

```
Excluded: #dev-overlay (1 element)

h1 Orders
```

The selector is `document.querySelectorAll`'s: **every match in the page's own
document**, not inside an `<iframe>` or a shadow root. What a match holds goes
with it, an `<iframe>`'s document and a shadow host's content included. One that
is not valid CSS is an error (exit `2`, or a failed page in a multi-page
`audit`).

- **The output always says what went.** One `Excluded:` line per selector, with
  how many elements it matched, above a view, an act command's diff or a page's
  findings. `--format json` carries the same as `exclude` on the page, and the
  outputs that name a page on one line put it beside the name:
  `Checkout (excluded: #dev-overlay)`. A read asked to leave nothing out says
  nothing.
- **A selector that matches nothing is not an error.** It prints
  `(0 elements)`, so one list can serve pages that don't all have the widget,
  and a widget that was renamed shows up as a `0`.
- **The audit is still the page's.** Every check runs, the missing-`<h1>` and
  missing-`<main>` ones included, as if the element weren't there. That is the
  difference from [`--root`](#root-selector), which reads one element and can't
  speak for the page.
- **Names don't change.** A button named by `aria-labelledby` from an excluded
  element is still announced by that name, so it keeps it. So does a paragraph
  or a heading: exclude a `<span>` inside one and its text is still in the line
  that reads the whole.
- **`tabs` numbers the stops that are left**, with no gaps.
- **An open modal dialog still covers the page**, excluded or not: what is
  behind it stays out of the read, as it is for a screen reader.
- **With [`--root`](#root-selector)**, the root is cut first and the matches
  inside it are left out. A root that is itself inside an excluded element is
  an error.
- **An act command targets and diffs the page without the element.** A step
  aimed at a control inside it is refused with the reason (exit `2`), and what
  a click changed in there is not in the diff. A click on a row or a menu item
  goes to the first control inside it, as ever, but never to an excluded one.

A project-wide [`defaults.exclude`](/packages/cli/configuration#exclude) is the
default for every command above, and a route's own
[`urls[].exclude`](/packages/cli/configuration#urls) adds to it. A typed
`--exclude` replaces `defaults.exclude` for the run; the route's list still
applies.

[`snapshot`](#snapshot-url) takes no `--exclude`, and rejects a typed one (exit
`2`) with the reason: it leaves out what the config names, so two captures of
one config always leave out the same things.

This project's own panels, such as the
[React panel](/packages/react) or a mounted inspector, are left out of every
read without asking, and no line says so.

### `--device <name>`

- **Type:** Playwright device name · **Default:** none · **Commands:** audit,
  inspect, tree, outline, tabs, list, interact, click, type, focus, snapshot

Emulate a device — viewport, user agent, touch — to audit the mobile layout.
Can't be combined with [`--cdp`](#cdp-endpoint).

```sh
real-a11y audit http://localhost:3000 --device "iPhone 13"
```

### `--viewport <WxH>`

- **Type:** `WIDTHxHEIGHT` · **Default:** none · **Commands:** audit, inspect,
  tree, outline, tabs, list, interact, click, type, focus, snapshot

Explicit viewport size. Must match `^\d+x\d+$`, e.g. `1280x800`. Can't be
combined with [`--cdp`](#cdp-endpoint).

### `--locale <tag>`

- **Type:** BCP 47 language tag · **Default:** the browser's · **Commands:**
  audit, inspect, tree, outline, tabs, list, interact, click, type, focus,
  snapshot, timeline

The page's language, e.g. `fr-FR`. It sets `navigator.language`, the
`Accept-Language` header and the default of every `Intl` formatter, so dates,
numbers and text the page formats for its reader reach the tree as that
reader hears them. Chromium's own control names (a date field's "Day",
"Month", "Year") stay in the browser's language. A tag that isn't BCP 47 is
refused before the page opens. Can't be combined with [`--cdp`](#cdp-endpoint).

```sh
real-a11y tree http://localhost:3000/booking --locale fr-FR --timezone-id Asia/Tokyo
```

### `--timezone-id <zone>`

- **Type:** IANA time zone name · **Default:** the machine's · **Commands:**
  audit, inspect, tree, outline, tabs, list, interact, click, type, focus,
  snapshot, timeline

The page's time zone, e.g. `Asia/Tokyo`, so a time the page formats reads as it
does for a reader there rather than wherever the command runs. A name that isn't
an IANA time zone is refused before the page opens. Can't be combined with
[`--cdp`](#cdp-endpoint).

### `--wait-until <state>`

- **Type:** `load | domcontentloaded | networkidle | commit` · **Default:**
  `load` · **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot, login

The navigation lifecycle event to wait for before extracting. Use `networkidle`
for JS-heavy pages that keep fetching after `load`.

### `--settle <ms>`

- **Type:** integer ms · **Default:** `0` · **Max:** `30000` (clamped) ·
  **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot, login

Extra wait after the [`--wait-until`](#wait-until-state) state, for animations or
late hydration. Values above the max are clamped; a non-integer is an error.

```sh
real-a11y audit http://localhost:3000 --wait-until networkidle --settle 500
```

### `--step-settle <ms>`

- **Type:** integer ms · **Default:** `200` · **Max:** `30000` (clamped) ·
  **Commands:** interact, click, type, focus

How long to wait after each step before looking at the page again. A dispatch
returning is not the same as its effect having landed: a React state update
flushes on a later tick, a dialog mounts on the next frame. It gates the *next*
step's targeting as much as the final diff — a step that opens a menu has to
have opened it before the step that clicks an item can find that item.

```sh
real-a11y interact http://localhost:3000 --step-settle 600 \
  --step 'click button "Open menu"' \
  --step 'click menuitem "Settings"'
```

`0` opts out and reads immediately. Distinct from [`--settle`](#settle-ms),
which waits once after the initial page load; this one applies per step.

::: warning A wait, not a guarantee
Nothing can tell you a page is *about* to navigate. A reaction that lands later
than this still won't appear in the diff — raise it for a slow app rather than
reading "no changes" as proof that nothing happened.
:::

### `--timeout <ms>`

- **Type:** integer ms · **Default:** `30000` · **Min:** `1` · **Max:** `120000`
  (clamped) · **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot, login

Navigation timeout. Unlike Playwright, `0` is **not** accepted (no "wait
forever"); values above the max are clamped.

### `--headful`

- **Type:** boolean · **Default:** `false` (headless) · **Commands:** audit,
  inspect, tree, outline, tabs, list, interact, click, type, focus, snapshot

Show the browser window. Can't be combined with [`--cdp`](#cdp-endpoint).
[`login`](#login-url-save-file) is always headful.

### `--cdp <endpoint>`

- **Type:** CDP endpoint URL · **Default:** none · **Commands:** audit, inspect,
  tree, outline, tabs, list, interact, click, type, focus, snapshot

Attach to a running Chrome instead of launching one — the interactive way to
audit a login. Takes its remote-debugging address (`http://localhost:9222`) or
a browser WebSocket endpoint (`ws://` / `wss://`), which can be on another
machine; a remote endpoint is a credential — see
[A browser on another machine](/guide/authenticated-pages#a-browser-on-another-machine).
No emulation over CDP: can't be combined with
[`--headful`](#headful), [`--device`](#device-name),
[`--viewport`](#viewport-wxh), [`--locale`](#locale-tag),
[`--timezone-id`](#timezone-id-zone), [`--storage-state`](#storage-state-file),
or [`--chrome-path`](#chrome-path-file).

### `--chrome-path <file>`

- **Type:** path to a browser executable · **Default:** none · **Commands:**
  audit, inspect, tree, outline, tabs, list, interact, click, type, focus,
  snapshot

Launch this specific browser binary instead of Playwright's bundled Chromium.
Can't be combined with [`--cdp`](#cdp-endpoint) — an already-running browser is
the browser. Resolution order (shared with the MCP server's
`REAL_A11Y_CHROME_PATH`): `--chrome-path` (error if missing) >
`REAL_A11Y_CHROME_PATH` env (error if missing) > the [`install`](#install)
cache (silently skipped if absent) > Playwright's own bundled Chromium.

```sh
real-a11y audit http://localhost:3000 --chrome-path /usr/bin/google-chrome
```

### `--allow-file`

- **Type:** boolean · **Default:** `false` · **Commands:** audit, inspect, tree,
  outline, tabs, list, interact, click, type, focus, snapshot

Unlock `file:` targets that come from a config file, `A11Y_PAGES`, or the
`snapshot` command. A path or `file:` URL you type directly on the command line
is already allowed (you are the authority); `--allow-file` is the gate for
indirect sources so a PR or environment variable cannot silently point CI at a
local file.

### `--base-url <url>`

- **Type:** http(s) URL · **Default:** none · **Commands:** audit, inspect,
  tree, outline, tabs, list, interact, click, type, focus, snapshot, timeline,
  login

Resolve every target that has no scheme of its own against this URL, so one
config's page list runs against any server: a second checkout on another
port, a preview deploy, a CI job on a free port. The config key is
[`defaults.baseUrl`](/packages/cli/configuration#baseurl); a typed flag wins.

```sh
real-a11y snapshot --base-url http://localhost:4100 -o pr.json
real-a11y tree /orders --base-url http://localhost:4100
```

- It reaches every page source: a positional URL, an `A11Y_PAGES` entry, and a
  config [`urls`](/packages/cli/configuration#urls) entry.
- Resolution is the URL Standard's (`new URL(target, base)`), as in
  Playwright's `baseURL`. Against `http://host/app/`, `/orders` reads
  `http://host/orders` and `orders` reads `http://host/app/orders`.
- A target with a scheme (`https:`, `data:`, `file:`) is left alone.
- Without a base URL nothing changes: a target with no scheme is a local path.
  **With one, a target with no scheme is never a local path**: to open a local
  file in the same run, write it as a `file:` URL. Rather than read a page
  nobody meant, these are refused (exit `2`) with the fix:
  - a path you type that names an existing file (`real-a11y tree
    dist/index.html`), so a config's `defaults.baseUrl` can't turn it into a
    web request;
  - a bare domain (`www.example.com/pricing`, `about.html`): write
    `https://…` for a site, or `./about.html` or `/about.html` for a path
    under the base URL;
  - a Windows drive path (`C:\site\a.html`) or any path with a backslash,
    which an http base would read as a slash, or as another host.
- Anything but an absolute `http:` or `https:` URL is refused (exit `2`)
  before a browser launches.
- A page's `id` is its URL's path, so artifacts captured against two base URLs
  pair up in [`diff`](#diff-base-json-pr-json). Under
  [`--storage-state`](#storage-state-file), the allowed origin is the base
  URL's.
- `diff` opens no page and rejects the flag.

### `--storage-state <file>`

- **Type:** path to a saved session · **Default:** none · **Commands:** audit,
  inspect, tree, outline, tabs, list, interact, click, type, focus, snapshot

Audit as a logged-in user, using a session file written by
[`login`](#login-url-save-file). Can't be combined with [`--cdp`](#cdp-endpoint).
On `audit` and `snapshot`, a typed `--storage-state` also overrides a config
page's own [`storageState`](/packages/cli/configuration#urls) for that run.
See [Authenticated pages](/guide/authenticated-pages).

```sh
real-a11y login https://app.example.com --save auth.json
real-a11y audit https://app.example.com/dashboard --storage-state auth.json
```

### `--init-script <file>`

- **Type:** path to a JavaScript file · **Default:** none · **Commands:** audit,
  inspect, tree, outline, tabs, list, timeline, interact, click, type, focus,
  snapshot

Run your own script in the page before any of the page's scripts, on every
load of the tab the command opens, including a page a step navigates to. Use it
to put the app in the state your tests run in when that state can't come from
a saved session: a `sessionStorage` key a dev-only mock layer reads, say, which
[`--storage-state`](#storage-state-file) can't carry.

```sh
real-a11y audit http://localhost:3000/orders --init-script a11y/hide-dev-overlay.js
```

```js
// a11y/hide-dev-overlay.js
window.sessionStorage.setItem("mocks:overlay-hidden", "true");
```

- **It has to run to its end.** A file that's missing or doesn't parse fails
  the run before a browser starts (exit `2`). A script that throws in the
  page's top frame leaves the page in its default state, so the page isn't
  read: the command exits `2` naming the script and the error. A throw in an
  iframe only (no `sessionStorage` in a sandboxed frame, say) doesn't count.
  The check runs on the page the command opens; a page a step navigates to
  runs the script again, but a throw there isn't caught.
- **Each script runs in its own function scope.** Leave anything for the page
  on `window` or in storage; a top-level `var` or `const` doesn't become a
  global.
- **Tab, not browser.** The script is added to the one tab the command opens,
  so under [`--cdp`](#cdp-endpoint) none of your other tabs run it. Beside
  `--cdp` only a typed `--init-script` runs: a config's `defaults.initScript`
  is dropped with a warning, and a page's own `initScript` is refused (exit
  `2`), so a committed config can't run a script in your own signed-in
  browser.
- **On `audit` and `snapshot`**, it's the run's script: a config page's own
  [`initScript`](/packages/cli/configuration#urls) runs after it, and a page's
  `initScript: null` leaves out `defaults.initScript`, not a typed flag.
- **With [`--session`](#session-name)**, the script is part of the session's
  identity: a later command that brings another script, or another version of
  it, is refused until you stop the session.

The script runs with the same trust as the command that names it, in pages
you audit: only point it at a file you wrote.

### `--audit-origin <origin>`

- **Type:** origin (repeatable) · **Default:** the target's own origin ·
  **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot

An extra origin allowed under [`--storage-state`](#storage-state-file). Origin
pinning stops a redirect from routing extraction to an unintended,
cookie-matching origin. Repeat for each additional origin; must parse as a URL.
The pin covers the page's `<iframe>`s too: a frame whose document comes from an
origin outside it isn't read, and its row stays empty. A `srcdoc`,
`about:blank` or `data:` frame holds the page's own markup and is read. Allow
the frame's origin to include it.

```sh
real-a11y audit https://app.example.com --storage-state auth.json \
  --audit-origin https://accounts.example.com
```

### `--session <name>`

- **Type:** string · **Default:** stable hash of the current working directory ·
  **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot

Reuse a long-lived browser session across invocations. The first `--session`
run spawns a daemon process that keeps the page open; later runs with the same
name connect to it and act on the same live page. Omit `--session` to keep the
one-shot default. See [`a11y.config.json`](#config) `session` for a project-wide
name.

The browser identity and working directory are frozen for the life of the
session: `--headful`, `--cdp`, `--chrome-path`, `--storage-state`, the resolved
proxy environment, and the directory the first run was started from must stay the
same across runs. If you change any of them, `session stop <name>` first;
otherwise the run is rejected with a "different browser flags" or "different
working directory" error. `--allow-file` is a per-run gate for config-sourced
`file://` targets; direct paths typed on the command line are always allowed,
so it does not need to stay the same across runs.

```sh
real-a11y tree https://app.example.com --session checkout
real-a11y click https://app.example.com --session checkout --role button --name "Apply"
```

Commands that read the page (`audit`, `inspect`, `tree`, `outline`, `snapshot`,
`tabs`, `list`) observe the **live DOM** at the moment they run. If you `click` or
`type` first, a later `snapshot`/`audit` in the same session captures the
post-interaction state. Capture baselines in a fresh session or before any act
commands to avoid session-contaminated diffs.

### `--session-idle-timeout <ms>`

- **Type:** ms · **Default:** `900000` (15 minutes) · **Commands:** audit,
  inspect, tree, outline, tabs, list, interact, click, type, focus, snapshot

How long a daemon for this session stays alive with no commands. The timer resets
after every completed run; when it expires the daemon exits and its socket/pidfile
are removed. The value must be a positive number of milliseconds, is clamped to a
minimum of 1 s, and is capped at one hour to prevent a typo from leaving a daemon
alive indefinitely. `0` is not accepted.

```sh
real-a11y tree https://app.example.com --session checkout --session-idle-timeout 600000
```

### `--redact-input`

- **Type:** boolean · **Default:** `false` · **Config:**
  [`defaults.redactInput`](/packages/cli/configuration#redactinput) ·
  **Commands:** audit, inspect, tree, outline, tabs, list, interact, click,
  type, focus, snapshot

The strict mode: withhold **every** field value — not only the sensitive ones —
and all rich-text editor content. By default a field prints what it holds, the
way a screen reader announces it, and only a password, one-time code or payment
field reads `[redacted]`; see [`tree`](#tree-url).

Under `--redact-input` no field prints a value, in any view or format, and the
[`interact`](#interact-url-step-step) diff never reports one. Inside a
`contenteditable` region or a `designMode` document, a name Chromium computed
from the typed text reads `[redacted]` and a text-only node reads unnamed; a
link or image there loses its `href` / `src`, and a locator anchors on an id
outside the editor. Outside an editor, a name Chromium builds from what any
field holds reads `[redacted]` too — a cell around a filled input or a chosen
`<select>` option, a checkbox whose `<label>` wraps another field, a region
labelled by an editable heading — and no `<select>` option says it is the
selected one. [`tabs`](#tabs-url) is the in-page walk, built in the page
rather than from Chromium's tree, and the strict mode reaches it there: no
stop prints a value, and a stop whose name would carry what was typed into an
editor reads `[redacted]` whole, as in `tree`. A link typed into an editor is
not a Tab stop, so it never appears there; a `contenteditable="false"` island
such as a mention chip is one, and keeps its name.

Use it when output goes somewhere field contents must not: a shared CI log, a
ticket, a page whose plain text fields hold secrets the markup doesn't mark
(an "API key" box with no `autocomplete`). It is per run, not per
[`--session`](#session-name): a reused browser never carries it from one
invocation into the next.

```sh
real-a11y tree https://app.example.com/compose --redact-input
real-a11y interact https://app.example.com --redact-input --step 'type textbox "Message" = hello'
```

### `--strict`

- **Type:** boolean · **Default:** `false` · **Commands:** `session stop-all`

When `session stop-all` cannot stop a session because another invocation is
holding its lock, `--strict` makes the command exit `2` instead of `0`. The
default is forgiving so concurrent races do not fail an ad-hoc cleanup, but CI
pipelines that must guarantee no background browsers remain can use `--strict`
to detect the condition and retry. `session list` and `session stop` reject it.

```sh
real-a11y session stop-all --strict
```

## Output

Format and destination. `-o` / a pipe never suppresses progress — that always
stays on stderr.

### `-f, --format <fmt>`

- **Type:** enum (per command) · **Default:** first value below · **Commands:**
  audit, inspect, tree, outline, tabs, list, interact, click, type, focus,
  snapshot, diff

Never auto-switched — piping only drops color. Allowed values depend on the
command:

| Command | Values | Default |
| --- | --- | --- |
| audit, inspect, tree, outline, tabs, list | `pretty` \| `json` | `pretty` |
| diff | `pretty` \| `json` \| `md` | `pretty` |
| snapshot | `json` \| `md` \| `sarif` \| `junit` \| `jsonl` | `json` |

`sarif` requires [`--config`](#config-file) (results anchor to repo file paths).

### `-o, --output <file>`

- **Type:** path · **Default:** stdout · **Commands:** audit, inspect, tree,
  outline, tabs, list, interact, click, type, focus, snapshot, diff

Write the report to a file (progress stays on stderr). A typo'd path fails before
the browser launches, not after. For [`snapshot`](#snapshot-url), `A11Y_SNAPSHOT_OUT`
is the fallback when this is omitted. [`--update-baseline`](#update-baseline)
writes no report and rejects `-o`: choose the baseline's path with
[`--baseline`](#baseline-file).

### `-q, --quiet`

- **Type:** boolean · **Default:** `false` · **Commands:** install, audit,
  inspect, tree, outline, tabs, list, interact, click, type, focus, snapshot,
  diff

Suppress **progress** lines on stderr — `auditing <url> …`, per-page timings.
[`install`](#install) still prints the resolved executable path on stdout.

It does not silence [`--verbose`](#verbose) diagnostics, which answer "what is
this run using?" rather than "how far along is it". `-q --verbose` is a useful
pair, not a contradiction: it drops the per-page noise and keeps the facts.

### `--verbose`

- **Type:** boolean · **Default:** `false` · **Commands:** all

Extra diagnostics on stderr: which config was found (below), which browser
binary was resolved and where it came from (below), the browser cache directory
on [`install`](#install), and per-page timings.

Only the timings are progress, so only they are suppressed by
[`-q`](#q-quiet) — the rest describe the run's inputs and survive it. That is
the point: `-q` is for CI logs you don't want narrated, and a diagnostic you
asked for by name shouldn't vanish because the same job also asked for quiet.

One line of it is worth knowing about before you need it — where the config came
from, printed before anything depends on it:

```
config: /work/app/a11y.config.json (auto-discovered)
config: skipped (--no-config); built-in defaults only
config: none found — looked for /work/app/nested/a11y.config.json
  auto-discovery checks the directory you run from and does not walk upward, so a
  config in a parent directory is not picked up. Pass --config <file> to name one.
```

The last one is the case that costs people time: the config is real, just not in
the directory the command ran from, and every default silently reverts to its
built-in. The path is absolute on purpose — a relative one tells you nothing you
didn't already assume.

The other is the browser, printed before it launches, so it is still there when
the launch fails. A command that starts a browser prints exactly one of these
(on a [`--session`](#session-name), the command that starts it):

```
browser: /opt/chrome/chrome (from --chrome-path)
browser: /opt/chrome/chrome (from REAL_A11Y_CHROME_PATH)
browser: ~/.cache/real-a11y/chrome/linux-151.0.7922.47/chrome-linux64/chrome (Chrome for Testing, from real-a11y install)
browser: Playwright 1.63.0's own Chromium headless shell (no real-a11y install in ~/.cache/real-a11y)
browser: ~/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome (Playwright 1.63.0's own Chromium; no real-a11y install in ~/.cache/real-a11y)
browser: the one already running, attached over --cdp (no binary chosen)
```

The fourth and fifth are the ones to read when a launch fails with "Executable
doesn't exist": nothing was installed in the cache named there, so Playwright
launched its own browser, and that browser's revision is fixed by the
Playwright version. Headless, Playwright starts its separate headless shell and
doesn't say where that is, so the line names the version and no path. With
[`--headful`](#headful) it names the full Chromium's path, downloaded or not.
`real-a11y install` sidesteps the question either way. The paths are printed
absolute; `~` here only shortens them. The `--cdp` line names no endpoint,
since one can carry credentials.

### `-h, --help`

- **Type:** boolean · **Commands:** all

Print that command's usage and flags, then exit `0`. `real-a11y --help` with no
command prints the command list.

## Config

An `a11y.config.json` seeds any flag you don't pass — the Jest/ESLint model.
Accepted by **every** command.

### `--config <file>`

- **Type:** path · **Default:** auto-discovered `a11y.config.json` in cwd ·
  **Commands:** all

Point at a config elsewhere. Its `defaults` block seeds unset flags; its `urls`
list is the page set for [`audit`](#audit-url) and [`snapshot`](#snapshot-url)
(`diff` reads two snapshot files, so it only takes `defaults` from the config).
The config is strict and fail-closed — a typo'd key is a hard error, so a
mistake can't silently un-gate CI. See
[Configure once](/packages/cli#configure-once).

### `--no-config`

- **Type:** boolean · **Default:** `false` · **Commands:** all

Ignore an auto-discovered config for this run.

## Gate

Which rules run, and what fails the build.

### `--rules <ids>`

- **Type:** comma-separated ids · **Default:** all seven · **Commands:** audit,
  inspect, snapshot

Run only a subset of the rules. Valid ids: `no-unlabeled-interactive`,
`label-title-only`, `image-alt`, `heading-order`, `dialog-labeled`,
`landmark-structure`, `unique-interactive-names`. An unknown id is a hard
error.

```sh
real-a11y audit http://localhost:3000 --rules no-unlabeled-interactive,image-alt
```

### `--fail-on <level>`

- **Type:** `error | warning | never` · **Default:** `error` (audit, inspect,
  diff) · `never` (snapshot) · **Commands:** audit, inspect, snapshot, diff

The gate threshold. `error` exits `1` on any error; `warning` also fails on
warnings; `never` never fails the build (it still reports). For
[`diff`](#diff-base-json-pr-json), only **NEW** findings at or above the
threshold gate — drift and fixes never fail.

### `--no-annotate`

- **Type:** boolean · **Default:** annotate on · **Commands:** audit, inspect

Skip the GitHub Actions `::error` annotations and job-summary report that
[`audit`](#audit-url) and [`inspect`](#inspect-url) emit when running under
Actions.

## Command-specific

Flags that belong to a single command (or a small set).

### `--channel <name>`

- **Type:** `stable | beta | dev | canary` · **Default:** `stable` ·
  **Commands:** install

Which Chrome for Testing release channel to track. Re-resolves the channel's
current build over the network; skips the download if it's unchanged from
what's already installed. Mutually exclusive with [`--version`](#version-buildid).

### `--version <buildId>`

- **Type:** an exact Chrome build, e.g. `131.0.6778.87` · **Default:** none ·
  **Commands:** install

Pin an exact Chrome for Testing build instead of tracking a channel. Skips the
version-resolution network call entirely — the download URL is deterministic
— so this is the escape hatch when the Chrome for Testing version endpoint is
unreachable. Mutually exclusive with [`--channel`](#channel-name).

### `--force`

- **Type:** boolean · **Default:** `false` · **Commands:** install

Reinstall even if the target build is already cached.

### `--include-generic`

- **Type:** boolean · **Default:** `false` · **Honored by:**
  [`tree`](#tree-url), [`inspect`](#inspect-url)

Include generic container nodes (untyped `div`/`span` wrappers) in the semantic
tree, which are collapsed away by default. That includes a `<div>` of text,
named from its own text: `generic "A window splitter is a moveable
separator."`. Only the commands that print a full
tree honor it. [`snapshot`](#snapshot-url), [`outline`](#outline-url),
[`tabs`](#tabs-url), and [`list`](#list-category-url) accept the flag but ignore
it — snapshot's artifact tree always collapses generics.

### `--values`

- **Type:** boolean · **Default:** `false` · **Config:**
  [`defaults.values`](/packages/cli/configuration#values) · **Commands:**
  snapshot

Put field values into the artifact's tree view — `textbox "Email" =
"jane@example.com"`, a sensitive field as `"[redacted]"` — and record
`meta.values: true` (a findings-only `--only findings` artifact keeps no tree,
so it records no `meta.values`, nor `meta.states`). Off by default because an artifact is a **persisted**
output: it is committed, uploaded as a CI artifact and posted into PR comments,
so what users typed stays out of it unless you ask. The live views
([`tree`](#tree-url), [`tabs`](#tabs-url), [`list`](#list-category-url),
[`inspect`](#inspect-url), the [`interact`](#interact-url-step-step) diff) always
show values; [`--redact-input`](#redact-input) overrides both.

Capture both sides of a [`diff`](#diff-base-json-pr-json) the same way: an
artifact with values against one without reads every filled field as changed,
and `diff` warns when it sees that.

### `--no-states`

- **Type:** boolean · **Default:** `false` (blocks print) · **Config:**
  [`defaults.states`](/packages/cli/configuration#states) (as `states: false`) ·
  **Commands:** tree, tabs, inspect, snapshot

Leave out each node's `{…}` states block, printing `checkbox "Subscribe"`
where the default prints `checkbox "Subscribe" {checked=false}`. The result is
byte for byte what these commands printed before the block existed, so a
`generic` the tree keeps only for its state, such as a `<details>` summary, is
folded away again with its subtree one level up. Use it to keep comparing
against tree text captured then, or to keep output to role and name.

On [`snapshot`](#snapshot-url) it also leaves out `meta.states`, so a
[`diff`](#diff-base-json-pr-json) can tell an artifact without blocks from one
with them, and warns when the two sides differ.

### `--md`

- **Type:** boolean · **Default:** `false` · **Commands:** snapshot

Shorthand for [`--format md`](#f-format-fmt) — a human-readable report instead of
the JSON artifact. Conflicts with an explicit non-`md` `--format`.

### `--baseline <file>`

- **Type:** path · **Default:** none · **Commands:** snapshot, diff

Suppress findings this baseline accepts: they stay in the report (marked
`"suppressed": true`) but drop out of the [`--fail-on`](#fail-on-level) count
(and SARIF). Identity-matched, not string-matched. See
[Adopt the gate on existing debt](/packages/cli#adopt-the-gate-on-existing-debt).

### `--update-baseline`

- **Type:** boolean · **Default:** `false` · **Commands:** snapshot

Rewrite the baseline from the current findings, then **stop** — it writes the
baseline file and never gates. The file is [`--baseline`](#baseline-file)'s
path, else the config's `defaults.baseline` (relative to the config file), else
`.a11y-baseline.json` in the working directory. Prints
`baseline <absolute path>: +N new, -N stale` on stderr and carries forward
`note` fields on entries that still match.

It writes no report, so [`-o`](#o-output-file) is rejected (exit `2`) with a
pointer to `--baseline`. `A11Y_SNAPSHOT_OUT` only gets a warning, since it is
often set once for a whole CI job. For the same reason
[`--format`](#f-format-fmt), [`--md`](#md) and [`--only`](#only-axis), which shape a
report, are rejected too (exit `2`), before the browser opens. A config's
`defaults.format` isn't applied to an `--update-baseline` run, so it never
trips this.

A run in which a page could not be read writes nothing. It exits `2` and names
each page and why: `--update-baseline wrote nothing: 1 of 4 pages could not be
read, and a baseline rebuilt without it would drop every finding accepted
there, notes included`. A baseline is rebuilt from what the run found, so a
page that failed to open, or whose [`rootSelector`](/packages/cli/configuration#urls)
no longer matches an element, would lose its entries otherwise. Fix what
failed, or take the page out of the run, and update again.

```sh
real-a11y snapshot --config a11y.config.json --update-baseline
```

### `--explain`

- **Type:** boolean · **Default:** `false` · **Commands:** diff

Add a plain-language summary of structural changes ("Heading level changed:
h2 → h3", "Keyboard tab stop removed …") to the neutral diff. Opt-in because the
statements are an interpretive layer; the default never makes a claim the diff
can't back up. Advisory only — it never affects the exit code.

This includes a **`Focused element changed: … → …`** statement when the element
focused at capture time differs between the two snapshots (a moved autofocus
target, or focus that appeared or vanished). Because focus isn't structure, it's
excluded from the structural diff — a page where _only_ focus moved shows no
add/remove churn, just this one statement.

A **live region** gets its own statement when it appears, goes away or changes
its text: `Status message added: "Order placed."`, `Alert removed: "Payment
failed."`, `Status message changed: (no text on its line) → "Order placed."`.
These are the roles that are live regions by default (`alert`, `status` — which
`<output>` maps to — `log`, `timer`, `marquee`); a tree line carries no
`aria-live` value, so a region of another role made live with `aria-live`
stays in the rollup. The quoted text is the string on the region's own line
(`text` in JSON, `from`/`to` for a change), which isn't always an accessible
name: Chromium leaves these roles unnamed unless the author names them, and the
line shows the text beneath. A region whose text sits on child lines (a `log`'s
entries, an `alert` holding a list) reads `(no text on its line)`, and a line
added _inside_ a region stays in the rollup, because the diff has no position to
tie it to one region without guessing. A region "changed" only when it is the
one region of its role whose line changed on each side; otherwise each side is
listed. A field value that `--values` prints on the line
(`status = "3"`) is not part of the text on a snapshot taken with values (on one
taken without, a trailing `" = "…` can only be text), and a region whose value
alone changed stays in the rollup. A region whose `{…}` states changed along
with its text gets a state statement too. The statement says what differs between the two captures, not that
anything was announced: a snapshot can't tell, and the timeline is what records
announcements.

Under [`--only findings`](#only-axis) the statements are inert — the filter
removes the structure axis they summarize (same as `--max-lines`), so a config
default of `explain: true` never conflicts with an explicit filter.

### `--only <axis>`

- **Type:** `findings | views` · **Default:** the full two-axis report ·
  **Commands:** diff, snapshot

Report just one axis: `--only findings` (the accessibility problems) or
`--only views` (the tree/outline/tab-order structure). An **output filter** —
the exit gate is computed from the full findings either way, so a filtered CI
run can exit non-zero while showing only structure. What explains a gating
exit: on `diff`, the always-present one-line findings summary; on `snapshot`,
a stderr note (`real-a11y: gate: …`) — the views-only report itself stays a
pure structure export with no findings content at all.

An enum on purpose: contradictory states are unrepresentable, and a config
default (`"defaults": { "only": "findings" }`) is overridable from the command
line by passing the other value.

- **diff** — `--only findings` hides the view hunks; view-axis modifiers
  (`--explain`, `--max-lines`, `--ignore-view-line`) become inert. `--only
  views` hides per-finding entries; composes with [`--explain`](#explain). In
  `--format json` the filtered axis's arrays are omitted (`views`/`structural`
  vs `new`/`changed`/`removed`); the summary and per-page `structuralDiff`
  boolean always ship.
- **snapshot** — shapes the **`--format md` report**, or writes a **partial
  `--format json` artifact**: the filtered axis is stripped and `meta.only`
  records the capture mode. A partial artifact is a machine export (smaller
  payload, custom tooling), **not a diffable snapshot** — `diff` rejects it
  outright, because an empty-because-filtered axis is indistinguishable from
  empty-because-clean and would read as everything-new or all-removed.
  `sarif`/`junit`/`jsonl` are findings-shaped by construction and reject the
  flag.

```sh
real-a11y diff base.json pr.json --only findings
real-a11y diff base.json pr.json --only views --explain
real-a11y snapshot https://example.com --md --only views -o views.md
real-a11y snapshot https://example.com --only views -o views.json   # partial artifact (meta.only: "views")
```

### `--ignore-view-line <regex>`

- **Type:** JS regex (repeatable) · **Default:** none · **Commands:** diff

Drop view lines matching the pattern before diffing — for generated content that
differs on every build (a "last updated" timestamp, a build hash) and would
otherwise read as drift on every page. Each value must be a valid `RegExp`.
A tree or tab line that ends in a `{…}` states block is also dropped when the
pattern matches it without the block, so a pattern written for `time "…"` keeps
working once lines carry states. A pattern that names the block matches only the
lines that carry it.

```sh
real-a11y diff base.json pr.json --ignore-view-line '^time "'
```

### `--max-lines <n>`

- **Type:** positive integer · **Default:** full · **Commands:** diff

Cap the structural diff to _n_ lines per page, then `… N more`. For CI comments —
run once uncapped to a log and once capped to the comment.

### `--max-pages <n>`

- **Type:** positive integer · **Default:** all · **Commands:** diff

Detail at most _n_ changed pages, then list the rest by name. For CI comments.

```sh
real-a11y diff base.json pr.json --explain --max-pages 5 --max-lines 20 -o comment.md
```

### `--save <file>`

- **Type:** path · **Default:** none (**required**) · **Commands:** login

Where [`login`](#login-url-save-file) writes the captured session. Written
`0o600` (POSIX); the command warns if the path sits un-gitignored inside a repo.
Session storage isn't captured — apps that keep auth there need
[`--cdp`](#cdp-endpoint) instead.

```sh
real-a11y login https://app.example.com --save auth.json
```

### `--port <n>`

- **Type:** integer, `0` to `65535` · **Default:** `9324` ·
  **Commands:** show-report

The port the report's page is served on. `0` takes any free port. With no
`--port`, a taken `9324` falls back to any free port; a port you ask for that is
taken is an error.

### `--no-open`

- **Type:** boolean · **Default:** `false` · **Commands:** show-report

Don't open the page in your default browser. The URL is printed either way, and
the browser never opens when the `CI` environment variable is set.

## Security posture

`real-a11y` is designed to be run in CI and on shared workstations. The daemon
feature makes the trust boundary explicit:

### Socket and process isolation

- **Unix domain sockets** live under `~/.real-a11y/sessions/<name>/daemon.sock`,
  in a per-session directory created `0o700`. The socket file is created with
  `0o600` permissions, so only the owning user can connect — the kernel refuses
  other users at `connect()`, the same property a peer-credential
  (`SO_PEERCRED`) check would assert.
- **Windows** uses a named pipe at `\\.\pipe\real-a11y-<id>`, where the id is
  random, stored in the per-user session directory, and independent of the
  per-session 256-bit auth token — pipe names are enumerable by every local
  process, so a name derived from the token would publish a hash of the
  secret. The real protection is the token, which lives inside the per-user
  session directory and is required for every RPC `auth` message. Node does not expose a
  way to set a restrictive pipe DACL, and `chmod` has no effect on Windows, so
  the CLI sets an explicit token-file ACL (via `icacls`) granting only the
  current user full control. This is fail-closed: if `icacls` is unavailable
  or the ACL cannot be applied, the session refuses to start — on the CLI
  side before spawning and again in the daemon before it reads the token —
  rather than leave the token relying on the profile directory's inherited
  ACL. Do not use
  `--session` with [`--storage-state`](#storage-state-file) on shared Windows
  machines, and keep `~/.real-a11y/sessions` inside a profile directory that is
  not readable by other users.
- A **pidfile** (`daemon.pid`) records the daemon PID and version. A stale
  pidfile (daemon gone) or an incompatible daemon version is replaced on the next
  `--session` run, so a CLI upgrade does not silently talk to an old protocol.
- Daemons exit automatically after the
  [`--session-idle-timeout`](#session-idle-timeout-ms) elapses (default 15
  minutes). `real-a11y session stop` and `real-a11y session stop-all` terminate
  them immediately and remove the session directory.
- **The RPC trust boundary is the token, not the request contents.** Any
  process that can read the per-session token file is the same OS user, and a
  request is treated exactly like that user running the CLI one-shot: it
  carries the caller's working directory, from which `a11y.config.json`, page
  lists, and relative `--output` paths resolve. The daemon grants nothing the
  caller could not already do directly; the working directory is pinned to the
  session's first run, so an existing session cannot be pointed at a different
  project directory.

### Authenticated state

- The daemon keeps the same browser context for the life of the session. If you
  started it with [`--storage-state`](#storage-state-file), that context carries
  the saved cookies and local storage for every subsequent command with the same
  `--session` name. Stop the session when you're done.
- `--storage-state` is not allowed together with `--cdp` — CDP attaches to a
  browser you already own, whose session lifecycle is outside `real-a11y`'s
  control.

### Origin pinning and the `file://` gate

- By default a target is only allowed to redirect within its own origin.
  [`--audit-origin`](#audit-origin-origin) adds extra allowed origins; redirects
  outside the allowed set are refused.
- `file://` targets you type directly on the command line are always allowed
  (the shell user is the authority). [`--allow-file`](#allow-file) gates
  `file://` targets from indirect sources — `a11y.config.json`, `A11Y_PAGES`,
  and `snapshot` positionals — so a committed file or environment variable
  cannot silently point CI at a local file. It is a per-run flag: the gate does
  not persist across `--session` runs.
- With `--session`, the browser context is reused across runs. The allowed
  origins are pinned to the first run in that session; later runs can request
  a subset of those origins. To target a new origin, stop the session and start
  a new one.
- The per-run origin pin is re-applied on every command, including the
  reused-page fast path, so a command cannot silently read from a page the
  previous run redirected to outside the allowed set.

### Field values

- The live views print what each field holds, as a screen reader announces it.
  Only a field whose markup marks it secret — `type="password"`, or a
  credential or payment `autocomplete` token — is withheld, and it reads
  `[redacted]`: never its text, never its length. The classification happens
  before a value leaves the tree builder.
- Persisted outputs — `snapshot` artifacts and everything `diff` builds from
  them — carry no values unless a run passes [`--values`](#values).
- The text given to `type` / an `interact` step is never echoed, on success or
  failure; the step prints as `= ‹hidden›`.
- A secret in a field its markup doesn't mark (a plain text "API key" box) is
  shown like any other value. Mark it up (`autocomplete="off"` does **not** —
  use `type="password"` or the right `autocomplete` token, which password
  managers read too), or run with [`--redact-input`](#redact-input).

### Redaction

- `a11y.config.json` [`redact`](/packages/cli/configuration#redact) patterns are applied to URLs and text
  before anything is written or printed — snapshots, diffs, reports, and stdout.
- This is especially important with `--session`, because a long-lived page may
  contain tokens, PII, or signed URLs in query parameters **or in the fragment**
  (an OAuth implicit-flow redirect lands there). Redact them at the
  source so they never reach the daemon log or a committed artifact.

### The report server

- [`show-report`](#show-report-dir) listens on `127.0.0.1` only, and answers only
  requests addressed to `127.0.0.1` or `localhost`, so another site can't reach it
  through your browser by pointing its own domain at your machine.
- It serves a fixed list of paths. Nothing in a URL names a file, and it follows no
  link out of the records folder.
- It has no login. While it runs, anything on the machine that can connect to
  `127.0.0.1` can read the records, including another user signed in to the same
  machine or CI runner. On a shared machine, stop it when you're done.

### Daemon log

- Each session writes diagnostics to `~/.real-a11y/sessions/<name>/daemon.log`.
  It may contain URLs and command names; it is owned by the same user and is
  removed when the session is stopped.
