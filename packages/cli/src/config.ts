/**
 * `a11y.config.json` — "your policy lives in your repo". Strict JSON (no JS
 * config, no eval), hand-validated and **fail-closed**: an unknown or typo'd
 * key is a hard error, because a silently-ignored `"failon"` must never
 * un-gate CI. The file is repo-controlled, so it's low-trust — hence the size
 * / page caps and the redact-pattern compile check.
 *
 * The `defaults` block seeds flag values for EVERY command (the Jest/ESLint
 * model): each key mirrors a flag, and `resolveConfig` + `mergeDefaults` turn
 * a default into a "virtual flag" so the command's own parser validates the
 * value — precedence is `flag > env > defaults > built-in`. Load-time checks
 * here are structural (allowlist + coarse type, plus the cheap rule/failOn
 * enums); the finer value validation happens when the virtual flag hits its
 * parser at command time.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { ALL_RULES, type A11yRule } from "@real-a11y-dev/audit";

import { CliError, type FailOn } from "./exit.js";
import { parsePageInitScript, parsePageStorageState } from "./page-paths.js";

export interface ConfigPage {
  /**
   * The page's identity — the diff/baseline join key. Defaults to the URL's
   * path (see `pageIdOf`), which is right for almost every route.
   *
   * Set it explicitly to collapse routes the path separates (a paginated list,
   * say) or to separate ones it collides (two sites both rooted at `/`).
   */
  id?: string;
  /** Display label. Free to change — it is not the join key. Defaults to `url`. */
  name: string;
  url: string;
  rootSelector?: string;
  /** CSS selectors for what to leave out of this page, beside
   *  `defaults.exclude` or a typed `--exclude`. */
  exclude?: string[];
  /** Repo-relative path for SARIF file anchoring (phase 2 reporters). */
  sourcePath?: string;
  /**
   * The saved session this page is read with, in place of
   * `defaults.storageState`: an absolute path (resolved against the config's
   * directory at load), or `null` to read the page signed out even when the
   * default sets a session. Absent means the page takes the run's own.
   */
  storageState?: string | null;
  /**
   * A script run in this page before its own, after the run's
   * (`defaults.initScript` or a typed `--init-script`): an absolute path
   * (resolved against the config's directory at load), or `null` to leave
   * `defaults.initScript` out of this page. Absent means the page runs only
   * the run's own.
   */
  initScript?: string | null;
}

/** Project-wide flag defaults. Each key mirrors a CLI flag; see KEY_TO_FLAG. */
export interface A11yDefaults {
  /** `--base-url`: what a `url` with no scheme (`/orders`) resolves against. */
  baseUrl?: string;
  session?: string;
  sessionIdleTimeout?: number;
  root?: string;
  /** `--exclude`: CSS selectors for what every page leaves out. */
  exclude?: string[];
  device?: string;
  viewport?: string;
  /** `--locale`: the page's language, a BCP 47 tag such as `"fr-FR"`. */
  locale?: string;
  /** `--timezone-id`: the page's time zone, an IANA name such as `"Asia/Tokyo"`. */
  timezoneId?: string;
  waitUntil?: string;
  settleMs?: number;
  stepSettleMs?: number;
  timeoutMs?: number;
  headful?: boolean;
  storageState?: string;
  /** `--init-script`: a script run before each page's own, on every load. */
  initScript?: string;
  auditOrigins?: string[];
  format?: string;
  rules?: A11yRule[];
  failOn?: FailOn;
  annotate?: boolean;
  includeGeneric?: boolean;
  baseline?: string;
  ignoreViewLine?: string[];
  maxLines?: number;
  maxPages?: number;
  explain?: boolean;
  /** `--redact-input`: withhold every field value and all editor content. */
  redactInput?: boolean;
  /** `snapshot --values`: field values in the artifact's views. */
  values?: boolean;
  /**
   * The `{…}` states block in tree and tab text, on by default. Only `false`
   * means anything: it seeds `--no-states`.
   */
  states?: boolean;
}

export interface A11yConfig {
  /** The project's audit targets. Empty when the config only sets `defaults` —
   *  `snapshot`/`diff` and a bare `audit` fall back to this list. */
  urls: ConfigPage[];
  /** Always present (possibly empty). Top-level rules/failOn/device fold in. */
  defaults: A11yDefaults;
  redact?: string[];
  /** Directory the config lives in — relative page/path defaults resolve here. */
  dir: string;
}

