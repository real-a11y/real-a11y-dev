/** Shared target/flag plumbing for the browser-driving commands. */

import type { BrowserSession, InitScript } from "@real-a11y-dev/browser";
import { readInitScript } from "@real-a11y-dev/browser";
import {
  DEFAULT_ROOT,
  pageIdOf,
  redactUrl,
  scopeId,
  shownSelector,
} from "@real-a11y-dev/snapshot";

import { type FlagValues, parseOpenOptions } from "../args.js";
import { asStringArray, resolveConfig, type ConfigPage } from "../config.js";
import { CliError } from "../exit.js";
import { assertWritableTarget } from "../output.js";
import { parsePageInitScript, parsePageStorageState } from "../page-paths.js";
import type { PageReport } from "../render/json.js";
import {
  noteCrossOrigin,
  openPage,
  proxyFromEnv,
  type RootFrom,
  type SessionFlags,
} from "../session.js";
import { validateStorageStatePath } from "../storage-state.js";
import {
  assertAllowedUrl,
  assertFinalUrl,
  baseUrlOf,
  normalizeTarget,
} from "../url-gate.js";

export interface Target {
  /** Normalized absolute URL (paths become file: URLs). */
  url: string;
  /**
   * Display label. Settled once by {@link resolvePageList} so every command
   * shows the same page the same way.
   *
   * **No longer the fingerprint page component** — that is the page's id now,
   * derived from the redacted url (see `pageIdOf`). While the two were one
   * field, renaming a config entry silently changed every finding's identity
   * and un-suppressed its baseline. Only the fallback survives: a URL with no
   * route (a `data:` document) has no id to derive, and the label is what's
   * left.
   */
  name: string;
  /** True when this is a file: target the gate approved. */
  fileApproved: boolean;
}

/**
 * The page identity every command fingerprints and joins under.
 *
 * One function because the alternative was tried and drifted: `audit` and
 * `inspect` derived from the LANDED url (`opened.url`) while `snapshot` handed
 * `buildSnapshotPage` the REQUESTED one, so any redirect that changed the path
 * (`/` → `/en`) gave a single finding two different "stable" ids depending on
 * which command reported it — the exact divergence page identity exists to
 * close, reintroduced one call site over.
 *
 * **Requested, not landed.** The landed address is where the findings came from
 * and stays in `page.url` for that reason, but identity must not move when a
 * redirect is added or removed later — that is the same rename-sensitivity in
 * another costume. What the user declared is the stable thing.
 *
 * **Qualified by the root a read was scoped to.** A page read at `main` is
 * not the page a whole-document read of the same URL is, so its derived id
 * carries the root (`scopeId`), and a finding inside it fingerprints the same
 * from `audit --root main` as from a `snapshot` of a route whose
 * `rootSelector` is `main`. `body`, the whole document, adds nothing.
 *
 * Mirrors `buildSnapshotPage`'s own fallback chain exactly (explicit id →
 * derived from the redacted url → display label, the last two scoped by the
 * root), so the snapshot path, which derives inside the package, lands on the
 * same string.
 */
export function pageIdentityOf(
  target: Target,
  page?: ConfigPage,
  root: string = DEFAULT_ROOT,
): string {
  return (
    page?.id ?? scopeId(pageIdOf(redactUrl(target.url)) ?? target.name, root)
  );
}

/**
 * Normalize + admit every positional target, fail-fast before any browser
 * launches. Approving a file: target unlocks the engine's internal env gate
 * for this process (index.ts wiped any inherited value at startup).
 */
export function resolveTargets(
  positionals: readonly string[],
  flags: FlagValues,
): Target[] {
  if (positionals.length === 0) {
    throw new CliError(
      "no URL given",
      "usage: real-a11y <command> <url> — see --help",
    );
  }
  const baseUrl = baseUrlOf(flags);
  const targets = positionals.map((input) => {
    const url = normalizeTarget(input, baseUrl, true);
    const fileApproved = assertAllowedUrl(url, {
      source: "arg",
      allowFile: flags["allow-file"] === true,
    });
    return { url, name: redactUrl(url), fileApproved };
  });
  if (targets.some((t) => t.fileApproved)) {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
  } else {
    delete process.env.REAL_A11Y_MCP_ALLOW_FILE;
  }
  return targets;
}

