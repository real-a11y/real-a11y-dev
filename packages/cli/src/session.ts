/**
 * Adapter between CLI flags and the shared engine's BrowserSession — imported
 * from `@real-a11y-dev/browser` (a standalone package that carries none of the
 * MCP SDK graph), and only ever dynamically, so browser-free invocations never
 * resolve playwright.
 *
 * Also owns the two friendliest errors in the tool: Playwright missing and
 * Chromium not downloaded. Driver setup is the #1 complaint class against
 * comparable CLIs — these messages are a feature.
 */

import type {
  BrowserSession,
  InitScript,
  NativeReadOptions,
  NativeRootRefusal,
  NativeTreeOptions,
  OpenOptions,
  SnapshotOptions,
} from "@real-a11y-dev/browser";

import {
  DEFAULT_ROOT,
  excludedCounts,
  projectNativeTree,
  projectSnapshot,
  redactUrl,
  redactUrlsIn,
  sanitizeText,
  type CleanSnapshot,
  type NativeSnapshotOptions,
} from "@real-a11y-dev/snapshot";

import { registerCleanup } from "./cleanup.js";
import { CliError } from "./exit.js";
import {
  installCommand,
  missingPlaywrightHint,
  readPlaywrightVersion,
} from "./playwright-resolve.js";
import { assertFinalUrl } from "./url-gate.js";

export interface ProxyConfig {
  server: string;
  bypass?: string;
  username?: string;
  password?: string;
}

export function proxyFromEnv(): ProxyConfig | undefined {
  const env = process.env;
  const raw =
    env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy;
  if (!raw) return undefined;
  // BrowserSession makes a bypass naming loopback safe for every Playwright.
  const bypass = env.NO_PROXY ?? env.no_proxy;
  // Corporate proxies embed credentials in the env URL, but Chromium only
  // authenticates via explicit username/password launch fields.
  try {
    const url = new URL(raw);
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    url.username = "";
    url.password = "";
    return {
      server: url.toString().replace(/\/$/, ""),
      ...(username ? { username, password } : {}),
      ...(bypass ? { bypass } : {}),
    };
  } catch {
    return { server: raw, ...(bypass ? { bypass } : {}) };
  }
}

export interface SessionFlags {
  headful?: boolean;
  cdp?: string;
  /** Validated absolute path to a storage-state file (see storage-state.ts). */
  storageState?: string;
  /**
   * Scripts run in the page before its own, in order, read and syntax-checked
   * (`readInitScript`). Their text, not their paths, so a `--session` started
   * with one version of a script refuses a run that brings another.
   */
  initScripts?: InitScript[];
  /** Origins allowed for extraction when a session is loaded (origin pinning). */
  allowedOrigins?: string[];
  /** `--chrome-path` — a specific browser binary to launch. Ignored with `cdp`. */
  chromePath?: string;
  /**
   * `REAL_A11Y_CHROME_PATH` as seen by the spawner, recorded for session
   * identity only. The actual launch still goes through `resolveChromeExecutable`
   * so the source label and error text remain accurate.
   */
  realA11yChromePath?: string;
  /**
   * `REAL_A11Y_BROWSERS_DIR` as seen by the spawner, recorded for session
   * identity only. The actual install-cache lookup still uses `process.env`
   * (set by the per-run env snapshot) so the resolution path is accurate.
   */
  realA11yBrowsersDir?: string;
  /** Resolved proxy to use for this browser launch. */
  proxy?: ProxyConfig;
  /** Note which Chrome binary was chosen, and why, on stderr. */
  verbose?: boolean;
  /**
   * Working directory the session was started from. Pinned to the first run so a
   * later caller cannot make a long-lived session auto-discover a config from an
   * arbitrary directory.
   */
  cwd?: string;
}

type ResolveChromeExecutable =
  typeof import("@real-a11y-dev/browser").resolveChromeExecutable;

/**
 * The one `--verbose` line that names the browser, on every path: a binary
 * from `--chrome-path`, `REAL_A11Y_CHROME_PATH` or `real-a11y install`,
 * Playwright's own Chromium when none of those gave one, and none at all over
 * `--cdp`. Same `<what>: <value> (<where from>)` shape as the `config:` line.
 *
 * Written before anything launches, so it is still there when the launch
 * fails — the fallback's "Executable doesn't exist" is exactly the case it is
 * for. Over CDP it names no endpoint: one can carry credentials.
 *
 * Headless, Playwright launches its separate headless shell, whose path it
 * doesn't expose: the line names the Playwright version, which pins that
 * shell's revision, rather than a path that isn't the one launched.
 */