const MAX_BYTES = 1_000_000;
const MAX_PAGES = 100;
// Top-level: `urls` + `defaults` + `redact`, plus `pages` (legacy alias for
// `urls`) and rules/failOn/device kept as back-compat shorthand for `defaults`.
const TOP_KEYS = new Set([
  "urls",
  "pages",
  "defaults",
  "redact",
  "rules",
  "failOn",
  "device",
]);
const URL_KEYS = new Set([
  "id",
  "name",
  "url",
  "rootSelector",
  "exclude",
  "sourcePath",
  "storageState",
  "initScript",
]);
const RULE_SET: ReadonlySet<string> = new Set(ALL_RULES);

// Coarse types validated at load; "rules"/"failOn" get the extra enum check.
const DEFAULT_TYPES = {
  baseUrl: "string",
  root: "string",
  exclude: "string[]",
  device: "string",
  viewport: "string",
  locale: "string",
  timezoneId: "string",
  waitUntil: "string",
  settleMs: "number",
  stepSettleMs: "number",
  timeoutMs: "number",
  headful: "boolean",
  storageState: "string",
  initScript: "string",
  auditOrigins: "string[]",
  format: "string",
  rules: "rules",
  failOn: "failOn",
  annotate: "boolean",
  includeGeneric: "boolean",
  baseline: "string",
  ignoreViewLine: "string[]",
  maxLines: "number",
  maxPages: "number",
  session: "string",
  sessionIdleTimeout: "number",
  explain: "boolean",
  redactInput: "boolean",
  values: "boolean",
  states: "boolean",
} as const;
const DEFAULT_KEYS: ReadonlySet<string> = new Set(Object.keys(DEFAULT_TYPES));

function rejectUnknown(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  where: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new CliError(
        `unknown key "${key}" in ${where}`,
        `valid keys: ${[...allowed].join(", ")}`,
      );
    }
  }
}

function asString(v: unknown, where: string): string {
  if (typeof v !== "string") throw new CliError(`${where} must be a string`);
  return v;
}

export function asStringArray(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.some((e) => typeof e !== "string")) {
    throw new CliError(`${where} must be an array of strings`);
  }
  return v as string[];
}

function validateRules(v: unknown, where: string): A11yRule[] {
  if (!Array.isArray(v)) throw new CliError(`${where} must be an array`);
  for (const rule of v) {
    if (typeof rule !== "string" || !RULE_SET.has(rule)) {
      throw new CliError(
        `unknown rule ${JSON.stringify(rule)} in ${where}`,
        `valid rules: ${ALL_RULES.join(", ")}`,
      );
    }
  }
  return v as A11yRule[];
}

function validateFailOn(v: unknown, where: string): FailOn {
  if (v !== "error" && v !== "warning" && v !== "never") {
    throw new CliError(
      `${where} must be error, warning, or never — got ${JSON.stringify(v)}`,
    );
  }
  return v;
}

/** A numeric `defaults` value: any finite number, except that
 *  `sessionIdleTimeout` must be a positive integer of milliseconds. */
function validateNumberDefault(key: string, v: unknown, where: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new CliError(`${where} must be a number`);
  }
  if (key !== "sessionIdleTimeout") return v;
  if (!Number.isInteger(v) || v <= 0) {
    throw new CliError(
      `${where} must be a positive integer number of milliseconds`,
    );
  }
  // Match the command-line `--session-idle-timeout` behaviour: values above
  // the documented one-hour cap are clamped, not rejected.
  return v > 3_600_000 ? 3_600_000 : v;
}

/** Structural validation of a `defaults` object (allowlist + coarse type). The
 * command parsers do the finer value validation via the virtual-flag merge. */
function validateDefaults(raw: unknown): A11yDefaults {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new CliError('"defaults" must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  rejectUnknown(obj, DEFAULT_KEYS, "defaults");
  const out: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(DEFAULT_TYPES)) {
    const v = obj[key];
    if (v === undefined) continue;
    const where = `defaults.${key}`;
    switch (kind) {
      case "string":
        out[key] = asString(v, where);
        break;
      case "boolean":
        if (typeof v !== "boolean") {
          throw new CliError(`${where} must be true or false`);
        }
        out[key] = v;
        break;
      case "number":
        out[key] = validateNumberDefault(key, v, where);
        break;
      case "string[]":
        out[key] = asStringArray(v, where);
        break;
      case "rules":
        out[key] = validateRules(v, where);
        break;
      case "failOn":
        out[key] = validateFailOn(v, where);
        break;
    }
  }
  return out as A11yDefaults;
}