export function singleTarget(
  positionals: readonly string[],
  flags: FlagValues,
  command: string,
): Target {
  if (positionals.length !== 1) {
    throw new CliError(
      `${command} takes exactly one URL (got ${positionals.length})`,
      `usage: real-a11y ${command} <url>`,
    );
  }
  return resolveTargets(positionals, flags)[0];
}

function parseEnvPages(env: string): ConfigPage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(env);
  } catch {
    throw new CliError("A11Y_PAGES is not valid JSON (expected [{name,url}])");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new CliError("A11Y_PAGES must be a non-empty [{name,url}] array");
  }
  return parsed.map((p, i) => {
    const o = p as Record<string, unknown>;
    if (typeof o?.name !== "string" || typeof o?.url !== "string") {
      throw new CliError(`A11Y_PAGES[${i}] needs string "name" and "url"`);
    }
    // `id` is optional here for the same reason it exists in the config: two
    // pages that resolve to one identity are refused, and without a way to
    // express an id on THIS page source the refusal would name a remedy the
    // user cannot reach. A11Y_PAGES is the documented drop-in for the CI guide,
    // so "rewrite it as a config file" is not an acceptable answer.
    if (o.id !== undefined && (typeof o.id !== "string" || o.id.length === 0)) {
      throw new CliError(
        `A11Y_PAGES[${i}].id must be a non-empty string`,
        'omit "id" to derive the page identity from the url',
      );
    }
    // `rootSelector` too, as a config entry carries it: dropped silently, a
    // page someone scoped here would be read whole, under an unscoped id.
    if (
      o.rootSelector !== undefined &&
      (typeof o.rootSelector !== "string" || o.rootSelector.length === 0)
    ) {
      throw new CliError(
        `A11Y_PAGES[${i}].rootSelector must be a non-empty string`,
        'omit "rootSelector" to read the whole page',
      );
    }
    return {
      ...(typeof o.id === "string" ? { id: o.id } : {}),
      name: o.name,
      url: o.url,
      ...(typeof o.rootSelector === "string"
        ? { rootSelector: o.rootSelector }
        : {}),
      ...(o.exclude === undefined
        ? {}
        : { exclude: asStringArray(o.exclude, `A11Y_PAGES[${i}].exclude`) }),
      ...envPagePaths(o, i),
    };
  });
}

/**
 * An `A11Y_PAGES` entry's path-valued keys, for the same reason it takes
 * `rootSelector`. Dropped silently, a `storageState` page meant to be read
 * signed in would be read signed out, and an `initScript` page in its default
 * state, each exiting 0. There is no config file here to resolve a relative
 * path against, so each resolves against the directory the command runs
 * from, as `--storage-state` and `--init-script` do.
 */
function envPagePaths(
  o: Record<string, unknown>,
  i: number,
): Pick<ConfigPage, "storageState" | "initScript"> {
  const out: Pick<ConfigPage, "storageState" | "initScript"> = {};
  if (o.storageState !== undefined) {
    out.storageState = parsePageStorageState(
      o.storageState,
      `A11Y_PAGES[${i}].storageState`,
      process.cwd(),
    );
  }
  if (o.initScript !== undefined) {
    out.initScript = parsePageInitScript(
      o.initScript,
      `A11Y_PAGES[${i}].initScript`,
      process.cwd(),
    );
  }
  return out;
}

/**
 * Settle a page's display/fingerprint name once, at the single point both
 * `audit` and `snapshot` read their pages from.
 *
 * The name is the `v1` fingerprint's page component and `diff`'s join key, so
 * the two commands MUST derive it identically or the same route fingerprints
 * differently depending on which command produced the artifact. Normalizing
 * here — rather than in each command's target construction — makes that true
 * by construction.
 *
 * `redactUrl` is the right normalizer for both jobs: a real config `name` isn't
 * a URL, so it passes through with only control characters sanitized, while a
 * name that defaulted to the URL is canonicalized *and* stripped of userinfo
 * and secret-looking query params — which otherwise rode into artifacts and
 * baselines under `name`, beside a carefully redacted `url`.
 */
function withSettledName(page: ConfigPage): ConfigPage {
  return {
    ...page,
    name:
      page.name === page.url
        ? redactTargetName(page.name)
        : redactUrl(page.name),
  };
}