export function browserLine(
  choice:
    | { kind: "cdp" }
    | { kind: "chosen"; chrome: ResolvedChrome }
    | {
        kind: "playwright";
        /** Headful only: Playwright's full Chromium, if it named one. */
        executablePath?: string;
        headless: boolean;
        playwrightVersion: string;
        cacheDir: string;
      },
): string {
  switch (choice.kind) {
    case "cdp":
      return "browser: the one already running, attached over --cdp (no binary chosen)\n";
    case "playwright": {
      const own = `Playwright ${choice.playwrightVersion}'s own Chromium`;
      const where = `no real-a11y install in ${choice.cacheDir}`;
      if (choice.headless) return `browser: ${own} headless shell (${where})\n`;
      if (!choice.executablePath) {
        return `browser: ${own}, path unknown (${where})\n`;
      }
      return `browser: ${choice.executablePath} (${own}; ${where})\n`;
    }
    case "chosen":
      return `browser: ${choice.chrome.executablePath} (${CHROME_SOURCE_LABEL[choice.chrome.source]})\n`;
  }
}

type ResolvedChrome = NonNullable<ReturnType<ResolveChromeExecutable>>;

/** Only `installed` is known to be Chrome for Testing: the overrides take any Chromium. */
const CHROME_SOURCE_LABEL: Record<ResolvedChrome["source"], string> = {
  flag: "from --chrome-path",
  env: "from REAL_A11Y_CHROME_PATH",
  installed: "Chrome for Testing, from real-a11y install",
};

/**
 * The `browser:` line for this session: what {@link chooseChrome} picked, or
 * what stands in for it. A diagnostic, so it never fails the run: a path
 * lookup that throws prints "path unknown" and leaves the launch to report.
 */
async function describeBrowser(
  flags: SessionFlags,
  chrome: ReturnType<ResolveChromeExecutable>,
  browser: {
    chromeCacheDir: () => string;
    playwrightChromiumPath: () => Promise<string>;
  },
): Promise<string> {
  if (flags.cdp) return browserLine({ kind: "cdp" });
  if (chrome) return browserLine({ kind: "chosen", chrome });
  const headless = !flags.headful;
  const executablePath = headless
    ? undefined
    : await browser.playwrightChromiumPath().catch(() => undefined);
  return browserLine({
    kind: "playwright",
    headless,
    ...(executablePath ? { executablePath } : {}),
    playwrightVersion: readPlaywrightVersion() ?? "unknown",
    cacheDir: browser.chromeCacheDir(),
  });
}

/**
 * The Chrome binary a launched session uses, if we get to choose one:
 * --chrome-path (hard error if missing) > REAL_A11Y_CHROME_PATH (hard error if
 * missing) > the `real-a11y install` manifest (soft, if any) > `undefined`,
 * which leaves Playwright its own bundled Chromium.
 */
function chooseChrome(
  flags: SessionFlags,
  resolveChromeExecutable: ResolveChromeExecutable,
): ReturnType<ResolveChromeExecutable> {
  try {
    return resolveChromeExecutable({ explicitPath: flags.chromePath });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new CliError(
      message,
      `re-run: ${installCommand(flags.cwd ?? process.cwd())} — or fix/unset --chrome-path / REAL_A11Y_CHROME_PATH.`,
    );
  }
}

export async function createSession(
  flags: SessionFlags,
): Promise<BrowserSession> {
  // Same createRequire walk as `--version`. Do not preflight with
  // `import("playwright")` — ESM ignores NODE_PATH, which is the D2 lie.
  if (!readPlaywrightVersion()) {
    throw new CliError(
      "Playwright is required to drive a browser, but it isn't installed.",
      missingPlaywrightHint(flags.cwd ?? process.cwd()),
    );
  }
  const {
    BrowserSession,
    chromeCacheDir,
    playwrightChromiumPath,
    resolveChromeExecutable,
  } = await import("@real-a11y-dev/browser");
  const proxy = flags.proxy ?? proxyFromEnv();
  // CDP mode reuses a running browser — there's no binary for us to choose.
  const chrome = flags.cdp
    ? undefined
    : chooseChrome(flags, resolveChromeExecutable);
  if (flags.verbose) {
    process.stderr.write(
      await describeBrowser(flags, chrome, {
        chromeCacheDir,
        playwrightChromiumPath,
      }),
    );
  }
  const session = new BrowserSession({
    headless: !flags.headful,
    ...(flags.cdp ? { cdpEndpoint: flags.cdp } : {}),
    ...(proxy ? { proxy } : {}),
    ...(flags.storageState ? { storageState: flags.storageState } : {}),
    ...(flags.initScripts?.length ? { initScripts: flags.initScripts } : {}),
    ...(flags.allowedOrigins && flags.allowedOrigins.length
      ? { allowedOrigins: flags.allowedOrigins }
      : {}),
    ...(chrome ? { executablePath: chrome.executablePath } : {}),
  });
  const unregister = registerCleanup(() => session.close());
  const originalClose = session.close.bind(session);
  let closed = false;
  session.close = async (): Promise<void> => {
    if (!closed) {
      closed = true;
      unregister();
    }
    return originalClose();
  };
  return session;
}