/** A `urls` entry is either a bare URL string (name defaults to the URL) or an
 *  object with `url` plus an optional
 *  `name`/`rootSelector`/`exclude`/`sourcePath`/`storageState`/`initScript`. */
function parseUrlEntry(raw: unknown, where: string, dir: string): ConfigPage {
  if (typeof raw === "string") return { name: raw, url: raw };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new CliError(
      `${where} must be a URL string or an object with a "url"`,
    );
  }
  const p = raw as Record<string, unknown>;
  rejectUnknown(p, URL_KEYS, where);
  const url = asString(p.url, `${where}.url`);
  const page: ConfigPage = {
    name: p.name !== undefined ? asString(p.name, `${where}.name`) : url,
    url,
  };
  if (p.id !== undefined) {
    // Empty is rejected rather than treated as absent. Callers test it two
    // ways — `id ?? derive()` keeps `""`, `id ? … : derive()` drops it — so an
    // empty id made a page's identity depend on which branch read it (a page
    // that loaded derived one; the same page failing to open kept `""` and
    // tripped the "no id" guard). One rule, at the edge, and both agree.
    page.id = asString(p.id, `${where}.id`);
    if (page.id.length === 0) {
      throw new CliError(
        `${where}.id must not be empty — omit it to derive the id from the url`,
      );
    }
  }
  if (p.rootSelector !== undefined) {
    page.rootSelector = asString(p.rootSelector, `${where}.rootSelector`);
  }
  if (p.exclude !== undefined) {
    page.exclude = asStringArray(p.exclude, `${where}.exclude`);
  }
  if (p.sourcePath !== undefined) {
    page.sourcePath = asString(p.sourcePath, `${where}.sourcePath`);
  }
  if (p.storageState !== undefined) {
    page.storageState = parsePageStorageState(
      p.storageState,
      `${where}.storageState`,
      dir,
    );
  }
  if (p.initScript !== undefined) {
    page.initScript = parsePageInitScript(
      p.initScript,
      `${where}.initScript`,
      dir,
    );
  }
  return page;
}

