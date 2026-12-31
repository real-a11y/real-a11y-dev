# @real-a11y-dev/cli

Audit **what a screen reader hears**, from your shell. `real-a11y` prints the
semantic accessibility tree — not a WCAG rule dump — and gates CI on
screen-reader-fidelity findings, with exit codes, machine formats, and GitHub
annotations built in.

Requires **Node.js 22.12+** (`real-a11y install` downloads Chrome through
`@puppeteer/browsers`, which needs it) and, for anything that opens a real
page, the optional `playwright` peer.

```sh
npm i -D @real-a11y-dev/cli@beta playwright
npx real-a11y install   # downloads Chrome for Testing, first time only

# See a page the way assistive tech does — no test file, no config:
npx real-a11y tree https://example.com
```

```
document
  heading "Example Domain" (level 1)
  paragraph "This domain is for use in illustrative examples in documents. You may use this domain in literature without prior coordination or asking for permission."
  paragraph
    link "More information..."
```

That is the whole tree, not a tidied version of it. The paragraphs are there
because a screen reader reads them, and the root is `document` because there is no
single element to root at — plain wrappers are dropped, and what is left is a
heading and two paragraphs side by side. A page whose content all sits inside one
landmark roots at that instead (`main`); the ordinary `<header>` / `<main>` /
`<footer>` page has three top-level regions, so it roots at `document` too.

> `@beta`: pin `@beta` or an exact version while the family is in pre-release.
> `latest` currently tracks the same prerelease (`npm view @real-a11y-dev/cli dist-tags`);
> after `0.1.0` it will be the stable channel.
>
> A global `npm i -g @real-a11y-dev/cli` does not pull the Playwright peer.
> Add `npm i -g playwright` in that same layout, then `real-a11y install`.
> A run through `npx -y @real-a11y-dev/cli` sees only what npx installed beside
> it, so install it and Playwright in the project instead. Where the CLI isn't
> installed, fetch a browser with `npx -y @real-a11y-dev/cli install`, never
> `npx real-a11y install`, which there asks the registry for an unscoped package
> that isn't ours.

## Audit — a CI gate with no extra flags

```sh
real-a11y audit http://localhost:3000
```

```
  [error] no-unlabeled-interactive: Unlabeled interactive element: button <button> (×2)
      body > main > button  in <main>
      body > main > button:nth-of-type(2)  in <main>

2 issues — 2 error(s), 0 warning(s)
```

Exits `1` when errors are found (`--fail-on error` is the default; `warning` |
`never` available), `2` on usage/navigation failures, `0` when clean. In
GitHub Actions it additionally emits grouped `::error` annotations on the
checks surface and a job-summary report — automatically, `--no-annotate` to
opt out.

```yaml
# .github/workflows/a11y.yml
- run: npm ci && npm run build && npx serve dist -l 3000 &
- run: npx wait-on http://localhost:3000
- run: npx real-a11y audit http://localhost:3000   # exits 1 on errors
```

## Commands

| Command | What it prints |
| --- | --- |
| `install` | Download Chrome from Chrome for Testing (first time only) |
| `audit <url...>` | Violations grouped by rule (the gate) |
| `inspect <url>` | Findings **plus** tree + outline, one extraction |
| `tree <url>` | The semantic tree (role + accessible name) |
| `outline <url>` | Heading outline |
| `tabs <url>` | Focusable elements in Tab order (an in-page read) |
| `timeline <start\|stop> --session …` | Focus moves + live-region announcements between commands (the other in-page read) |
| `list <cat> <url>` | One category: heading, link, button, form, landmark, image |
| `interact <url> --step …` | Run steps on a page, then show what they changed |
| `click <url> --role …` | Click one element by role + accessible name |
| `type <url> --role … --text …` | Set a text field's value by role + accessible name |
| `focus <url> --role …` | Move real keyboard focus by role + accessible name |
| `session <subcommand>` | List, stop, or stop-all daemon sessions used by `--session` |
| `snapshot [url...]` | Audit a URL (or a config page set) → one diffable JSON artifact (or `--md`) |
| `diff <base> <pr>` | Findings-aware diff of two snapshots — new / changed / fixed |
| `show-report [dir]` | Open your tests' snapshot report in the browser; follows new runs live |
| `login <url> --save <file>` | Save a login session for `--storage-state` audits |

Every command takes `--format json` for a stable machine envelope
(`schemaVersion: 1`, `pages[].findings[]` with stable `v1:` fingerprints),
`--device "iPhone 13"`, `--locale fr-FR` / `--timezone-id Asia/Tokyo` (read
the page as a reader in that language and time zone hears it),
`--output <file>`, and more — see `real-a11y <command> --help`.