/**
 * Chromium net errors worth naming, in match order. The navigation catch-all
 * used to answer every failure with "is the server running? Try --wait-until
 * …", which is advice for a page that loads too slowly — and nonsense for a
 * hostname that doesn't resolve or a port Chrome refuses outright (both hit
 * during CLI dogfooding, against `…invalid/` and `127.0.0.1:1`). The exit code
 * was right; the hint sent people to tune timeouts instead of fixing the URL.
 *
 * Matched against the RAW message: these are Chromium's own `net::ERR_*`
 * tokens, which carry no user data, and matching before redaction keeps them
 * intact no matter how a URL is rewritten. Each pattern is tested against
 * the single error token `navigationHint` extracts, never the whole message:
 * Playwright quotes the target URL in the same message, and a URL can carry
 * `net::ERR_*` text of its own.
 */
const NAVIGATION_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /net::ERR_NAME_NOT_RESOLVED|net::ERR_NAME_RESOLUTION_FAILED/,
    "that hostname does not resolve — check the spelling, your DNS, or whether the host is only reachable over a VPN.",
  ],
  [
    /net::ERR_UNSAFE_PORT/,
    "Chrome refuses to connect on this port — serve the page on an ordinary one (3000, 8080, …).",
  ],
  [
    /net::ERR_CONNECTION_REFUSED/,
    "nothing is listening there — start the server, or check the host and port.",
  ],
  [
    /net::ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)/,
    "the network is unreachable from here — check connectivity, or the proxy a launched Chrome uses: HTTPS_PROXY or HTTP_PROXY, skipped for the hosts in NO_PROXY.",
  ],
  [
    /net::ERR_(CERT_|SSL_)/,
    "the site's TLS certificate was rejected — trust the certificate locally, or audit the plain-http origin.",
  ],
  [
    /net::ERR_TOO_MANY_REDIRECTS/,
    "the URL redirects in a loop — a login wall is the usual cause; see --storage-state for auditing signed-in pages.",
  ],
  [
    /net::ERR_(CONNECTION_RESET|EMPTY_RESPONSE)/,
    "the server closed the connection without answering — check it speaks the scheme you used (http:// vs https://).",
  ],
];

/**
 * The hint for a failed navigation. Falls back to the timeout advice, which is
 * what an unrecognised failure most often is: a page that never settled.
 */
function navigationHint(raw: string): string {
  // Classify Chromium's OWN error only: the first `net::ERR_*` token, which
  // Playwright prints before the target URL (`page.goto: net::ERR_X at <url>`).
  // A URL may legally carry the same text — `?q=net::ERR_NAME_NOT_RESOLVED` —
  // so matching the whole message would let the URL pick the hint.
  const token = /net::ERR_[A-Z0-9_]+/.exec(raw)?.[0];
  if (token) {
    for (const [pattern, hint] of NAVIGATION_HINTS) {
      if (pattern.test(token)) return hint;
    }
  }
  return "is the server running? Try --wait-until domcontentloaded or --timeout 60000.";
}

