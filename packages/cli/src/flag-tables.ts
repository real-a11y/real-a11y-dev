/**
 * Flag schemas (`node:util.parseArgs` option tables) and the shared flag help
 * text. Split out of `args.ts`, which re-exports `LIST_CATEGORIES` and
 * `ListCategory` so its public surface is unchanged.
 */

import type { ParseArgsConfig } from "node:util";

type Options = NonNullable<ParseArgsConfig["options"]>;

// Everything about reaching and framing the page — no root. `--root` is
// `ROOT_FLAGS`, which the commands that read a tree add: the act commands
// work on the whole page, and a flag that silently did nothing there would be
// worse than not offering it. Leaving `root` out also stops a config
// `defaults.root` from reaching them, since `mergeDefaults` is keyed on each
// command's declared flags.
export const PAGE_FLAGS: Options = {
  device: { type: "string" },
  viewport: { type: "string" },
  locale: { type: "string" },
  "timezone-id": { type: "string" },
  "wait-until": { type: "string" },
  settle: { type: "string" },
  timeout: { type: "string" },
  headful: { type: "boolean" },
  cdp: { type: "string" },
  "chrome-path": { type: "string" },
  "allow-file": { type: "boolean" },
  // Resolves every target without a scheme (`/orders`) against one origin,
  // so a config's page list runs against any server (`url-gate.ts`).
  "base-url": { type: "string" },
  "storage-state": { type: "string" },
  "audit-origin": { type: "string", multiple: true },
  "init-script": { type: "string" },
  session: { type: "string" },
  "session-idle-timeout": { type: "string" },
  // Strict mode (ADR-0001's `redactInput`): no field value and no rich-text
  // editor content in any output. A page flag because it governs every read
  // of the page, the act commands' diffs included — and per run, not per
  // browser, so a reused `--session` can't carry it from one invocation into
  // the next.
  "redact-input": { type: "boolean" },
};

export const OUTPUT_FLAGS: Options = {
  format: { type: "string", short: "f" },
  output: { type: "string", short: "o" },
  quiet: { type: "boolean", short: "q" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// Every command accepts these so an a11y.config.json can seed its flags (the
// `defaults` block). run.ts discovers + merges the config after parsing.
export const CONFIG_FLAGS: Options = {
  config: { type: "string" },
  "no-config": { type: "boolean" },
};

// `--root <selector>`: read one element and what it holds instead of the whole
// page. Every command that reads a tree takes it. The native reads cut
// Chromium's accessibility tree at the element (`browser`'s `rootSelector`);
// `tabs` and `timeline`, the two in-page walks, start their walk there.
export const ROOT_FLAGS: Options = {
  root: { type: "string" },
};

// `--exclude <selector>`: leave an element and everything under it out of the
// read. Every command that reads a tree takes it, and the act commands do too,
// for the reads their diff compares. `snapshot` doesn't: like a root, what
// each page leaves out is recorded in the config, so two captures of one
// config always agree (`assertExcludeApplies`).
export const EXCLUDE_FLAGS: Options = {
  exclude: { type: "string", multiple: true },
};

export const AUDIT_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...OUTPUT_FLAGS,
  ...CONFIG_FLAGS,
  ...ROOT_FLAGS,
  ...EXCLUDE_FLAGS,
  rules: { type: "string" },
  "fail-on": { type: "string" },
  "no-annotate": { type: "boolean" },
};

// inspect renders the tree, so it (and only it, among the gate commands)
// takes --include-generic — audit accepting-but-ignoring it would be worse
// than the strict parser rejecting it.
export const INSPECT_FLAGS: Options = {
  ...AUDIT_FLAGS,
  "include-generic": { type: "boolean" },
  "no-states": { type: "boolean" },
};

export const VIEW_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...OUTPUT_FLAGS,
  ...CONFIG_FLAGS,
  ...ROOT_FLAGS,
  ...EXCLUDE_FLAGS,
  "include-generic": { type: "boolean" },
};

// `tree` prints the `{…}` states block, so it takes `--no-states` — and so
// do `tabs`, `inspect` and `snapshot`, the other commands whose text carries
// one. `outline` and `list` print no block and don't take it, which also keeps
// a config `defaults.states` from reaching them.
export const TREE_FLAGS: Options = {
  ...VIEW_FLAGS,
  "no-states": { type: "boolean" },
};

