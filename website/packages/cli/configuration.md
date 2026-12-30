---
title: "@real-a11y-dev/cli — a11y.config.json reference"
description: Every a11y.config.json key — urls, defaults (every settable flag, including redactInput and values), and redact — with types, defaults, and the CLI flag each maps to.
---

# `a11y.config.json`

Your accessibility policy, committed to your repo — the Jest/ESLint model. `a11y.config.json` names the routes you audit and seeds the flags every command runs with, so a configured repo audits itself with no flags: a bare `real-a11y audit` walks the whole list, each view command inherits your emulation and wait settings, and `snapshot` diffs the same routes run to run.

The file is **strict JSON** — no JS config, no `eval` — and **fail-closed**: an unknown or mistyped key (`"failon"` for [`failOn`](#failon), a bad value like `failOn: "sometimes"`) is a hard error, never a silent no-op. A silently-ignored gate key could un-gate CI, so the loader refuses to guess. It's repo-controlled and low-trust, hence the guardrails: a 1 MB file cap, a 100-entry [`urls`](#urls) cap, and a compile-check on every [`redact`](#redact) pattern at load — a bad regex fails on startup, not mid-run.

The config is **optional**. Without one, every command works from flags and positional URLs alone.

**Discovery.** Auto-discovered as `./a11y.config.json` in the directory you run from — no upward walk in v1, so you inherit only a config in the current directory, never a parent's. `--config <file>` points elsewhere; `--no-config` ignores a discovered one. Both flags are accepted on every command.

Run with [`--verbose`](/packages/cli/commands#verbose) to see which of those happened. A config that isn't picked up looks exactly like no config at all — every default reverts to its built-in and nothing says why — so the diagnostic names the absolute path it checked:

```
$ real-a11y audit --verbose
config: none found — looked for /work/app/nested/a11y.config.json
  auto-discovery checks the directory you run from and does not walk upward, so a
  config in a parent directory is not picked up. Pass --config <file> to name one.
```

**Precedence** is `flag > env > config defaults > built-in`. An explicit flag always wins, so a config default is a floor you override per run, never a ceiling you can't escape. (The env layer is `A11Y_PAGES` for the page list and `A11Y_SNAPSHOT_OUT` for `snapshot`'s output — see [`urls`](#urls).)

A minimal, complete config:

```json
{
  "urls": [
    "http://localhost:3000",
    { "name": "Login", "url": "http://localhost:3000/login", "rootSelector": "main" }
  ],
  "defaults": {
    "device": "iPhone 13",
    "waitUntil": "networkidle",
    "rules": ["no-unlabeled-interactive", "image-alt"],
    "failOn": "error"
  },
  "redact": ["token=[^&]+"]
}
```

## Top-level keys

Three keys: [`urls`](#urls) (what to audit), [`defaults`](#defaults) (how to audit it), and [`redact`](#redact) (what to strip from output). Everything else is rejected — except four back-compat aliases (the old `pages`, plus three top-level shorthands); see [Legacy shorthands](#legacy-shorthands).

### `urls`

**`urls: (string | { url, id?, name?, rootSelector?, exclude?, sourcePath?, storageState?, initScript? })[]`** — optional · non-empty · max 100 entries

The project's audit targets. Each entry is a **bare URL string**, or an **object** with a required `url` plus optional fields. A bare string's [`name`](#urls) defaults to the URL itself.

A configured `urls` list drives a bare **`audit`** and **`snapshot`** — run either with no positional and it audits every entry, so you don't re-type routes. Single-view commands (`tree` / `outline` / `tabs` / `list`) still take exactly one URL. `diff` reads two snapshot artifacts, not this list (but it does read [`defaults`](#defaults)).

Entry fields:

- **`url`** — the target. Any URL the browser can reach: a public site, a local dev server, staging, or a built file path. With [`baseUrl`](#baseurl) set, a `url` with no scheme (`/orders`) resolves against it instead of being a file path, so one config runs against any origin.
- **`id`** — the page's **identity**: the join key for diffs, baselines and fingerprints. Defaults to the URL's path, query **and fragment** (`http://localhost:3000/pricing` → `/pricing`), so it is stable across hosts, ports and schemes — base and PR on different servers pair automatically, and renaming a page for readability changes nothing. Set it explicitly only to collapse routes the path separates, or to separate two sites that share one (two homepages both at `/` collide, and that is a hard error naming the fix rather than a silent merge).
- **`name`** — the **display label**, and nothing more. Free to change without changing what page this is. Defaults to `url`, canonicalized (`http://localhost:3000` is recorded as `http://localhost:3000/`) and stripped of userinfo and secret-looking parameters — in the query **and in the fragment**, which is where OAuth's implicit flow puts its tokens — so a credential in a URL never lands in an artifact. A fragment the redactor cannot read as parameters is truncated from the last separator before the suspect key, which keeps a hash route identifiable while printing none of what follows it.
- **`rootSelector`** — the element `audit` and `snapshot` read this route at, instead of the whole page (per-page [`root`](#root); a route with none takes `defaults.root`). The first match of the selector in the page's own document; one that matches nothing fails that page. The root is recorded on the page in a snapshot artifact and is **part of the route's identity**: a derived `id` carries it (`/checkout#⟨form⟩`), so a route read at a root never joins the whole page at the same URL in a diff or a baseline, and one URL listed at two roots is two pages. [`diff`](/packages/cli/commands#diff-base-json-pr-json) says so when a root change is why a page stopped matching. A selector that names the document's own `<body>` or `<html>` is the whole page, with the whole page's `id`. An explicit `id` is kept as written. See [`--root`](/packages/cli/commands#root-selector) for what a scoped read holds.
- **`exclude`** — a list of CSS selectors to leave out of this route in `audit` and `snapshot`: every match, with everything under it. It adds to [`defaults.exclude`](#exclude), and to a typed `audit --exclude`. Not part of the route's identity, so changing it keeps the page's `id`; [`diff`](/packages/cli/commands#diff-base-json-pr-json) says when the two captures left out different things. See [`--exclude`](/packages/cli/commands#exclude-selector).
- **`sourcePath`** — repo-relative file the route's findings anchor to in [SARIF](/packages/cli/commands#f-format-fmt). GitHub code scanning only displays results tied to a file path; without it, results anchor to the config file.
- **`initScript`** — a script `audit` and `snapshot` run in this route before its own scripts, **after** the run's [`defaults.initScript`](#initscript) (or a typed `--init-script`): a path, resolved from the config's directory, or `null` to leave `defaults.initScript` out of this route (a typed `--init-script` still runs). Routes that run different scripts are read in separate browser sessions. Refused (exit `2`) beside `--session`, whose one tab runs the scripts it started with; a path is also refused beside `--cdp`, so a committed config can't run a script in your own browser. Not part of the route's identity.
- **`storageState`** — the saved session `audit` and `snapshot` read this route with, in place of [`defaults.storageState`](#storagestate): a path, resolved from the config's directory, or `null` to read the route **signed out** even when the default sets a session. Pages that need different sessions are read in **separate browser contexts**, one per distinct session, so no cookie one page sets reaches a page read with another; pages are still reported in list order. Each context is [pinned](/guide/authenticated-pages#origin-pinning) to the origins of its own routes plus [`auditOrigins`](#auditorigins). A typed `--storage-state` overrides every route's own for that run, as a typed `audit --root` overrides `rootSelector`. Refused (exit `2`) beside `--cdp`, which reads in the attached browser's own session, and beside `--session`, whose one context was signed in (or not) when it started. Not part of the route's identity: the same URL listed under two sessions needs an explicit `id` on one of them, or the run stops on the collision. See [Authenticated pages](/guide/authenticated-pages#signed-in-and-signed-out-pages-in-one-config).

```json
{
  "urls": [
    "https://example.com",
    { "name": "Dashboard", "url": "http://localhost:3000/app", "rootSelector": "#root", "sourcePath": "src/pages/App.tsx" }
  ]
}
```

Precedence for the audited list: positional URLs → the `A11Y_PAGES` env var (JSON `[{name,url}]`, each entry also taking an optional `id`, `rootSelector`, `exclude`, `storageState` and `initScript`, whose paths resolve from the directory the command runs in) → this `urls` list. Positionals are gated as `arg`; env and config go through the stricter `config` URL gate.

`id` is accepted on both `urls` entries and `A11Y_PAGES` entries, because two pages resolving to one identity is a hard error and the fix has to be reachable from whichever list you actually use. Positional URLs carry no `id`; if two of them collide, switch that run to `A11Y_PAGES` or a config file.

### `defaults`

**`defaults: object`** — optional · always materialized (possibly empty)

Seeds a value for any flag you don't pass, on every command that declares it — the Jest/ESLint "virtual flag" model. Each key mirrors a CLI flag; the merge injects the value in the flag's raw shape and hands it to the command's own parser, so a config default is validated exactly like a typed flag would be. See [`defaults` keys](#defaults-keys) for the full table.

Two merge rules keep precedence honest:

- **Explicit flag wins.** A default only fills a flag you left unset — it never overwrites `--device` you typed.
- **Only reaches commands that accept the flag.** An emulation default (e.g. [`device`](#device)) can't seed `login`, which declares no emulation flags — so a default never trips a parser the equivalent flag couldn't.

A `defaults`-only config (no [`urls`](#urls)) is valid — useful when you drive URLs positionally but want shared emulation and gate settings.

### `redact`

**`redact: string[]`** — optional

Extra regex patterns applied to URLs and text before anything is printed or written — for stripping session tokens, signed-URL query params, or PII that would otherwise land in a report or a committed snapshot. Each pattern is `new RegExp`-compiled at load, so an invalid pattern fails on startup rather than mid-audit.

```json
{ "redact": ["token=[^&]+", "\\bsig=[A-Za-z0-9]+"] }
```

## `defaults` keys

Every key below maps to one CLI flag. The meta line gives its JSON type, the flag it seeds, the built-in default it overrides, and the commands it reaches — a default only seeds a command that **declares** that flag. Throughout, **the view commands** means `tree` / `outline` / `tabs` / `list`. Order and types are exactly the loader's allowlist; anything outside it is rejected at load.

Three path-valued keys — [`storageState`](#storagestate), [`initScript`](#initscript) and [`baseline`](#baseline) — resolve **relative to the config file's directory**, so a committed config is portable no matter which directory a command runs from.

### `baseUrl`

**`baseUrl: string`** — flag `--base-url` · default: unset · applies to `audit`, `inspect`, the view commands, the act commands, `snapshot`, `timeline start` and `login`

What every target with no scheme of its own resolves against, by the URL Standard, as Playwright's `baseURL` does: with `"baseUrl": "http://localhost:3000"`, a `urls` entry `"/orders"` reads `http://localhost:3000/orders`. It must be an absolute `http:` or `https:` URL, and may carry a path (`http://host/app/`: `/orders` drops it, `orders` keeps it). A target with a scheme is left alone. A typed `--base-url` wins, so CI can point the committed config at whatever port it serves on:

```jsonc
{
  "defaults": { "baseUrl": "http://localhost:3000" },
  "urls": [
    { "name": "home", "url": "/" },
    { "name": "orders", "url": "/orders" }
  ]
}
```

```sh
real-a11y snapshot -o base.json                                    # localhost:3000
real-a11y snapshot --base-url http://localhost:4100 -o pr.json     # the PR build
real-a11y diff base.json pr.json                                   # pairs /orders with /orders
```

While it is set, a target with no scheme is never a file path: write a local file as a `file:` URL. An entry that reads as a domain (`www.example.com/x`, `about.html`) is refused, so write a path as `/about.html` or `./about.html`; a path typed on the command line that names an existing file is refused too, rather than fetched from the base URL. A relative entry's default `name` is the entry as written (`/orders`), the same on every origin, and its `id` is its path, so artifacts from two origins pair up in `diff`. See [`--base-url`](/packages/cli/commands#base-url-url).

### `root`

**`root: string`** — flag `--root` · default `body` · applies to `audit`, `inspect`, `tree`, `outline`, `list`, `tabs`, `timeline start` and `snapshot`

Read one element and what it holds instead of the whole page: a CSS selector,
the first match in the page's own document. See
[`--root`](/packages/cli/commands#root-selector) for what a scoped read holds.

For the commands that take a page list, it is each page's fallback rather than
a flag: `audit` and `snapshot` read a route at its own
[`rootSelector`](#urls) first, then at this key, then whole. That holds for a
URL typed on the command line and for `A11Y_PAGES` too, so the two commands
always read one route at one root. A typed `audit --root` overrides both for
the run; `snapshot` takes no `--root`.

The act commands (`interact`, `click`, `type`, `focus`) act on the whole page
and don't read this key.

### `exclude`

**`exclude: string[]`** — flag `--exclude` (repeatable) · default: none · applies to `audit`, `inspect`, the view commands, `interact`, `click`, `type`, `focus`, `snapshot`

CSS selectors for what every page leaves out: each match, with everything under
it. For what is on your pages but isn't your app, such as a dev overlay or a
chat widget. A selector that matches nothing on a page is reported as
`(0 elements)`, never an error, so one list can serve every route. See
[`--exclude`](/packages/cli/commands#exclude-selector) for what that does to a
read.

```json
{ "defaults": { "exclude": ["#dev-overlay", ".chat-widget"] } }
```

A route's own [`exclude`](#urls) adds to this list. A typed `--exclude`
replaces it for the run, and the route's own list still applies. `snapshot`
takes no `--exclude`: it reads this key and the route's. `timeline` doesn't
read this key: it records what a screen reader user heard, the overlay included.

### `device`

**`device: string`** — flag `--device` · default: unset · applies to `audit`, `inspect`, the view commands, `snapshot`

Emulate a Playwright device profile — `"iPhone 13"`, `"Pixel 7"` — to audit what a screen reader hears on the mobile layout. Suppressed when you pass `--cdp` (which reuses a running browser and can't emulate), with a warning that names it.

```json
{ "defaults": { "device": "iPhone 13" } }
```

### `viewport`

**`viewport: string`** — flag `--viewport` · default: unset · applies to `audit`, `inspect`, the view commands, `snapshot`

Explicit viewport as `WIDTHxHEIGHT`, e.g. `"1280x800"`. Suppressed, with a warning, when you pass `--cdp`.

### `locale`

**`locale: string`** — flag `--locale` · default: unset (the browser's language) · applies to `audit`, `inspect`, the view commands, `snapshot`

The page's language as a BCP 47 tag, e.g. `"fr-FR"`, so dates, numbers and text the page formats for its reader reach the tree as that reader hears them. Suppressed when you pass `--cdp` (the attached browser keeps its own language), with a warning that names it.

### `timezoneId`

**`timezoneId: string`** — flag `--timezone-id` · default: unset (the machine's time zone) · applies to `audit`, `inspect`, the view commands, `snapshot`

The page's time zone as an IANA name, e.g. `"Asia/Tokyo"`. Suppressed, with a warning, when you pass `--cdp`.

```json
{ "defaults": { "locale": "fr-FR", "timezoneId": "Asia/Tokyo" } }
```

### `waitUntil`

**`waitUntil: string`** — flag `--wait-until` · default `load` · applies to `audit`, `inspect`, the view commands, `snapshot`, `login`

Navigation settle state before extraction: `load` | `domcontentloaded` | `networkidle` | `commit`. Bump to `networkidle` for JS-heavy SPAs whose accessible content lands after first paint.

### `settleMs`

**`settleMs: number`** — flag `--settle` · default `0` · max `30000` · applies to `audit`, `inspect`, the view commands, `snapshot`, `login`

Extra milliseconds to wait after [`waitUntil`](#waituntil) resolves — for content that animates or hydrates in after the load event.

### `stepSettleMs`

**`stepSettleMs: number`** — flag `--step-settle` · default `200` · max `30000` · applies to `interact`, `click`, `type`, `focus`

How long to wait after each step before looking at the page again. A dispatch returning is not the same as its effect having landed: a React state update flushes on a later tick, a dialog mounts on the next frame. It gates the *next* step's targeting as much as the final diff — a step that opens a menu has to have opened it before the step that clicks an item can find that item.

Raise it for a slow app; `0` opts out and reads immediately. This is a heuristic wait, not a synchronisation point — nothing can tell you a page is *about* to navigate, so a reaction that lands later than this still won't appear.

### `timeoutMs`

**`timeoutMs: number`** — flag `--timeout` · default `30000` · max `120000` · applies to `audit`, `inspect`, the view commands, `snapshot`, `login`

Navigation timeout in milliseconds.

### `headful`

**`headful: boolean`** — flag `--headful` · default `false` · applies to `audit`, `inspect`, the view commands, `snapshot`

Show the browser window instead of running headless. Suppressed when you pass `--cdp`, with a warning if it's `true`.

### `initScript`

**`initScript: string`** — flag `--init-script` · default: unset · **path (resolves from the config dir)** · applies to every browser command

A JavaScript file run in every page before the page's own scripts, on each load: for state your tests set up before they navigate and a saved session can't carry, such as the `sessionStorage` a dev-only mock layer reads. A [`urls`](#urls) entry's own `initScript` runs after it (`null` leaves it out of that route). A script that throws in the page's top frame fails that page rather than audit its default state. Suppressed, with a warning, when you pass `--cdp`: a committed config can't run a script in your own signed-in browser. Type `--init-script` beside `--cdp` to run one, in the tab the command opens only. See [`--init-script`](/packages/cli/commands#init-script-file).

```json
{
  "defaults": { "initScript": "a11y/hide-dev-overlay.js" },
  "urls": [
    { "url": "http://localhost:3000/orders", "initScript": "a11y/orders-empty.js" }
  ]
}
```

### `storageState`

**`storageState: string`** — flag `--storage-state` · default: unset · **path (resolves from the config dir)** · applies to `audit`, `inspect`, the view commands, `snapshot`

Audit as a logged-in user, using a session file saved by `real-a11y login`. The path resolves relative to the config file, so a committed config stays portable. A [`urls`](#urls) entry's own `storageState` replaces it for that route (`null` reads the route signed out). Suppressed, with a warning, when you pass `--cdp`: CDP reuses the running browser's own session, so a browser that isn't signed in audits the logged-out page. See [Authenticated pages](/guide/authenticated-pages).

```json
{ "defaults": { "storageState": "./.auth/session.json" } }
```

### `auditOrigins`

**`auditOrigins: string[]`** — flag `--audit-origin` (repeatable) · default: the target's own origin · applies to `audit`, `inspect`, the view commands, `snapshot`

Extra origins allowed under [`storageState`](#storagestate) — origin pinning that stops a redirect from routing extraction to an unintended, cookie-matching origin. Each entry must be a full origin like `https://app.example.com`.

### `session`

**`session: string`** — flag `--session` · default: stable hash of the current working directory · applies to `audit`, `inspect`, the view commands, `interact`, `click`, `type`, `focus`, `snapshot`

Reuse a long-lived browser session across invocations. The first run with this name spawns a daemon; later runs connect to the same page. Omit to keep the one-shot default. An explicit `--session` always wins over the config value.

```json
{ "defaults": { "session": "checkout" } }
```

### `sessionIdleTimeout`

**`sessionIdleTimeout: number`** — flag `--session-idle-timeout` · default `900000` (15 minutes) · applies to `audit`, `inspect`, the view commands, `interact`, `click`, `type`, `focus`, `snapshot`

How long a daemon for [`session`](#session) stays alive with no commands. The timer resets after every completed run. Capped at one hour.

```json
{ "defaults": { "session": "checkout", "sessionIdleTimeout": 600000 } }
```

### `format`

**`format: string`** — flag `-f, --format` · default `pretty` (`json` on `snapshot`) · applies to `audit`, `inspect`, the view commands, `snapshot`, `diff`

Output format. **Validated per command**, so a global default only has to be valid where it lands: `audit` / `inspect` / view commands take `pretty | json`; `snapshot` takes `json | md | sarif | junit | jsonl`; `diff` takes `pretty | json | md`. A project-wide `format: "sarif"` seeds `snapshot` cleanly but errors on `audit`. Suppressed on `snapshot` when you pass the `--md` shorthand.

### `rules`

**`rules: string[]`** — flag `--rules` · default: all seven rules · applies to `audit`, `inspect`, `snapshot`

Restrict the run to a subset of the semantic-tree rules. Valid ids: `no-unlabeled-interactive`, `label-title-only`, `image-alt`, `heading-order`, `dialog-labeled`, `landmark-structure`, `unique-interactive-names` — an unknown id is a load error.

```json
{ "defaults": { "rules": ["no-unlabeled-interactive", "image-alt"] } }
```

### `failOn`

**`failOn: "error" | "warning" | "never"`** — flag `--fail-on` · default `error` (`never` on `snapshot`) · applies to `audit`, `inspect`, `snapshot`, `diff`

The gate threshold — the lowest severity that exits `1`. `snapshot` defaults to `never` (it just writes the artifact); set it there to gate the snapshot itself. View commands are never gates and always exit `0`, so this doesn't reach them.

### `annotate`

**`annotate: boolean`** — flag `--no-annotate` (as `annotate: false`) · default `true` · applies to `audit`, `inspect`

GitHub Actions annotations (grouped `::error` lines + a job summary), on by default. Only `annotate: false` is meaningful — it seeds `--no-annotate`; `annotate: true` is the built-in and seeds nothing.

### `includeGeneric`

**`includeGeneric: boolean`** — flag `--include-generic` · default `false` · applies to `inspect`, the view commands, `snapshot`

Keep generic container nodes (untyped `div`/`span` wrappers) in the serialized tree, including a `<div>` of text, named from its own text: `generic "A window splitter is a moveable separator."`. Off by default, so output lists only the roles a screen reader announces. Declared on every view command; only tree-rendering output (`tree`, `inspect`, `snapshot`) actually consumes it.

### `redactInput`

**`redactInput: boolean`** — flag `--redact-input` · default `false` · applies to `audit`, `inspect`, the view commands, `interact`, `click`, `type`, `focus`, `snapshot`

The strict mode, as project policy: no field value and no rich-text editor content in any output. By default a field prints what it holds the way a screen reader announces it, and only a password, one-time code or payment field reads `[redacted]` — set this for a repo whose output lands where field contents must not, or whose plain text fields hold secrets the markup doesn't mark. There is no flag to turn it off for one run: a committed `true` holds for every invocation. See [`--redact-input`](/packages/cli/commands#redact-input).

```json
{ "defaults": { "redactInput": true } }
```

### `values`

**`values: boolean`** — flag `--values` · default `false` · applies to `snapshot`

Put field values into every snapshot artifact's tree view (sensitive fields still read `[redacted]`). Off by default, because an artifact is committed and posted into PR comments. Set it on both the base and the PR run — [`diff`](/packages/cli/commands#diff-base-json-pr-json) warns when only one side carries values. Ignored under [`redactInput`](#redactinput). See [`--values`](/packages/cli/commands#values).

### `states`

**`states: boolean`** — flag `--no-states` (as `states: false`) · default `true` · applies to `tree`, `tabs`, `inspect`, `snapshot`

Each node's `{…}` states block in tree and tab text, on by default. Only `states: false` is meaningful — it seeds `--no-states`, which prints the text from before the blocks existed and leaves `meta.states` out of a snapshot artifact; `states: true` is the built-in and seeds nothing. Set it the same way for the base and the PR run — [`diff`](/packages/cli/commands#diff-base-json-pr-json) warns when only one side carries blocks. There is no flag that turns the blocks back on for one run under this default; run with [`--no-config`](/packages/cli/commands#no-config), or another config, instead. See [`--no-states`](/packages/cli/commands#no-states).

### `baseline`

**`baseline: string`** — flag `--baseline` · default: unset · **path (resolves from the config dir)** · applies to `snapshot`, `diff`

Suppress findings a baseline file has accepted — adopt the gate on a codebase with existing debt without silencing new regressions. Suppressed findings stay in the report (marked `"suppressed": true`), just out of the `--fail-on` count. Path resolves relative to the config file. See [Adopt the gate on existing debt](/packages/cli#adopt-the-gate-on-existing-debt).

### `ignoreViewLine`

**`ignoreViewLine: string[]`** — flag `--ignore-view-line` (repeatable) · default: none · applies to `diff`

Drop view lines matching these regexes before diffing — for generated content that changes every build (a "last updated" timestamp, a build hash) and would otherwise read as drift on every page. A tree or tab line that ends in a `{…}` states block is also dropped when a pattern matches it without the block; a pattern that names the block matches only the lines that carry it.

```json
{ "defaults": { "ignoreViewLine": ["^time \""] } }
```

### `maxLines`

**`maxLines: number`** — flag `--max-lines` · default: full · applies to `diff`

Cap each page's structural diff to _n_ lines, then `… N more`. For CI comments — run once uncapped to a log, once capped to the comment. See [the CI diff bot guide](/guide/ci-diff-bot).

### `maxPages`

**`maxPages: number`** — flag `--max-pages` · default: all · applies to `diff`

Detail at most _n_ changed routes, then list the rest by name. For CI comments.

### `explain`

**`explain: boolean`** — flag `--explain` · default `false` · applies to `diff`

Add the plain-language structural summary to a diff ("Heading level changed: h2 → h3", "Keyboard tab stop removed …"). Opt-in because it's an interpretive layer; the neutral default makes no claim the raw diff can't back up.

## Not settable

Five declared flags are deliberately **excluded** from `defaults` — no config key can populate them:

- **`--output` / `--quiet` / `--verbose`** — per-run I/O and log-verbosity concerns, not project policy. Where output goes and how loud a run is belong to the invocation, not the committed file.
- **`--allow-file` / `--cdp`** — security-sensitive. `--allow-file` unlocks the `file:` gate and `--cdp` attaches to a running Chrome; a committed config must not be able to silently widen the trust boundary of every run. They stay explicit, per invocation. (They're also the *triggers* that suppress conflicting defaults — passing `--cdp` drops the seeded [`device`](#device) / [`viewport`](#viewport) / [`headful`](#headful) / [`storageState`](#storagestate) / [`initScript`](#initscript), and `--md` drops [`format`](#format) — so a config default never trips a guard against a flag you actually typed. `--cdp` names each of those five it dropped on stderr, even under `--quiet`, so a committed `storageState` can't quietly become a logged-out run, and a committed `initScript` never runs in your own browser.)

## Legacy shorthands

Four top-level keys are accepted for back-compat — each folds into its canonical home:

- **`pages`** — the former name for [`urls`](#urls). Still parsed; `urls` wins if both are present.
- **`rules`** / **`failOn`** / **`device`** at the top level — shorthand for the same keys under `defaults`.

Prefer the current forms; the shorthands may be removed before 1.0.

## See also

- [`@real-a11y-dev/cli`](/packages/cli) — commands, flags, and exit codes.
- [Adopt the gate on existing debt](/packages/cli#adopt-the-gate-on-existing-debt) — baselines.
- [The CI diff bot](/guide/ci-diff-bot) — `snapshot` + `diff` in a PR.
- [Authenticated pages](/guide/authenticated-pages) — `storageState` and `--cdp`.