/** Navigate with the full error catalog applied; re-asserts the final scheme. */
export async function openPage(
  session: BrowserSession,
  url: string,
  options: OpenOptions,
  fileApproved: boolean,
  authenticated = false,
): Promise<{ title: string; url: string }> {
  try {
    const result = await session.open(url, options);
    assertFinalUrl(result.url, fileApproved);
    noteCrossOrigin(url, result.url, authenticated);
    return result;
  } catch (err) {
    if (err instanceof CliError) throw err;
    const raw = err instanceof Error ? err.message : String(err);
    // Playwright quotes the full target URL (userinfo, query secrets and
    // all) inside its messages — redact before the message reaches any sink.
    const message = sanitizeText(redactUrlsIn(raw), { singleLine: true });
    if (/Executable doesn't exist/i.test(raw)) {
      // The command for the layout this CLI runs in: `npx real-a11y` is an
      // E404 outside a project that installed it, and an unscoped name that
      // anyone could publish. Not `npx playwright install chromium` either,
      // which downloads the revision of whichever Playwright npx fetches, not
      // the one this CLI loaded.
      throw new CliError(
        "No browser is downloaded yet.",
        `${installCommand()}  (CI on Linux may also need: npx playwright install-deps chromium)`,
      );
    }
    if (/error while loading shared libraries/i.test(raw)) {
      throw new CliError(
        message,
        "Chrome needs system libraries this machine lacks — run: npx playwright install-deps chromium (Debian/Ubuntu), or install your distro's Chrome dependencies.",
      );
    }
    if (/spawn .*EACCES|ENOEXEC|Failed to launch/i.test(raw)) {
      throw new CliError(
        message,
        `the configured Chrome binary looks broken — re-run: ${installCommand()} --force (or check --chrome-path / REAL_A11Y_CHROME_PATH).`,
      );
    }
    if (/Unknown device/.test(raw)) {
      throw new CliError(
        message,
        'device names come from Playwright\'s registry — e.g. "iPhone 13", "Pixel 7".',
      );
    }
    // Each already says what to pass instead.
    if (/^(Invalid locale|Unknown time zone) "/.test(raw)) {
      throw new CliError(message);
    }
    if (/emulation is not supported over a CDP/i.test(raw)) {
      throw new CliError(message);
    }
    // An init script threw: the page is in its default state, not the one
    // the script sets up, so reading it would audit a state nobody asked for.
    if (err instanceof Error && err.name === "InitScriptError") {
      throw new CliError(
        message,
        "the page was not read, since it isn't in the state the script sets up — fix the script, or have it skip what can't run on this page.",
      );
    }
    // Origin pinning refused extraction — a redirect left the intended site
    // while a session was loaded. Surface it as its own catalog entry.
    if (/not an allowed audit origin/i.test(raw)) {
      throw new CliError(
        message,
        "the page redirected off the audited origin; pass --audit-origin <origin> if that's expected.",
      );
    }
    if (/connect ECONNREFUSED|browserType.connectOverCDP/i.test(raw)) {
      throw new CliError(
        `could not reach the CDP endpoint: ${message}`,
        "is Chrome running with --remote-debugging-port?",
      );
    }
    throw new CliError(
      `could not open ${redactUrl(url)}: ${message}`,
      navigationHint(raw),
    );
  }
}

/** Where a read's root came from: `--root` (typed, or seeded from
 *  `defaults.root` for a single-page read), or the page list (an entry's
 *  `rootSelector` in the config or `A11Y_PAGES`, or the config's
 *  `defaults.root` under it). A refusal names the one the user wrote. */
export type RootFrom = "flag" | "page";

/** A root, and where it came from. */
export interface RootScope {
  root?: string;
  rootFrom?: RootFrom;
}

/**
 * What a native read takes from a command: the browser's options, and the
 * root to cut the tree at. `root` is a CSS selector, `--root` or a route's
 * `rootSelector` (`rootFrom` says which); `body`, the default, is the whole
 * document. `exclude` is what to leave out of it (`excludeOf`).
 */
export type NativeReadFlags = NativeTreeOptions &
  RootScope &
  Pick<NativeReadOptions, "exclude">;

type NativeTree = Awaited<ReturnType<BrowserSession["nativeTree"]>>;

/** `options` as `BrowserSession.nativeTree` takes them: `root` becomes its
 *  `rootSelector`, and the whole-document default is left out, so that read
 *  is the one it always was. */
function nativeReadOptions(options: NativeReadFlags): NativeReadOptions {
  const { root, rootFrom: _rootFrom, ...rest } = options;
  return root === undefined || root === DEFAULT_ROOT
    ? rest
    : { ...rest, rootSelector: root };
}

/**
 * The root a finished read was cut at: the selector the tree records
 * (`source.root`), else `body`. Not always the root that was asked for: the
 * browser reads the document's own `<body>` and `<html>` whole, whatever
 * selector named them (`html`, `:root`, `body.app`), and stamps no root on
 * that tree. Such a read is reported, and keyed, as the whole document it is,
 * so two identical trees never get two identities.
 */