/**
 * A name that defaulted to its target, redacted as the URL it is. `redactUrl`
 * redacts only a string it can parse, so a relative target (`/reset?token=…`,
 * under `--base-url`) would keep its secret: its query and fragment are
 * redacted against a placeholder origin instead, and the path stays as
 * written, the same label on every origin.
 */
function redactTargetName(name: string): string {
  const cut = name.search(/[?#]/);
  if (cut < 0 || /^[a-z][a-z0-9+.-]*:/i.test(name)) return redactUrl(name);
  const tail = new URL(
    redactUrl(new URL(name.slice(cut), "http://relative.invalid/").href),
  );
  const kept = name.slice(cut).startsWith("?") ? tail.search || "?" : "";
  return redactUrl(name.slice(0, cut)) + kept + tail.hash;
}

/**
 * The audit list in precedence order: positional URLs → `A11Y_PAGES` env → the
 * config `urls`. `source` is the url-gate source ("arg" for positionals, the
 * stricter "config" for env/config). `configPath` (absolute) is set only on the
 * config path — `sarif` anchors to it. Empty `pages` = nothing was supplied.
 * Shared by `audit` and `snapshot` so both resolve targets identically.
 *
 * Each page's `rootSelector` is settled here too, for the same reason its name
 * is: a page with none of its own takes the config's `defaults.root`, whatever
 * the page list came from, so both commands read one route at one root. (That
 * is why `audit` doesn't seed `--root` from `defaults`: a seeded flag reads as
 * typed, and a typed `--root` overrides every page's own selector. `snapshot`
 * takes no `--root` at all.)
 *
 * `defaults.exclude` is returned beside the pages rather than settled into
 * them: it adds to a page's own list instead of standing in for a missing one,
 * and on `audit` a typed `--exclude` replaces it (`excludeOf`).
 */
export function resolvePageList(
  positionals: readonly string[],
  flags: FlagValues,
): {
  pages: ConfigPage[];
  source: "arg" | "config";
  configPath?: string;
  defaultExclude?: readonly string[];
} {
  const resolved = resolveConfig(flags);
  const defaultRoot = resolved?.config.defaults.root;
  const defaultExclude = resolved?.config.defaults.exclude;
  const settle = (page: ConfigPage): ConfigPage =>
    withSettledName(
      page.rootSelector === undefined && defaultRoot !== undefined
        ? { ...page, rootSelector: defaultRoot }
        : page,
    );
  if (positionals.length > 0) {
    return {
      pages: positionals.map((url) => settle({ name: url, url })),
      source: "arg",
      defaultExclude,
    };
  }
  const env = process.env.A11Y_PAGES;
  if (env) {
    return {
      pages: parseEnvPages(env).map(settle),
      source: "config",
      defaultExclude,
    };
  }
  if (resolved) {
    return {
      pages: resolved.config.urls.map(settle),
      source: "config",
      configPath: resolved.path,
      defaultExclude,
    };
  }
  return { pages: [], source: "config" };
}

/** `audit`'s targets: positional URLs, else the project's `urls` list (env or
 *  config) — so a bare `real-a11y audit` in a configured repo audits every
 *  route without re-typing a URL. Single-view commands stay positional-only.
 *
 *  The originating {@link ConfigPage} rides along on each target so `audit`
 *  reads each page at its own `rootSelector` ({@link pageRootOf}), exactly as
 *  `snapshot` does. */
export function resolveAuditTargets(
  positionals: readonly string[],
  flags: FlagValues,
): (Target & { page: ConfigPage })[] {
  const { pages, source } = resolvePageList(positionals, flags);
  if (pages.length === 0) {
    throw new CliError(
      "no URL given",
      "pass a URL (real-a11y audit <url>) or add `urls` to a11y.config.json",
    );
  }
  const baseUrl = baseUrlOf(flags);
  const targets = pages.map((page) => {
    const url = normalizeTarget(page.url, baseUrl, source === "arg");
    const fileApproved = assertAllowedUrl(url, {
      source,
      allowFile: flags["allow-file"] === true,
    });
    // `page.name` is already settled by `resolvePageList`, so this is the exact
    // value `snapshot` uses for the same entry.
    return { url, name: page.name, fileApproved, page };
  });
  if (targets.some((t) => t.fileApproved)) {
    process.env.REAL_A11Y_MCP_ALLOW_FILE = "1";
  } else {
    delete process.env.REAL_A11Y_MCP_ALLOW_FILE;
  }
  return targets;
}

/**
 * The saved session one page of a page-set run (`audit`, `snapshot`) is read
 * with — an absolute path, or `undefined` for signed out.
 *
 * Precedence, as {@link pageRootOf} has it for `--root`: a typed
 * `--storage-state`, a deliberate override for this run, then the page's own
 * `storageState` (`null` meaning signed out), then the config's
 * `defaults.storageState`, which `run.ts` seeded into the same flag. `seeded`
 * tells the typed flag from the seeded one.
 */
export function pageStorageStateOf(
  page: Pick<ConfigPage, "storageState">,
  flags: FlagValues,
  seeded: ReadonlySet<string>,
): string | undefined {
  const flag = flags["storage-state"];
  const fromFlag = typeof flag === "string" ? flag : undefined;
  if (fromFlag !== undefined && !seeded.has("storage-state")) return fromFlag;
  if (page.storageState !== undefined) return page.storageState ?? undefined;
  return fromFlag;
}

/**
 * The init scripts one page of a page-set run (`audit`, `snapshot`) runs, as
 * paths, in order: the run's, then the page's own.
 *
 * The run's is `--init-script`, typed or seeded from `defaults.initScript`.
 * A page's own `initScript` adds to it, as a page's `exclude` adds to the
 * default list; `null` leaves the config default out of the page, but not a
 * typed flag, which overrides the page as a typed `--storage-state` does.
 */
export function pageInitScriptsOf(
  page: Pick<ConfigPage, "initScript">,
  flags: FlagValues,
  seeded: ReadonlySet<string>,
): string[] {
  const flag = flags["init-script"];
  const fromFlag = typeof flag === "string" ? flag : undefined;
  const typed = fromFlag !== undefined && !seeded.has("init-script");
  const run = page.initScript === null && !typed ? undefined : fromFlag;
  const own = typeof page.initScript === "string" ? page.initScript : undefined;
  return [run, own].filter((path): path is string => path !== undefined);
}

/**
 * Read and syntax-check each script at `paths` now, so a missing or broken one
 * fails the run (exit 2) before any browser launches.
 */
export function readInitScripts(paths: readonly string[]): InitScript[] {
  return paths.map((path) => {
    try {
      return readInitScript(path);
    } catch (err) {
      throw new CliError(
        err instanceof Error ? err.message : String(err),
        "--init-script (and initScript in a11y.config.json) names a JavaScript file, run in the page before its own scripts.",
      );
    }
  });
}

/** `{ initScripts }` for a session that runs any, read now; else nothing. */
function initScriptsOf(
  paths: readonly string[],
): Pick<SessionFlags, "initScripts"> {
  return paths.length ? { initScripts: readInitScripts(paths) } : {};
}

/**
 * Refuse a page list whose entries carry their own `storageState` or
 * `initScript` where one can't be honoured. `--cdp` reads in the attached
 * browser's own session, so it can't load a page's `storageState`, and it
 * won't run a script a config chose in the user's own browser. A
 * `--session` holds one browser context and one tab, set up when it started,
 * so it can honour neither. Reading those pages anyway would audit them in a
 * state the config doesn't describe, and exit 0.
 */
export function assertPageSessionsHonoured(
  pages: readonly Pick<ConfigPage, "name" | "storageState" | "initScript">[],
  flags: FlagValues,
): void {
  const script = pages.find((p) => p.initScript !== undefined);
  const ownScript = pages.find((p) => typeof p.initScript === "string");
  if (ownScript !== undefined && typeof flags.cdp === "string") {
    throw new CliError(
      `page "${ownScript.name}" sets its own initScript, which --cdp won't run.`,
      "a config can't run a script in your own browser — pass --init-script to run one beside --cdp, or run without --cdp.",
    );
  }
  if (script !== undefined && typeof flags.session === "string") {
    throw new CliError(
      `page "${script.name}" sets its own initScript, which --session can't honour.`,
      "a session runs the init scripts it started with on every page — run without --session (or defaults.session), or move the script to --init-script / defaults.initScript.",
    );
  }
  const own = pages.find((p) => p.storageState !== undefined);
  if (own === undefined) return;
  const where = `page "${own.name}" sets its own storageState`;
  if (typeof flags.cdp === "string") {
    throw new CliError(
      `${where}, which --cdp can't honour.`,
      "--cdp reads every page in the attached browser's own session — run without --cdp, or remove storageState from the page.",
    );
  }
  if (typeof flags.session === "string") {
    throw new CliError(
      `${where}, which --session can't honour.`,
      "a session reads every page in the one browser context it started with — run without --session (or defaults.session), or remove storageState from the page.",
    );
  }
}

/** True when this run loads a saved session — commands thread it to openPage. */
export function isAuthenticated(flags: FlagValues): boolean {
  return typeof flags["storage-state"] === "string";
}

function auditOrigins(flags: FlagValues): string[] {
  const raw = flags["audit-origin"];
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? [raw]
      : [];
  return values.map((value) => {
    let origin: string;
    try {
      origin = new URL(value).origin;
    } catch {
      throw new CliError(
        `--audit-origin expects an origin like https://app.example.com — got "${value}"`,
      );
    }
    return origin;
  });
}

/**
 * Build the session config. When `--storage-state` is set the run is
 * authenticated, so we also compute the origin allowlist (the http(s) target
 * origins plus any `--audit-origin`) — origin pinning that stops a redirect
 * from routing extraction to an unintended, cookie-matching origin.
 */
export function sessionFlags(
  flags: FlagValues,
  targets: readonly Target[] = [],
  /** The init scripts' paths, when not just `--init-script`'s (a page-set
   *  run's page, see {@link pageInitScriptsOf}). */
  initScriptPaths: readonly string[] = typeof flags["init-script"] === "string"
    ? [flags["init-script"]]
    : [],
): SessionFlags {
  const explicitChromePath =
    typeof flags["chrome-path"] === "string" ? flags["chrome-path"] : undefined;
  const realA11yChromePath = process.env.REAL_A11Y_CHROME_PATH;
  const realA11yBrowsersDir = process.env.REAL_A11Y_BROWSERS_DIR;
  const base: SessionFlags = {
    headful: flags.headful === true,
    verbose: flags.verbose === true,
    proxy: proxyFromEnv(),
    ...(typeof flags.cdp === "string" ? { cdp: flags.cdp } : {}),
    ...(explicitChromePath ? { chromePath: explicitChromePath } : {}),
    ...(realA11yChromePath ? { realA11yChromePath } : {}),
    ...(realA11yBrowsersDir ? { realA11yBrowsersDir } : {}),
    ...initScriptsOf(initScriptPaths),
  };
  const stateFlag = flags["storage-state"];
  if (typeof stateFlag !== "string") return base;
  if (typeof flags.cdp === "string") {
    throw new CliError(
      "--storage-state can't be combined with --cdp.",
      "--cdp reuses your running Chrome's session — the storage state file is for fresh launches.",
    );
  }
  const storageState = validateStorageStatePath(stateFlag);
  const origins = new Set<string>(auditOrigins(flags));
  for (const target of targets) {
    try {
      const { protocol, origin } = new URL(target.url);
      if (protocol === "http:" || protocol === "https:") origins.add(origin);
    } catch {
      // file:/data: targets have no meaningful origin — nothing to pin.
    }
  }
  return { ...base, storageState, allowedOrigins: [...origins] };
}

/** The root a single-page read is scoped to: `--root`, typed or seeded from
 *  `defaults.root`, else `body`, the whole document. */
export function rootOf(flags: FlagValues): string {
  return typeof flags.root === "string" ? flags.root : DEFAULT_ROOT;
}

/**
 * The root one page of a page-set run (`audit`, `snapshot`) is read at.
 *
 * Precedence: a typed `--root`, a deliberate override for this run, then the
 * page's own `rootSelector`, which {@link resolvePageList} has already
 * defaulted to the config's `defaults.root`, then `body`. `audit` doesn't
 * seed `--root` from the config, so a `flags.root` here was typed.
 */
export function pageRootOf(
  page: { rootSelector?: string },
  flags: FlagValues,
): string {
  return typeof flags.root === "string"
    ? flags.root
    : (page.rootSelector ?? DEFAULT_ROOT);
}

/** Which of the two {@link pageRootOf} took: a typed `--root`, or the root
 *  the page list gave the page. A refusal names the one the user wrote. */
export function pageRootFrom(
  page: { rootSelector?: string },
  flags: FlagValues,
): RootFrom {
  return typeof flags.root !== "string" && page.rootSelector !== undefined
    ? "page"
    : "flag";
}

/**
 * `audit`'s closing tip: the `inspect` that prints the tree its first page's
 * findings came from.
 *
 * The URL, not the page's name: `inspect` is positional-URL-only, and a
 * config entry's name is a label ("Login"), which `normalizeTarget` rejects.
 * With the root the audit read at (the report entry's own `root`, absent for
 * the whole document) and what it left out: without them the tree `inspect`
 * prints is the whole page's, not the one these findings are about.
 */
export function inspectTip(
  url: string,
  { root, exclude = [] }: Pick<PageReport, "root" | "exclude">,
): string {
  const flag = (name: string, selector: string) =>
    ` --${name} ${JSON.stringify(shownSelector(selector))}`;
  const scope = [
    root === undefined || root === DEFAULT_ROOT ? "" : flag("root", root),
    ...exclude.map(({ selector }) => flag("exclude", selector)),
  ].join("");
  return `tip: run 'real-a11y inspect ${redactUrl(url)}${scope}' to see the semantic tree`;
}

/** `{ root }` for a report entry read at a root, and nothing for the whole
 *  document: a whole-page report stays byte for byte what it was. */
export function rootField(root: string): { root?: string } {
  return root === DEFAULT_ROOT ? {} : { root };
}

export function outputOf(flags: FlagValues): string | undefined {
  const target = typeof flags.output === "string" ? flags.output : undefined;
  // Commands call this in their preamble — a typo'd path fails before the
  // browser launches, not after the whole audit ran.
  if (target !== undefined) assertWritableTarget(target);
  return target;
}

function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

/**
 * Open `target.url` only when the session is not already on it with the same
 * emulation. Used by both the one-shot commands and the daemon's session-aware
 * runners so repeated invocations against the same session do not reload the
 * page, while a changed `--device` or `--viewport` still rebuilds the context.
 */
export async function ensurePageOpen(
  session: BrowserSession,
  target: Target,
  flags: FlagValues,
  /**
   * The page's own origin pin and whether its session is signed in, from a
   * page-set run (audit/snapshot), which reads each page in the session of
   * its own storage state. Taken as given, an unpinned signed-out session
   * included: re-derived from `flags`, it would be the run's state, not the
   * page's.
   */
  pin?: {
    allowedOrigins: readonly string[] | undefined;
    authenticated: boolean;
  },
): Promise<{ title: string; url: string }> {
  const current = session.currentUrl();
  const options = parseOpenOptions(flags);
  // Origin pinning is per-run, not per-session, so the reused session doesn't
  // inherit a wider allowlist from an earlier invocation. When the caller has
  // multiple targets (audit/snapshot), it passes the allowlist of the session
  // the page is read in, so a redirect to another of its targets is allowed.
  options.allowedOrigins = pin
    ? pin.allowedOrigins && [...pin.allowedOrigins]
    : sessionFlags(flags, [target]).allowedOrigins;
  const authenticated = pin ? pin.authenticated : isAuthenticated(flags);
  const requestedKey = JSON.stringify({
    device: options.device ?? null,
    viewport: options.viewport ?? null,
  });
  // A CDP session never records an emulation key (emulation is rejected over
  // CDP), so an empty key means "nothing to compare", not a mismatch.
  const emulationKey = session.currentEmulationKey();
  if (
    current &&
    sameUrl(current, target.url) &&
    (emulationKey === "" || emulationKey === requestedKey)
  ) {
    // Re-apply the per-run URL gate even when we skip a redundant navigation.
    assertFinalUrl(current, target.fileApproved);
    try {
      session.assertAllowedOrigin(current, options.allowedOrigins);
    } catch (err) {
      // `assertAllowedOrigin` throws a plain Error; map it like `openPage`
      // does so audit/snapshot record a per-page error entry instead of
      // aborting the whole multi-page run as an unexpected failure. The
      // per-run allowlist always contains the target's own origin today, so
      // this is unreachable — but the invariant is implicit, and a future
      // caller passing a narrower allowlist must not change the error shape.
      throw new CliError(
        err instanceof Error ? err.message : String(err),
        "the page redirected off the audited origin; pass --audit-origin <origin> if that's expected.",
      );
    }
    noteCrossOrigin(target.url, current, authenticated);
    return { title: "", url: current };
  }
  return openPage(
    session,
    target.url,
    options,
    target.fileApproved,
    authenticated,
  );
}