### Reuse a page across invocations with `--session`

By default every command opens a fresh browser tab and closes it when done.
Pass `--session <name>` to keep the page open between commands:

```sh
real-a11y tree https://example.com --session checkout
real-a11y click https://example.com --session checkout --role button --name "Add to cart"
real-a11y tree https://example.com --session checkout
```

The first `--session` run starts a background daemon; later runs connect to it
and act on the same live page. The session name defaults to a stable hash of
the current working directory and can be set in `a11y.config.json` with
`defaults.session`.

A session is also what lets you see what happened **between** two commands.
`timeline` records where focus went and what live regions announced, in order:

```sh
real-a11y timeline start https://example.com --session checkout --root main
real-a11y click https://example.com --session checkout --role button --name "Add to cart"
real-a11y timeline stop --session checkout
# announce  status "Adding…"
# announce  status "Added to cart."
```

The recording lives in the page's document, so a navigation ends it: `stop`
prints the lines from before it and says where the page went. `--format json`
gives the events as data, with `a11y.config.json`'s `redact` patterns applied.
An announce line ends in `{inserted}` when the region was put on the page
already holding its message (`announce  status "Saved." {inserted}`): most
screen readers don't announce such a region, so write the message into one
that is already there. It ends in `{revealed}` when the region came into view
holding its message, shown from hidden (`.message:empty { display: none }`,
a `hidden` removed): keep the empty region in the accessibility tree instead.
The lines are `recordTimeline`'s; see [Recording what
happened in between](https://real-a11y.dev/packages/testing/flow#recording-what-happened-in-between).

Local builds audit directly: `real-a11y audit ./dist/index.html` (paths you
type need no ceremony).

### `real-a11y install` — a browser without the setup friction

```sh
real-a11y install                           # latest Stable, first time only
real-a11y install --channel beta            # track a channel
real-a11y install --version 131.0.6778.87   # pin an exact build
```

Downloads [Chrome for Testing](https://developer.chrome.com/blog/chrome-for-testing) — Google's versioned, non-auto-updating Chrome build — into Real A11y's own cache and every command uses it from then on. A bare re-run is an instant no-op; prints the resolved path on stdout, and `install --verbose` also prints the cache directory. Playwright is still the driver — this only replaces the `npx playwright install chromium` browser download, so it sidesteps the "Executable doesn't exist" mismatch a local/global Playwright version skew can cause. `npx playwright install chromium` remains fully supported as the alternative.

The cache is `REAL_A11Y_BROWSERS_DIR` when that is set, and otherwise the platform's cache directory:

| Platform | Cache directory                                                  |
| -------- | ---------------------------------------------------------------- |
| Linux    | `$XDG_CACHE_HOME/real-a11y` (else `~/.cache/real-a11y`)          |
| macOS    | `~/Library/Caches/real-a11y`                                     |
| Windows  | `%LOCALAPPDATA%\real-a11y` (else `~\AppData\Local\real-a11y`) |

Every browser-driving command also takes `--chrome-path <file>` to launch a specific binary directly (ignored with `--cdp`, which reuses a running browser). Resolution order: `--chrome-path` > `REAL_A11Y_CHROME_PATH` env > the `install` cache > Playwright's own bundled Chromium.

### One producer per command

`audit`, `inspect`, `tree`, `outline`, `list`, `snapshot`, and the act commands
all read **Chromium's own accessibility tree** over CDP. It reaches structure no
in-page walk can, most visibly a `<video controls>`'s play/scrubber/mute
controls, which live in a closed user-agent shadow root:

```sh
real-a11y tree  https://example.com/player   # media controls appear
real-a11y audit https://example.com/player   # and get audited
```

Findings carry the same CSS locator they always did, computed during the one
document walk the read already makes — with one honest exception: an element
inside a shadow root has no whole-document selector, so its path stops at the
boundary.

That tree includes the page's `<iframe>`s, the way a screen reader reads them:
each frame's document sits under its `html-iframe` row, and `audit` checks the
controls inside it. A finding there is located from the frame's own `<iframe>`,
then ` >>> `, then its path inside the frame (`#checkout >>> body > form >
button`). A shadow root is located the same way, from its host (`#logo >>> a >
img`), and the prefixes chain (`#frame >>> x-card >>> button`). `heading-order` and `landmark-structure` judge the page's own
document, so an embedded widget's `<h1>` or `<main>` is not a second one of the
page's, and `unique-interactive-names` compares each frame's controls on their
own. That holds wherever Chromium runs the frame: under site isolation (the
Chrome for Testing `real-a11y install` fetches, or a Chrome reached with
`--cdp`) a cross-site or `sandbox`ed `<iframe>` runs in a process of its own
and is read over a session of its own. `interact` and the action commands act
inside such a frame the same way.

There is **no `--producer` flag**: each command has exactly one correct producer,
so there is nothing to choose.

**`tabs` is the exception, and not a fallback.** Chromium's tree knows whether a
node is *focusable*, but not the *sequence*: `tabindex` never reaches a native
node, and ordering by it is DOM/layout work the AX tree doesn't expose. So
`real-a11y tabs` still runs the in-page walk — the only source there is.
**`timeline` is the second, for the same reason**: the order of
focus moves and live-region announcements exists only in the page (ADR-0002).

### One element instead of the page

`audit`, `inspect`, `tree`, `outline` and `list` take `--root <selector>` and
read that element and what it holds, not the whole page:

```sh
real-a11y tree  http://localhost:3000 --root main
real-a11y audit http://localhost:3000 --root "#checkout"
```

The page is read whole and then cut at the element, so every line of a scoped
tree is the line the whole tree prints for that node, and a value the whole
tree withholds stays withheld. Worth knowing:

- **The selector is `document.querySelector`'s**: the first match in the page's
  own document, not inside an `<iframe>` or a shadow root. `body` is the whole
  page, and so is any selector that names the document's own `<body>` or
  `<html>` (`html`, `:root`): the report is the whole page's, with no root on
  it. A selector that matches nothing is an error (exit `2`), never an empty
  tree.
- **What is inside follows Chromium's tree, not the markup.** The controls
  Chromium draws for a `<video controls>`, an `<iframe>`'s document and a
  shadow host's content come with the root. So does what an element inside it
  owns through `aria-owns`; what one outside it owns does not.
- **An element with no row of its own** (a bare `<div>`) prints what it holds
  from the left margin. One with nothing in the tree prints nothing, and the
  run says why on stderr (`warning: --root "#app" has nothing in the
  accessibility tree …`): the element is hidden from assistive technology,
  inert, behind an open modal dialog, or empty, such as a mount point read
  before the app rendered. The exit code is unchanged.
- **The scope never widens.** An overlay mounted outside the root (a toast, a
  dialog portaled to `<body>`) is not in a scoped read. Behind an open modal
  dialog the scoped tree is empty, as Chromium's is: scope to the dialog to
  read it.
- **A scoped report says so**: `Root: main` above the page's findings, and
  `root` on the page in `--format json`. The CI outputs name it beside the
  page: `Checkout (root: main)` in workflow annotations, the step summary,
  `snapshot`'s JUnit suite and SARIF messages, and a `root` key on each
  `--format jsonl` line. A finding inside a root carries a
  different fingerprint from the same finding in a whole-page run, so a
  baseline of one never accepts the other.
- **A scoped audit can't say the page has no `<h1>` or `<main>`.** A root that
  holds neither prints two `Skipped: Not checked: …` lines instead of two
  findings, since the page may have both outside the root. A skip never trips
  `--fail-on`. Everything else those rules check runs on what the root holds.
- **A rule that looks above an element finds nothing above the root.**
  `image-alt` leaves out an icon inside a named button; scope to the icon
  itself and it is reported, because the button is not in the read. Scope to
  the control, not to what is inside it.

`tabs` and `timeline start` take `--root` too. They run in the page, so there
it starts the in-page walk at the element (and what a timeline records).

Two kinds of command take none, and say so (exit `2`) rather than ignoring it.
`snapshot` reads each page at its own `rootSelector` from `a11y.config.json`
(see [Configure once](#configure-once)): one selector across a page set would
re-key every page in the artifact. The act commands (`interact`, `click`,
`type`, `focus`) act on the whole page.

### Everything but a dev overlay

`--exclude <selector>` goes the other way: it reads the page without the
elements that match, or anything in them. Use it for what is on the page but
isn't the page, such as a dev overlay, a chat widget or a staging banner:

```sh
real-a11y outline http://localhost:3000 --exclude "#dev-overlay"
# Excluded: #dev-overlay (1 element)
#
# h1 Orders

real-a11y audit http://localhost:3000 --exclude "#dev-overlay" --exclude ".chat-widget"
```

`audit`, `inspect`, `tree`, `outline`, `list`, `tabs` and the act commands
take it, as often as you need. Worth knowing:

- **Every match goes**, not only the first: the selector is
  `document.querySelectorAll`'s, in the page's own document and not inside an
  `<iframe>` or a shadow root.
- **The output always says what went**: one `Excluded:` line per selector with
  how many elements it matched, and `exclude` on the page in `--format json`.
  A selector that matches nothing prints `(0 elements)` and is not an error,
  so a list can be shared by pages that don't all have the widget.
- **The audit is still the page's.** With the only `<h1>` inside the overlay,
  the page is reported as missing one. `--root` can't say that; this can.
- **A name is still what a screen reader hears.** A button named by
  `aria-labelledby` from an excluded element keeps that name.
- **An act command can't reach into it.** The diff leaves the element out, and
  a step aimed at a control inside it is refused with the reason (exit `2`).

Set it once for a project with `defaults.exclude`, or on one route with
`exclude` in `urls` ([Configure once](#configure-once)). A typed `--exclude`
replaces `defaults.exclude` for the run, and a route's own list still applies.
`snapshot` takes no `--exclude`: what each page leaves out comes from the
config, so every capture leaves out the same things, and the artifact records
it.

This project's own panels (the React panel, a mounted inspector) are left out
of every read without asking.

Two consequences worth knowing before you upgrade:

- **`inspect` no longer prints a tab-order section.** It won't print an empty
  one either: an empty block reads as *nothing on this page is focusable*, a
  very different claim from *not measured*. Run `real-a11y tabs` for the
  sequence. In exchange, `inspect` and `audit` now agree on findings, which they
  previously did not.
- **`snapshot` artifacts no longer carry a `tabs` view**, and record that fact
  in `meta.views`. See [Track regressions across a PR](#track-regressions-across-a-pr).

## Interact — and see what it changed

Auditing the page as it loads misses everything behind a click. `interact` runs
steps and then prints the **accessibility-tree diff** they produced:

```sh
real-a11y interact http://localhost:3000 --step 'click button "Open menu"'
#  ✓ click button "Open menu"
# + link "Alpha"
# + navigation "Main"
# ~ button "Open menu": a11y.states.expanded false → true
# ~ main: childIds 1 child → 2 children

real-a11y interact http://localhost:3000 \
  --step 'type textbox "Email" = someone@example.com' \
  --step 'click button "Sign in"'
```

A step reads the way the tree prints a node — `<verb> <role> ["<name>"]
[nth=<n>] [= <text>]` — so a line of `real-a11y tree` output is nearly a step
already: a pasted line's `{…}` states block and `[focused]` marker right after
the name are read and ignored (drop a pasted ` = "value"` or `(level N)`). Verbs are `click`, `type`, `focus`. Omit the name to match any; pass
`""` to target the **unlabeled** control an audit just flagged.

The one-step cases have sugar:

```sh
real-a11y click http://localhost:3000 --role button --name "Save" --nth 2
real-a11y type  http://localhost:3000 --role textbox --name "Email" --text you@example.com
real-a11y focus http://localhost:3000 --role link   --name "Skip to content"
```

Targeting is **role + accessible name only**, resolved against Chromium's own
accessibility tree — never a CSS selector. If a control can't be reached that
way, assistive technology can't reach it either, and that's a finding rather
than a targeting inconvenience. Ambiguous matches list their `nth=` candidates;
a disabled target is refused rather than clicked into an empty diff.

Targeting, acting, and the diff all read that same tree, so a node you aim at by
one name can't come back in the report under another. They act on the whole
page, so these commands take no `--root`: `--nth` (`nth=<n>` in an `interact`
step) picks between matches. [`--exclude`](#everything-but-a-dev-overlay)
leaves an element out of all three.

Each step gets a moment to land before the next one targets and before the diff
is taken — `--step-settle` (default 200ms), because a React state update flushes
on a later tick and a dialog mounts on the next frame. Raise it for a slow app;
`0` reads immediately.

The actions are real — they submit forms, toggle state, and can navigate. A step
that loads a new document leaves the tree captured before it describing a page
that's gone, so no diff is possible; the run says where it landed and still
exits `0`. The text a step types is never echoed — the step prints as
`= ‹hidden›` in every output format — and `type` is not a login mechanism: use
`real-a11y login` for that.

### Field values

A field prints what it holds, the way a screen reader announces it, in every
live view (`tree`, `tabs`, `list`, `inspect`, the `interact` diff, and their
`--format json`). So after a `type` step the diff confirms what landed:

```
~ textbox "Email": a11y.value (unset) → "someone@example.com"
~ textbox "Password": a11y.value (unset) → "[redacted]"
```

Only a field whose markup marks it secret — `type="password"`, or a credential
or payment `autocomplete` token — is withheld, and it reads `[redacted]`: never
its text, never its length, and nothing in it or in its popup (a listbox, menu,
grid, tree or dialog it controls, owns or points `aria-activedescendant` into,
or one a combobox around it holds) says which choice is made: no `selected`, no
`checked` on an option, menu item or radio, no `pressed`, no `current`. In
`tabs`, a stop that is one of those items reads `"[redacted]"`
(`option "[redacted]"`): under a
roving `tabindex` the popup's one stop is its chosen item. A name built around a withheld one (a button holding text labelled by the card field, an option holding a "chosen" mark) reads `[redacted]` too. A
`snapshot` artifact is committed and posted, so
it leaves values out unless you pass `--values`. `--redact-input` (config
`defaults.redactInput`) is the strict mode: no field value and no rich-text
editor content in any output — inside an editor, a name computed from the typed
text reads `[redacted]`, in `tabs` as in `tree`.

## Configure once

Set your project's flags once in an `a11y.config.json` and every command picks
them up (the Jest/ESLint model) — precedence is `flag > env > config > built-in`:

```json
{
  "defaults": { "device": "iPhone 13", "waitUntil": "networkidle", "failOn": "error" }
}
```

```sh
real-a11y audit http://localhost:3000   # iPhone 13, networkidle, fail-on error — no flags
real-a11y audit http://localhost:3000 --no-config   # ignore the config for this run
```

Discovery is `./a11y.config.json` in the directory you run from, with no upward
walk — so running from a subdirectory quietly gets no config, and every default
reverts to its built-in. `--verbose` says which happened, naming the absolute path
it checked:

```sh
real-a11y audit http://localhost:3000 --verbose
# config: /work/app/a11y.config.json (auto-discovered)
# config: none found — looked for /work/app/nested/a11y.config.json
#   auto-discovery checks the directory you run from and does not walk upward, …
```

Add a **`urls`** list — bare URL strings, or
`{ url, name?, rootSelector?, exclude?, storageState?, initScript? }` objects — to name your project's routes once; then a bare `real-a11y audit` (or
`snapshot`) audits them all, no URL to re-type. Each route's `id` is the diff join key — it
defaults to the URL's path, so base and PR pair across hosts and ports without
naming discipline, and `name` is a display label you can change freely. A route's `rootSelector` is the element `audit` and `snapshot` read it at
(see [`--root`](#one-element-instead-of-the-page)); a route with none
takes `defaults.root`, else the whole page. An `A11Y_PAGES` entry takes
`rootSelector` the same way. The root is part of the route's
identity, so one URL listed at two roots is two pages, and `diff` says so when
a root change is why a page stopped matching its baseline. A route's `exclude`
is a list of selectors to leave out of it, added to `defaults.exclude`
(see [`--exclude`](#everything-but-a-dev-overlay)); it is no part of the
route's identity, and `diff` says when the two sides left out different things.
A route's `storageState` is the saved session it is read with, in place of
`defaults.storageState` (`null` reads it signed out); routes with different
sessions are read in separate browser contexts — see
[Authenticated pages](https://real-a11y.dev/guide/authenticated-pages#signed-in-and-signed-out-pages-in-one-config).
A route's `initScript` runs in it after `defaults.initScript` (`null` leaves
the default out) — see [State your tests set up](#state-your-tests-set-up):

```json
{
  "defaults": { "failOn": "error", "exclude": ["#dev-overlay"] },
  "urls": [
    "http://localhost:3000/",
    { "name": "Checkout form", "url": "http://localhost:3000/checkout", "rootSelector": "form" }
  ]
}
```

```sh
real-a11y audit                       # audits every URL in the config
real-a11y audit https://example.com   # a one-off — the list is ignored
```

To run one config against any server, write the routes relative and set
`defaults.baseUrl`, or pass `--base-url` for one run (a typed flag wins). A
`url` with no scheme then resolves against it, by the URL Standard, as in
Playwright's `baseURL`; an absolute one is left alone. With a base URL set, a
target with no scheme is never a file path: write a local file as a `file:` URL,
and a path as `/about.html` or `./about.html` (a bare `about.html` reads as a
domain and is refused, as is a typed path that names an existing file).

```json
{
  "defaults": { "baseUrl": "http://localhost:3000" },
  "urls": [{ "name": "home", "url": "/" }, { "name": "orders", "url": "/orders" }]
}
```

```sh
real-a11y snapshot -o base.json                                 # localhost:3000
real-a11y snapshot --base-url http://localhost:4100 -o pr.json  # the PR build, paired by path
```

The config is auto-discovered in the current directory (`--config <file>` to
point elsewhere) and strict — a typo'd key or bad value is a hard error, so it
can't silently un-gate CI. Both blocks are optional — a `defaults`-only config
is valid. Every flag except the per-run and security-sensitive ones
(`--output`, `--quiet`, `--allow-file`, `--cdp`) has a `defaults` key; see the
[CLI reference](https://real-a11y.dev/packages/cli#configure-once). (`pages` is
still accepted as the former name for `urls`.)

## Track regressions across a PR

`snapshot` writes a diffable artifact of one page or a whole set; `diff`
compares two and fails the build only on **new** findings — so pre-existing
debt doesn't block, and a fix or unrelated DOM churn never reads as a
regression:

```sh
# a single page — a URL positional, like every other command:
real-a11y snapshot https://example.com -o base.json

# or a whole set (base branch, then PR):
real-a11y snapshot --config a11y.config.json -o base.json
real-a11y snapshot --config a11y.config.json -o pr.json
real-a11y diff base.json pr.json            # exit 1 only on NEW findings
real-a11y diff base.json pr.json -f md      # a PR-comment-ready summary
```

Pages come from positional URLs, else `A11Y_PAGES`, else the `urls` list in
`a11y.config.json` — so a multi-page policy lives in your repo, not a
copy-pasted script. The diff is
finding-identity-aware: a renumbered `:nth-of-type` locator or a re-indented
subtree is not a change — only an actual new/changed/fixed violation is.

An artifact's tree view leaves field values out by default — it gets committed
and posted into PR comments. `snapshot --values` (config `defaults.values`)
puts them in and records `meta.values: true`; capture both sides the same way,
or `diff` warns that every filled field reads as changed.

Each tree line carries its node's `{…}` states block (`checkbox "Subscribe"
{checked=false}`), and the artifact records `meta.states: true`. `--no-states`
(config `defaults.states: false`) leaves both out, and also takes the blocks off
`tree`, `tabs` and `inspect`. A baseline captured before the blocks existed has
none, so `diff` warns when only one side carries them: re-capture the
baseline, or capture both sides with `--no-states`. The warning, like the
field-values one, stays off a report that compares no tree lines
(`--only findings`, two artifacts with no page in common, or a side whose
pages all failed to open). A findings-only artifact keeps no tree, so it
records neither `meta.states` nor `meta.values`.

**Which views an artifact measured.** An artifact records its measured views in
`meta.views`. Snapshots read Chromium's accessibility tree, which
carries no tab order, so they measure `tree` and `outline` and omit the `tabs`
view from every page — *absent*, not empty. The two are not the same claim: an
empty tabs view means "measured, nothing focusable", and diffing that against a
populated one would report every keyboard tab stop on every page as removed.
When either side didn't measure a view, `diff` skips that axis and says so
(`skippedViews` in `--format json`) rather than reporting it as emptied — so
upgrading across this change doesn't fire the tool's most safety-critical
signal on pages where nothing changed. The note says why: two current snapshots
both lack tab order, so it points at `real-a11y tabs <url>`, the command that
reads it. A pre-upgrade artifact that carries a tabs view stays diffable against
a current one, and the note names the side that measured it; re-capture both
sides with the same version so they measure the same views.

Structural drift that doesn't trip a rule shows as a **real unified diff** —
context lines, order, indentation, like a PR file diff — so you can see *where*
in the tree the change happened, shown in full by default:

````text
$ real-a11y diff base.json pr.json
#### home
```diff
@@ -3,7 +3,8 @@
     link "About"
-    button "Toggle theme"
+    button "Switch to dark mode"
     link "Cambiar a español"
   main
+    complementary "Semantic Navigator"
```
````

Add **`--explain`** for a plain-language summary on top, so a reviewer who
isn't an a11y expert can act on it without reading the raw lines:

```text
$ real-a11y diff base.json pr.json --explain
  · Heading level changed: "Setup" h2 → h3
  · Keyboard tab stop added: link "Skip" (now stop 1 of 2)
```

`--explain` is opt-in on purpose: the statements are an interpretive layer
(pairing heuristics, cross-view inference), so the default `diff` stays
**neutral** — findings plus the unified diff, both facts — and never makes a
claim the diff can't back up. The statements cover what assistive-tech users
actually feel: landmarks appearing/disappearing (`main` removal calls out
broken skip-links), heading level changes and renames, keyboard tab stops
added/removed — including the dangerous case where an element is *still on the
page but no longer keyboard-focusable* — pure reorders of the tab order or
outline, and live regions (`alert`, `status`, `log`, `timer`, `marquee`) that
appear, go away or change their text (`Status message added: "Order placed."`).
A live-region statement names a change between the two builds, not an
announcement: whether a screen reader is told is the timeline's question. Anything the taxonomy doesn't recognize degrades to one honest
`Other content changed` rollup, never silence. In JSON the statements ship as
`pages[].structural` (`{ kind, message, … }` — key on `kind`, not the wording)
alongside the multiset `pages[].views`. Structural changes are **advisory
only**: they never affect the exit code.

For CI comments, cap the output — the full diff still prints (uncapped) to
stdout, so run it once unbounded to a log and once capped to the comment:

```sh
real-a11y diff base.json pr.json --explain --max-pages 5 --max-lines 20 -o comment.md
```

`--max-pages N` details the first N changed routes and lists the rest;
`--max-lines N` caps each page's diff and points to the full output.

To report just one axis, pass `--only findings` (hide the structural views) or
`--only views` (hide the per-finding detail). It's an **output filter**: the
exit gate always runs on the full result, so an `--only views` job can exit `1`
on a new finding while showing only structure — the one-line findings summary
stays to explain it. Under `--only findings`, view-axis modifiers like
`--explain` and `--max-lines` are simply inert (nothing left to modify).

The same flag shapes `snapshot`'s **md report** (`--md --only views` exports a
page set's tree + outline; `--md --only findings` a findings report) — or
writes a **partial JSON artifact** (`--only views -o views.json`): the filtered
axis is stripped and `meta.only` records the capture mode. Partial artifacts
are machine exports, not diff inputs — `diff` rejects them outright, since an
empty-because-filtered axis would otherwise read as everything-new or
all-removed.

Generated content that legitimately differs on every build (a "last updated"
timestamp, a build hash) would otherwise read as drift on every page — drop
it at the source with a repeatable regex:

```sh
real-a11y diff base.json pr.json --ignore-view-line '^time "'
```

A tree or tab line that ends in a `{…}` states block is also dropped when the
pattern matches it without the block, so a pattern written for `time "…"` keeps
working once lines carry states. A pattern that names the block matches only the
lines that carry it.

## See what your tests recorded

`@real-a11y-dev/testing`'s [snapshot report](https://real-a11y.dev/packages/testing/snapshots#the-snapshot-report) records the tree behind each snapshot. `show-report` opens those records in your browser, and the page redraws as the tests rerun:

```sh
npx vitest --watch          # in one terminal
npx real-a11y show-report   # in another
```

It reads `./a11y-snapshots` unless you name another folder, runs no tests itself, and serves the page on `127.0.0.1` only.

## Adopt the gate on existing debt

A site with known findings can still gate on **new** ones. `--update-baseline`
records today's findings in `.a11y-baseline.json` in the working directory
(commit it; `--baseline <file>` or the config's `defaults.baseline` puts it
elsewhere, and `-o`, `--format`, `--md` and `--only` are rejected because no
report is written); `--baseline`
then suppresses exactly those, so `--fail-on` counts only what's genuinely new:

```sh
real-a11y snapshot --config a11y.config.json --update-baseline   # accept today
real-a11y snapshot --config a11y.config.json \
  --baseline .a11y-baseline.json --fail-on error                 # gate on NEW only
```

Suppressed findings stay in the report (marked `"suppressed": true` in JSON) —
the baseline changes what *gates*, never what's *reported*. Matching uses the
same identity matcher as `diff`, so locator churn doesn't un-suppress an
accepted finding. When a baselined finding gets fixed, you get a stale-entry
warning (never a failure); re-run `--update-baseline` to prune, and `note`
fields you've added to entries survive the rewrite. A run in which a page
could not be read updates nothing (exit `2`, naming the page): rebuilding the
baseline without it would drop what was accepted there.

`diff` takes `--baseline` too: a NEW finding the baseline accepts is reported
as `new (baselined)` but never gates.

## SARIF, JUnit, JSONL

`snapshot --format` speaks the CI interop formats (`json` stays the default):

```sh
real-a11y snapshot --config a11y.config.json -f sarif -o a11y.sarif   # GitHub code scanning
real-a11y snapshot --config a11y.config.json -f junit -o a11y.xml    # Jenkins / GitLab / Azure DevOps
real-a11y snapshot --config a11y.config.json -f jsonl | jq .rule     # one finding per line
```

Upload the SARIF with `github/codeql-action/upload-sarif@v4` and findings land
in the **Security tab**, deduplicated across runs by their `v1:` fingerprint.
`sarif` requires a config file: GitHub only displays results anchored to repo
file paths, so each result anchors to the page's `sourcePath` (set it per page
in the config to point at the page's source file) or the config file itself.
Baseline-suppressed findings are excluded from SARIF (GitHub ignores SARIF
suppressions) and appear as `skipped` in JUnit.

A JUnit `<failure>` is a finding that fails the run, so the test report and the
exit code agree. With `--fail-on error`, a warning is a `<skipped>` case whose
message starts `below --fail-on error (warning):`. It is still in the report
and the `skipped` count, but it doesn't fail the build. With no gate
(`--fail-on never`, `snapshot`'s default) every unsuppressed finding is a
`<failure>`, because the report is then the only verdict.

While a modal dialog is open, and on a page read at a `--root` that holds no
`<h1>` or `<main>`, the missing-`<h1>` and missing-`<main>` checks can't run,
so they are skipped and every format says so: a `Skipped:` line in the text
and `md` reports, a `skipped` array on the page in JSON and the artifact
(each entry with its `reason`, `"modal"` or `"scoped"`), a `<skipped/>` test
case in JUnit, a flagged line in JSONL, and a note-level tool notification in
SARIF. A skip never counts as a finding or trips `--fail-on`, and `diff` lists
a check one side skipped as `not compared` instead of fixed or new.

## Pages behind a login

Log in once and reuse the session — no password ever reaches the tool:

```sh
real-a11y login https://app.example.com --save auth.json   # log in by hand, press Enter
real-a11y audit https://app.example.com/dashboard --storage-state auth.json
```

`auth.json` holds live session tokens — **gitignore it** (the `login` command
warns if you don't) and prefer a dedicated test account. Under a loaded
session, auditing is **pinned to the target's origin**: if a page redirects
off it, extraction is refused (a safeguard against a stray or hostile redirect
pulling an unintended authenticated page into your report) — pass
`--audit-origin <origin>` to allow a known SSO bounce. The pin covers the
page's iframes too: a frame from an origin you didn't allow isn't read. A
config `urls` entry can carry its own `storageState` (or `null` for signed
out), so one run covers signed-in and signed-out pages, each session in its own
browser context. Session storage isn't
captured; for apps that keep auth there, attach to your signed-in Chrome with
`--cdp http://localhost:9222` instead (the interactive escape hatch).

## State your tests set up

When your tests put the app in a state before they navigate — a
`sessionStorage` key a dev-only mock layer reads, say — run the same setup with
`--init-script` (or `defaults.initScript`): a script that runs in the page
before the page's own scripts, on every load, including a page a step
navigates to.

```sh
real-a11y audit http://localhost:3000/orders --init-script a11y/hide-dev-overlay.js
```

A missing or unparsable script fails before the browser starts, and one that
throws in the page's top frame fails that page (exit `2`) rather than audit its
default state. Each script runs in its own function scope, so leave anything
for the page on `window` or in storage. Under `--cdp` only a typed
`--init-script` runs, and only in the tab the command opens: a config's is
dropped with a warning, so a committed config can't run a script in your own
browser. A config route's own `initScript` runs after the default's.

## Output stability

- Exit codes `0/1/2` are frozen.
- `--format json` carries `schemaVersion`; within 0.x, changes are
  additive-only.
- Finding fingerprints (`v1:…`) are immutable per version — a future
  algorithm ships as `v2` alongside, never by mutating `v1`.
- Reports are deterministic: no timestamps, stable ordering, LF-only.
- Human output never conveys severity by color alone, and `NO_COLOR` /
  `FORCE_COLOR` are honored.
- Human output is English-only; machine formats are never localized (rule
  ids, severities, and JSON keys are frozen identifiers). Page content passes
  through in whatever language it's in.

No telemetry: the only network traffic is to the page you're auditing.

## What this is not

Not an axe replacement — the rules are semantic-tree checks (unlabeled
interactives, image alt, heading order, dialog labels, landmark structure);
pair with axe-core for contrast and rendered-visual checks. Not a test runner
(`@real-a11y-dev/testing` is the in-test surface). No crawling — you name the
pages.

Docs: <https://real-a11y.dev>