export function rootOfTree(tree: NativeTree): string {
  return tree.source.root ?? DEFAULT_ROOT;
}

/** How a refusal or a warning names a root: `--root "main"`, or
 *  `rootSelector "main"` for one the page list set. The selector is the
 *  operator's own text, but it is printed to a terminal: one line of
 *  printable characters. */
function rootLabel(scope: RootScope): string {
  const shown = sanitizeText(scope.root ?? DEFAULT_ROOT, { singleLine: true });
  return `${scope.rootFrom === "page" ? "rootSelector" : "--root"} "${shown}"`;
}

/**
 * One native read: the root applied, and a warning when a scoped read came
 * back with nothing in it (`browser`'s `scopedTreeIsEmpty`: an element
 * hidden from assistive technology, inert or behind an open modal dialog,
 * equally an empty one, or one whose content is all excluded). The empty read
 * is the true answer, but an audit over it has nothing to find, so say why
 * rather than pass quietly.
 */
async function readNative(
  session: BrowserSession,
  options: NativeReadFlags,
): Promise<NativeTree> {
  const tree = await session.nativeTree(nativeReadOptions(options));
  // Dynamic, like every other use of the package here; a session exists, so
  // it is already loaded.
  const { scopedTreeIsEmpty } = await import("@real-a11y-dev/browser");
  if (scopedTreeIsEmpty(tree)) {
    const why = options.exclude?.length
      ? "hidden, inert, behind an open modal dialog, or holds only what exclude leaves out"
      : "hidden, inert, or behind an open modal dialog";
    process.stderr.write(
      `real-a11y: warning: ${rootLabel(options)} has nothing in the accessibility tree ` +
        `(the element is empty, ${why}), so nothing was read.\n`,
    );
  }
  return tree;
}

/** A projected native read, with the root it was cut at
 *  ({@link rootOfTree}). */
export type NativeSnapshot = CleanSnapshot & { root: string };

/**
 * Read Chromium's own accessibility tree over CDP, serialize + audit it in
 * Node, and project to clean data. `options.root` cuts the tree at one
 * element; without it the read is the whole document. It carries no tab
 * order: `snapshot.tabOrder` is always `""`, which callers must record as
 * *unmeasured*, never as an empty view.
 *
 * This is the producer for every read except `tabs`.
 */
export async function nativeSnapshot(
  session: BrowserSession,
  options: SnapshotOptions & NativeReadFlags = {},
): Promise<NativeSnapshot> {
  try {
    const tree = await readNative(session, {
      redactInput: options.redactInput === true,
      root: options.root,
      rootFrom: options.rootFrom,
      exclude: options.exclude,
    });
    const snapshot = projectNativeTree(tree, {
      // `parseRules` already validated these against the rule set; the
      // engine types them loosely as `string[]` across the browser boundary.
      rules: options.rules as NativeSnapshotOptions["rules"],
      includeGeneric: options.includeGeneric,
      values: options.values,
      states: options.states,
    });
    return { ...snapshot, root: rootOfTree(tree) };
  } catch (err) {
    throw mapPageError(err, options);
  }
}

/** The raw native extraction, for the Node-side consumers (`list`) that want
 *  the tree itself rather than a projected snapshot. Same root, same error
 *  mapping. */
export async function nativeTree(
  session: BrowserSession,
  options: NativeReadFlags = {},
): Promise<NativeTree> {
  try {
    return await readNative(session, options);
  } catch (err) {
    throw mapPageError(err, options);
  }
}

/**
 * The in-page DOM walk: serializes and audits inside the page and returns all
 * four views from one `page.evaluate`. Only `tabs` still reads through this —
 * the tab SEQUENCE is DOM/layout work Chromium's AX tree doesn't expose — and
 * `root` is the scope that walk honours.
 */
export async function snapshotPage(
  session: BrowserSession,
  root: string,
  options: SnapshotOptions,
): Promise<CleanSnapshot> {
  try {
    const snapshot = await session.snapshot(root, options);
    const exclude = excludedCounts(options.exclude ?? [], snapshot.exclude);
    return {
      ...projectSnapshot(snapshot),
      ...(exclude.length > 0 ? { exclude } : {}),
    };
  } catch (err) {
    throw mapPageError(err, { root });
  }
}