/** Read `abs` and parse it as a JSON object, enforcing the size cap first. */
function readConfigObject(abs: string): Record<string, unknown> {
  let raw: string;
  try {
    if (statSync(abs).size > MAX_BYTES) {
      throw new CliError(`config is larger than 1 MB: ${abs}`);
    }
    raw = readFileSync(abs, "utf8");
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(`config file not found or unreadable: ${abs}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError(`config is not valid JSON: ${abs}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError(`config must be a JSON object: ${abs}`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * The config's page list. `urls` is optional: a config can set only `defaults`
 * (for `audit` etc.). `pages` is the legacy alias; `urls` wins if both are
 * present. The key name (`urls` vs `pages`) rides into the error messages so
 * they stay accurate.
 */
function parseUrlList(c: Record<string, unknown>, dir: string): ConfigPage[] {
  const listKey = c.urls !== undefined ? "urls" : "pages";
  const rawList = c.urls !== undefined ? c.urls : c.pages;
  if (rawList === undefined) return [];
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new CliError(
      `config "${listKey}" must be a non-empty array of URLs (a string, or an object with a "url")`,
    );
  }
  if (rawList.length > MAX_PAGES) {
    throw new CliError(
      `config "${listKey}" has ${rawList.length} entries — the cap is ${MAX_PAGES}`,
    );
  }
  return rawList.map((raw, i) => parseUrlEntry(raw, `${listKey}[${i}]`, dir));
}

export function loadConfig(path: string): A11yConfig {
  const abs = resolve(path);
  const c = readConfigObject(abs);
  rejectUnknown(c, TOP_KEYS, "a11y.config.json");

  const urls = parseUrlList(c, dirname(abs));

  const defaults: A11yDefaults =
    c.defaults !== undefined ? validateDefaults(c.defaults) : {};

  // Back-compat: top-level rules/failOn/device are shorthand for defaults.*.
  // `defaults` wins if a key is set in both.
  if (c.rules !== undefined && defaults.rules === undefined) {
    defaults.rules = validateRules(c.rules, "rules");
  }
  if (c.failOn !== undefined && defaults.failOn === undefined) {
    defaults.failOn = validateFailOn(c.failOn, '"failOn"');
  }
  if (
    c.device !== undefined &&
    c.device !== null &&
    defaults.device === undefined
  ) {
    defaults.device = asString(c.device, '"device"');
  }

  const config: A11yConfig = { urls, defaults, dir: dirname(abs) };

  if (c.redact !== undefined) {
    if (!Array.isArray(c.redact)) {
      throw new CliError('"redact" must be an array of regex strings');
    }
    for (const pattern of c.redact) {
      if (typeof pattern !== "string") {
        throw new CliError('"redact" entries must be strings');
      }
      try {
        // Compile-check now so a bad pattern fails at load, not mid-run.
        new RegExp(pattern);
      } catch {
        throw new CliError(
          `invalid regex in "redact": ${JSON.stringify(pattern)}`,
        );
      }
    }
    config.redact = c.redact as string[];
  }

  return config;
}

// ── discovery + the virtual-flag merge ───────────────────────────────────────

type ConfigFlags = { config?: unknown; "no-config"?: unknown };

/** The auto-discovered filename. Exported so the diagnostic and the docs can't
 *  drift from what is actually stat'd. */
export const CONFIG_FILENAME = "a11y.config.json";

/**
 * How this run arrived at a config — or didn't.
 *
 * Separated from loading because the interesting case is `absent`, which has no
 * file to report and is the one users get stuck on: discovery stats the current
 * directory and nothing else, so running from a subdirectory silently gets no
 * config and every default silently reverts. Modelling it means the diagnostic
 * can name the exact path that was checked instead of the shape of the rule.
 */
export type ConfigSource =
  | { kind: "flag"; path: string }
  | { kind: "skipped" }
  | { kind: "discovered"; path: string }
  | { kind: "absent"; searched: string };

/** --config <file> wins; --no-config skips; else auto-discover in cwd (no
 * upward walk in v1 — you inherit only a config in the directory you run from). */
export function configSource(flags: ConfigFlags): ConfigSource {
  if (typeof flags.config === "string") {
    return { kind: "flag", path: flags.config };
  }
  if (flags["no-config"] === true) return { kind: "skipped" };
  return existsSync(CONFIG_FILENAME)
    ? { kind: "discovered", path: CONFIG_FILENAME }
    : { kind: "absent", searched: resolve(CONFIG_FILENAME) };
}

function discoverConfigPath(flags: ConfigFlags): string | undefined {
  const source = configSource(flags);
  return source.kind === "flag" || source.kind === "discovered"
    ? source.path
    : undefined;
}

/**
 * One `--verbose` line saying where the config came from.
 *
 * Paths are absolute on purpose. The failure this exists for is a config that
 * *is* on disk but not where the command ran from, and a relative path is
 * exactly as ambiguous as printing nothing — "a11y.config.json" is what the user
 * already believes they have.
 *
 * The `absent` line also states the rule and the way out, because knowing the
 * path that was checked doesn't tell you that no other path ever will be.
 */
export function describeConfigSource(source: ConfigSource): string {
  switch (source.kind) {
    case "flag":
      return `config: ${resolve(source.path)} (from --config)`;
    case "skipped":
      return "config: skipped (--no-config); built-in defaults only";
    case "discovered":
      return `config: ${resolve(source.path)} (auto-discovered)`;
    case "absent":
      return (
        `config: none found — looked for ${source.searched}\n` +
        `  auto-discovery checks the directory you run from and does not walk upward, ` +
        `so a config in a parent directory is not picked up. Pass --config <file> to name one.`
      );
  }
}

let configCache: { path: string; config: A11yConfig } | undefined;

/** Discover + load the config once, memoized by resolved path — so run.ts's
 * defaults merge and `resolvePageList` don't parse the file twice. Returns the
 * config plus its path (snapshot needs the path for SARIF anchoring). */
export function resolveConfig(
  flags: ConfigFlags,
): { config: A11yConfig; path: string } | undefined {
  const rel = discoverConfigPath(flags);
  if (!rel) return undefined;
  const abs = resolve(rel);
  if (configCache?.path !== abs) {
    configCache = { path: abs, config: loadConfig(rel) };
  }
  return { config: configCache.config, path: abs };
}

/** Test-only: drop the memoized config (each test uses a fresh temp file). */
export function clearConfigCache(): void {
  configCache = undefined;
}

// Config key → the parseArgs flag name (kebab). Identity for the rest.
const KEY_TO_FLAG: Record<string, string> = {
  baseUrl: "base-url",
  waitUntil: "wait-until",
  settleMs: "settle",
  stepSettleMs: "step-settle",
  timeoutMs: "timeout",
  timezoneId: "timezone-id",
  storageState: "storage-state",
  initScript: "init-script",
  auditOrigins: "audit-origin",
  failOn: "fail-on",
  includeGeneric: "include-generic",
  ignoreViewLine: "ignore-view-line",
  maxLines: "max-lines",
  maxPages: "max-pages",
  sessionIdleTimeout: "session-idle-timeout",
  annotate: "no-annotate",
  redactInput: "redact-input",
  states: "no-states",
};
/** The set of parseArgs flag names a config default can populate — every
 * DEFAULT_KEYS entry mapped through KEY_TO_FLAG. Exported for the lockstep test
 * that asserts each is a real flag. */
export const DEFAULTABLE_FLAGS: readonly string[] = [...DEFAULT_KEYS].map(
  (k) => KEY_TO_FLAG[k] ?? k,
);

// Path-valued defaults resolve relative to the config file's dir, so a
// committed config is portable regardless of the cwd a command runs from.
const PATH_KEYS = new Set(["storageState", "initScript", "baseline"]);

// Some flags are mutually exclusive with a config-settable flag: when the user
// explicitly passes the trigger flag (left), seeding the excluded default
// (right) would trip the command's own guard and hard-error, blaming a flag the
// user never typed — a config default defeating an explicit one. So an explicit
// trigger suppresses those defaults. Mirrors the guards in parseOpenOptions
// (`--cdp` vs emulation), sessionFlags (`--cdp` vs `--storage-state`), and
// snapshot's `--md`/`--format` and `--update-baseline`/`--format` (it writes
// no report to format). Triggers are never config-settable themselves.
const EXCLUDED_BY: Record<string, readonly string[]> = {
  // `init-script` is the odd one: a typed one runs fine beside `--cdp`, in the
  // tab it opens. A config's doesn't, so a committed config can't choose
  // script to run in the user's own signed-in browser.
  cdp: [
    "device",
    "viewport",
    "locale",
    "timezone-id",
    "headful",
    "storage-state",
    "init-script",
  ],
  md: ["format"],
  "update-baseline": ["format"],
};

// What `--cdp` takes from the attached browser in place of each default it
// excludes. Not silent: `droppedByCdp` + `run.ts` name each one dropped,
// because one of them changes what the run audits rather than how — without
// `storageState`, a browser that isn't signed in audits the logged-out page.
const CDP_REUSES: Record<string, CdpDroppedDefault["reuses"]> = {
  device: "window",
  viewport: "window",
  locale: "language",
  "timezone-id": "time zone",
  headful: "window",
  "storage-state": "session",
  "init-script": "nothing",
};

/**
 * Every flag whose explicit presence beside `--cdp` gets the run refused: the
 * excluded ones (`parseOpenOptions` for emulation, `sessionFlags` for
 * `--storage-state`) and `--chrome-path` (`parseOpenOptions`). No warning is
 * printed in front of those errors — there is no run for it to describe.
 * Exported for the lockstep test against `parseOpenOptions`.
 */
export const REFUSED_BESIDE_CDP: readonly string[] = [
  ...EXCLUDED_BY.cdp!.filter((flag) => flag !== "init-script"),
  "chrome-path",
];

/** One set config default, as the flag it seeds and the value it seeds. */
interface DefaultEntry {
  /** As the config names it — e.g. `"storageState"`. */
  key: string;
  /** The parseArgs flag it seeds — e.g. `"storage-state"`. */
  flag: string;
  val: unknown;
}

/**
 * Each set default in `config` as the flag it would seed — the one mapping
 * both {@link mergeDefaults} and {@link droppedByCdp} read, so the two can't
 * disagree about which flag a key is.
 */
function defaultEntries(config: A11yConfig): DefaultEntry[] {
  const out: DefaultEntry[] = [];
  const d = config.defaults as Record<string, unknown>;
  for (const key of Object.keys(d)) {
    const val = d[key];
    if (val === undefined) continue;
    // A key that maps to a `no-` flag (`annotate` → `--no-annotate`, `states`
    // → `--no-states`) is the positive form of a negated flag: only `false`
    // seeds anything. Read from KEY_TO_FLAG, so the next negated key needs no
    // second list here.
    const negated = KEY_TO_FLAG[key];
    if (negated?.startsWith("no-")) {
      if (val === false) out.push({ key, flag: negated, val: true });
      continue;
    }
    out.push({ key, flag: KEY_TO_FLAG[key] ?? key, val });
  }
  return out;
}

/**
 * Merge a config's `defaults` into the parsed flags as "virtual flags": for
 * each default whose flag is unset, inject the value in the flag's raw shape so
 * the command's own parser validates it. Mutates `values`.
 *
 * A default is only seeded when it (1) is a flag the running command actually
 * declares (`declared`) — so a default can't reach a command whose parser would
 * reject the equivalent flag (e.g. emulation into the desktop-only `login`); (2)
 * isn't suppressed by a mutually-exclusive explicit flag; and (3) is unset. That
 * keeps precedence honest: `flag > default`, and a config default never reaches
 * or defeats a flag the CLI itself wouldn't accept for that command.
 */
export function mergeDefaults(
  values: Record<string, unknown>,
  config: A11yConfig,
  declared: ReadonlySet<string>,
): ReadonlySet<string> {
  // Flags the user explicitly passed suppress the config defaults they exclude.
  const suppressed = new Set<string>();
  for (const [trigger, excluded] of Object.entries(EXCLUDED_BY)) {
    if (values[trigger] !== undefined) {
      for (const flag of excluded) suppressed.add(flag);
    }
  }
  const seedable = (flag: string): boolean =>
    declared.has(flag) && !suppressed.has(flag) && values[flag] === undefined;

  // Which flags this call filled in. A seeded value is indistinguishable from a
  // typed one once it lands in `values`, but the difference matters wherever a
  // flag means "the user deliberately overrode something for this run" — see
  // `audit`'s `--root` vs. a per-URL `rootSelector`.
  const seeded = new Set<string>();
  for (const { key, flag, val } of defaultEntries(config)) {
    if (!seedable(flag)) continue;
    if (key === "rules") values[flag] = (val as string[]).join(",");
    else if (Array.isArray(val)) values[flag] = val as string[];
    else if (typeof val === "number") values[flag] = String(val);
    else if (PATH_KEYS.has(key) && typeof val === "string") {
      values[flag] = resolve(config.dir, val);
    } else values[flag] = val as string | boolean;
    seeded.add(flag);
  }
  return seeded;
}

/** A config default `--cdp` kept out of the run, and what replaced it. */
export interface CdpDroppedDefault {
  /** As the config names it — e.g. `"storageState"`. */
  key: string;
  /** What the attached browser supplies in its place. */
  reuses: "window" | "language" | "time zone" | "session" | "nothing";
}

/**
 * The config defaults an explicit `--cdp` keeps out of this run (see
 * {@link EXCLUDED_BY}): each the running command declares and the config sets.
 * A `false` (`"headful": false`) is left off — dropping it changes nothing.
 *
 * Empty when there is no run to describe: no `--cdp`, an empty one (which
 * `parseOpenOptions` refuses), or a flag typed beside it that the command's
 * own guards refuse ({@link REFUSED_BESIDE_CDP}). Same answer before or after
 * {@link mergeDefaults}, which never seeds these.
 */
export function droppedByCdp(
  values: Record<string, unknown>,
  config: A11yConfig,
  declared: ReadonlySet<string>,
): CdpDroppedDefault[] {
  if (typeof values.cdp !== "string" || values.cdp === "") return [];
  if (REFUSED_BESIDE_CDP.some((flag) => values[flag] !== undefined)) return [];
  const out: CdpDroppedDefault[] = [];
  for (const { key, flag, val } of defaultEntries(config)) {
    const reuses = CDP_REUSES[flag];
    // A typed `--init-script` replaces the default rather than --cdp dropping
    // it, so there is nothing to warn about.
    const typed = values[flag] !== undefined;
    if (reuses && val !== false && declared.has(flag) && !typed) {
      out.push({ key, reuses });
    }
  }
  return out;
}