// `tabs` is the DOM holdout. Tab order is the one view the native tree cannot
// produce (it knows per-node `focusable`, but not the SEQUENCE — `tabindex`
// never reaches a native node), so `tabs` still runs the in-page walk, and
// its `--root` is where that walk starts.
//
// Identical to TREE_FLAGS. `--include-generic` is inert here (a generic
// container is never a tab stop) but `outline`, `list`, and `snapshot`
// accept-and-ignore it too — dropping it from this one command would make the
// surface arbitrary, and is not a change this PR set out to make.
export const TABS_FLAGS: Options = {
  ...TREE_FLAGS,
};

// `timeline start <url>` records from a root, as `tabs` reads from one: the
// recorder is an in-page walk too (ADR-0002). `stop` reads `--format` /
// `--output`; each subcommand ignores the other's flags, so a config
// `defaults` key that seeds both can't break either.
export const TIMELINE_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...OUTPUT_FLAGS,
  ...CONFIG_FLAGS,
  ...ROOT_FLAGS,
};

// The act commands. `interact` takes an ordered, repeatable --step; the sugar
// verbs take one target apiece and share the same machinery.
export const INTERACT_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...OUTPUT_FLAGS,
  ...CONFIG_FLAGS,
  ...EXCLUDE_FLAGS,
  step: { type: "string", multiple: true },
  "step-settle": { type: "string" },
};

// All three sugar verbs parse --text, but only `type` accepts it: click/focus
// REJECT it by name ("--text applies to `type`") instead of leaving the strict
// parser to answer a sibling command's flag with a wall of positional-argument
// advice. Rejecting-with-the-remedy beats both ignoring it and a generic parse
// error; the help text advertises it only where it works.
export const ACT_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...OUTPUT_FLAGS,
  ...CONFIG_FLAGS,
  ...EXCLUDE_FLAGS,
  role: { type: "string" },
  name: { type: "string" },
  nth: { type: "string" },
  text: { type: "string" },
  "step-settle": { type: "string" },
};