/** Run a named page-bundle export (e.g. listByRole) with the same error mapping. */
export async function callPage<T>(
  session: BrowserSession,
  fn: string,
  root: string,
  args: unknown[],
): Promise<T> {
  try {
    return await session.call<T>(fn, root, args);
  } catch (err) {
    throw mapPageError(err, { root });
  }
}

/**
 * Auth flows redirect routinely, so landing on another origin isn't fatal —
 * but content from an unexpected host quietly entering a report is worth a
 * visible note (it may end up in a PR comment in phase 2).
 */
export function noteCrossOrigin(
  requested: string,
  landed: string,
  authenticated: boolean,
): void {
  try {
    const from = new URL(requested);
    const to = new URL(landed);
    if (
      (from.protocol === "http:" || from.protocol === "https:") &&
      from.origin !== to.origin
    ) {
      // Under a loaded session, an unexpected origin often means the session
      // expired and the site bounced to a login page — say so.
      const suffix = authenticated
        ? " — if this is a login page, the storage state may have expired; re-run: real-a11y login <url> --save <file>"
        : "";
      process.stderr.write(
        `note: landed on ${redactUrl(to.origin)} (requested ${redactUrl(from.origin)})${suffix}\n`,
      );
    }
  } catch {
    // Non-URL edge (data:, about:) — nothing to compare.
  }
}

/**
 * Why a read refused its root, from either producer. The native read throws
 * `browser`'s `NativeRootError`, read here by its name and `reason` so this
 * module keeps importing `browser` for its types only. The in-page walk
 * (`tabs`) throws inside the page, so only its message arrives, worded the
 * same way.
 */
function rootRefusalOf(
  err: unknown,
  raw: string,
): NativeRootRefusal | undefined {
  if (err instanceof Error && err.name === "NativeRootError") {
    const { reason } = err as Error & { reason?: unknown };
    if (typeof reason === "string" && Object.hasOwn(ROOT_REFUSALS, reason)) {
      return reason as NativeRootRefusal;
    }
  }
  if (/matched no element/.test(raw)) return "no-match";
  if (/Invalid rootSelector: /.test(raw)) return "invalid";
  if (/names an element inside what exclude leaves out/.test(raw)) {
    return "excluded";
  }
  return undefined;
}

/** A root refusal in the CLI's words: the root as the user wrote it
 *  ({@link rootLabel}), and what to do. */
const ROOT_REFUSALS: Record<
  NativeRootRefusal,
  (label: string) => [message: string, hint: string]
> = {
  "no-match": (label) => [
    `no element matches ${label} on the page`,
    "verify with: real-a11y tree <url>",
  ],
  invalid: (label) => [
    `${label} is not a valid CSS selector`,
    'use one document.querySelector accepts, such as main or "#app"',
  ],
  changed: (label) => [
    `the page kept replacing the element ${label} matches while it was read`,
    "let the page settle first: --settle <ms>, or --wait-until networkidle",
  ],
  excluded: (label) => [
    `${label} names an element inside what exclude leaves out, so there is nothing to read`,
    "read another root, or drop the selector that holds it; a typed --exclude replaces `defaults.exclude` for one run",
  ],
};

/** `Invalid exclude: "…".`: how both producers refuse a selector that isn't
 *  one. The in-page walk's arrives inside Playwright's own message. */
const INVALID_EXCLUDE = /Invalid exclude: "([\s\S]*)"\./;

function invalidExclude(selector: string): CliError {
  return new CliError(
    `exclude "${sanitizeText(selector, { singleLine: true })}" is not a valid CSS selector`,
    'use one document.querySelectorAll accepts, such as "#dev-overlay"; it comes from --exclude, or from "exclude" in the config',
  );
}

/** Where a page list sets a page's root: what a refusal's hint opens on, for
 *  a root nobody typed as a flag. */
const PAGE_ROOT_HINT =
  'it is the entry\'s "rootSelector", or "defaults.root" in the config';

function mapPageError(err: unknown, scope: RootScope): CliError {
  if (err instanceof CliError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const notASelector = INVALID_EXCLUDE.exec(raw);
  if (notASelector) return invalidExclude(notASelector[1]);
  const refusal = rootRefusalOf(err, raw);
  if (refusal) {
    const [message, hint] = ROOT_REFUSALS[refusal](rootLabel(scope));
    return new CliError(
      message,
      scope.rootFrom === "page" ? `${PAGE_ROOT_HINT}; ${hint}` : hint,
    );
  }
  return new CliError(sanitizeText(redactUrlsIn(raw), { singleLine: true }));
}