// install is a setup command: no browser/output/emulation flags — it
// downloads a browser, it doesn't drive one.
export const INSTALL_FLAGS: Options = {
  ...CONFIG_FLAGS,
  channel: { type: "string" },
  version: { type: "string" },
  force: { type: "boolean" },
  quiet: { type: "boolean", short: "q" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// login is a narrow, interactive command: no format/output/emulation/auth
// flags — it forces headful and writes a session file.
export const LOGIN_FLAGS: Options = {
  ...CONFIG_FLAGS,
  save: { type: "string" },
  "base-url": { type: "string" },
  "wait-until": { type: "string" },
  settle: { type: "string" },
  timeout: { type: "string" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// show-report serves a folder of test records: no page, no browser session,
// no report to format.
export const SHOW_REPORT_FLAGS: Options = {
  ...CONFIG_FLAGS,
  port: { type: "string" },
  "no-open": { type: "boolean" },
  quiet: { type: "boolean", short: "q" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// session is a lifecycle command: list, stop, stop-all daemon sessions. It has
// no page flags — it never launches a browser itself.
export const SESSION_FLAGS: Options = {
  ...CONFIG_FLAGS,
  ...OUTPUT_FLAGS,
  strict: { type: "boolean" },
};

// snapshot audits a config-/env-supplied page set and writes the JSON artifact.
export const SNAPSHOT_FLAGS: Options = {
  ...PAGE_FLAGS,
  ...CONFIG_FLAGS,
  // No `root`: a snapshot reads each page at its own `urls[].rootSelector`
  // (else `defaults.root`). A typed `--root` is refused by name before the
  // parser sees it (`assertRootApplies`). No `exclude` for the same reason
  // (`urls[].exclude`, `defaults.exclude`; `assertExcludeApplies`).
  "include-generic": { type: "boolean" },
  // Field values in the artifact's views. Opt-in: an artifact is committed and
  // posted, so what users typed stays out unless a run asks for it.
  values: { type: "boolean" },
  // The tree view's `{…}` states blocks, on by default: an artifact records
  // which way it was captured (`meta.states`), so `diff` can warn on a pair
  // captured differently.
  "no-states": { type: "boolean" },
  rules: { type: "string" },
  md: { type: "boolean" },
  format: { type: "string", short: "f" },
  only: { type: "string" },
  baseline: { type: "string" },
  "update-baseline": { type: "boolean" },
  "fail-on": { type: "string" },
  output: { type: "string", short: "o" },
  quiet: { type: "boolean", short: "q" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

// diff is pure — two JSON files in, no browser, so no browser flags.
export const DIFF_FLAGS: Options = {
  ...CONFIG_FLAGS,
  "fail-on": { type: "string" },
  baseline: { type: "string" },
  "ignore-view-line": { type: "string", multiple: true },
  explain: { type: "boolean" },
  only: { type: "string" },
  "max-lines": { type: "string" },
  "max-pages": { type: "string" },
  format: { type: "string", short: "f" },
  output: { type: "string", short: "o" },
  quiet: { type: "boolean", short: "q" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

export const LIST_CATEGORIES = [
  "heading",
  "link",
  "button",
  "form",
  "landmark",
  "image",
] as const;
export type ListCategory = (typeof LIST_CATEGORIES)[number];

// Everything except `--root` and `--exclude`: `snapshot` lists exactly this,
// since it refuses both, and listing one a command rejects would promise
// scoping that never applies.
export const SHARED_FLAG_HELP_PAGE = `  --device <name>        Emulate a device, e.g. "iPhone 13"
  --viewport <WxH>       e.g. 1280x800
  --locale <tag>         The page's language, e.g. fr-FR (dates, numbers and
                         text it formats read as that reader hears them)
  --timezone-id <zone>   The page's time zone, e.g. Asia/Tokyo
  --wait-until <state>   load|domcontentloaded|networkidle|commit (default: load)
  --settle <ms>          Extra wait after load            (default: 0)
  --timeout <ms>         Navigation timeout               (default: 30000)
  --base-url <url>       Resolve every target with no scheme (/orders)
                         against this http(s) URL, e.g. http://localhost:3000
  -f, --format <fmt>     pretty | json                    (default: pretty)
  -o, --output <file>    Write the report to a file (progress stays on stderr)
  --headful              Show the browser window
  --storage-state <file> Audit as a logged-in user, using a saved session
                         (create it with: real-a11y login <url> --save <file>)
  --audit-origin <origin>  Extra origin allowed under --storage-state
                         (repeatable; defaults to the target's own origin)
  --init-script <file>   Run this script in the page before its own, on
                         every load (e.g. to set sessionStorage)
  --cdp <endpoint>       Attach to a running Chrome — the interactive way to
                         audit a login (no emulation flags over CDP)
  --chrome-path <file>   Browser binary to launch (default: the Chrome from
                         'real-a11y install', else Playwright's Chromium)
  --redact-input         Strict mode: withhold EVERY field value and all
                         rich-text editor content, not just sensitive fields
  --config <file>        a11y.config.json (auto-discovered in cwd) — its
                         "defaults" seed any flag you don't pass
  --no-config            Ignore an auto-discovered config
  -q, --quiet            Suppress progress
  --verbose              Extra diagnostics on stderr`;

const EXCLUDE_FLAG_HELP = `  --exclude <selector>   Leave out every element that matches, with all it
                         holds (repeatable; the output says what went)`;

/** The act commands, which refuse `--root`. */
export const SHARED_FLAG_HELP_ACT = `${EXCLUDE_FLAG_HELP}
${SHARED_FLAG_HELP_PAGE}`;

/** `tabs` only. `timeline`, the other in-page walk, words its own `--root`. */
export const SHARED_FLAG_HELP_ROOT = `  --root <selector>      Scope the tab-order walk         (default: body)
${SHARED_FLAG_HELP_ACT}`;

/** The commands that read Chromium's accessibility tree and can cut it at an
 *  element: `audit`, `inspect`, `tree`, `outline` and `list`. */
export const SHARED_FLAG_HELP_READ_ROOT = `  --root <selector>      Read one element and what it holds, not the whole
                         page (first match in the page's own document)
${SHARED_FLAG_HELP_ACT}`;
