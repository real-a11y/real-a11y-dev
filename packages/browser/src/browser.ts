/**
 * The Real A11y browser session — the one way to drive a real browser.
 *
 * Drives a live Chromium with Playwright, injects the pre-built IIFE
 * page-bundle (which sets `window.__realA11y__`), and routes each a11y query
 * through `page.evaluate()`. The CLI and the MCP server both drive the browser
 * through this; `@real-a11y-dev/testing/playwright` is a thinner adapter that
 * injects the same bundle.
 *
 * A real browser is required — the extraction engine depends on
 * `getComputedStyle`/layout to decide what is exposed to assistive tech, which
 * a serverside jsdom cannot faithfully reproduce.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type {
  ActionRequest,
  ActionResult,
  ExtractionResult,
} from "@real-a11y-dev/core";

import type { Browser, BrowserContext, BrowserType, Page } from "playwright";

import {
  emulationKeyFor,
  emulationOptions,
  refusedEmulation,
  type Emulation,
} from "./emulation.js";
import { reuseTab, InitScriptTab, type InitScript } from "./init-script.js";
import { actOnNativeNode, type ActOptions } from "./native-act.js";
import {
  nativeAXViewOf,
  nativeTree as computeNativeTree,
  type NativeReadOptions,
  type NativeTreeOptions,
} from "./native-tree.js";
import {
  pageSnapshot,
  type PageSnapshot,
  type SnapshotOptions,
} from "./page-snapshot.js";
import { withLoopbackBypass } from "./proxy-bypass.js";
import {
  startPageTimeline,
  type PageTimeline,
  type PageTimelineOptions,
} from "./timeline.js";

export type { InitScript } from "./init-script.js";
export { InitScriptError, readInitScript } from "./init-script.js";
export type { ActOptions } from "./native-act.js";
export type { PageSnapshot, SnapshotOptions } from "./page-snapshot.js";

/**
 * The injected IIFE page-bundle, as SOURCE TEXT — lazily, and cached.
 *
 * Exported so the `@real-a11y-dev/testing` Playwright adapter evaluates
 * byte-identical text. It used to be an absolute path (`PAGE_BUNDLE_PATH`),
 * computed from this module's own `import.meta.url`. That is correct only while
 * this package is its own published artifact beside its own `dist/`; bundled
 * into a consumer, the path resolves inside THEIR dist and every injection
 * fails. Inlining removes the path, and the failure mode with it.
 */
declare const __REAL_A11Y_PAGE_BUNDLE__: string | undefined;

// Read ONCE and cached.
//
// The `define` identifier appears TWICE below — in the `typeof` guard and in the
// assignment. Only one copy of the bundle survives, because esbuild folds
// `typeof "<literal>"` to `"string"` at build time and drops the branch. That is
// worth knowing before restructuring the guard: a define is substituted at every
// occurrence, and an occurrence esbuild cannot fold away embeds another complete
// copy — precisely how the inspector once shipped its stylesheet twice.
let cachedBundle: string | undefined;

export function pageBundleSource(): string {
  if (cachedBundle !== undefined) return cachedBundle;

  // In a built artifact the `define` has already replaced this identifier with
  // a string literal, so this is the only branch and there is no file read.
  if (typeof __REAL_A11Y_PAGE_BUNDLE__ === "string") {
    cachedBundle = __REAL_A11Y_PAGE_BUNDLE__;
    return cachedBundle;
  }

  // Running from SOURCE (vitest, `tsx`) — no bundler has applied the define.
  // LAZY on purpose: every consumer imports this module at top level, so doing
  // this at module scope turned a missing artifact into a module-graph failure
  // that killed suites which never touch the bundle at all.
  try {
    cachedBundle = readFileSync(
      fileURLToPath(
        new URL("../dist/page-bundle.iife.global.js", import.meta.url),
      ),
      "utf8",
    );
  } catch {
    // Don't leak the absolute local path into tool output.
    throw new Error(
      "Real A11y extraction bundle is missing — run `pnpm build` in " +
        "@real-a11y-dev/browser (running from source requires the page-bundle " +
        "to have been built at least once).",
    );
  }
  return cachedBundle;
}

function readBundle(): string {
  return pageBundleSource();
}

/**
 * Reject non-web URLs before navigating. `file://` is a local-file exfiltration
 * primitive for an LLM-driven server (open `file:///…/.env`, then read the DOM
 * back), so it's blocked unless `REAL_A11Y_MCP_ALLOW_FILE=1`. `data:` is allowed
 * (it's caller-supplied inline content, not a filesystem read).
 */
export function assertOpenableUrl(url: string): void {
  let scheme: string;
  try {
    scheme = new URL(url).protocol.replace(/:$/, "").toLowerCase();
  } catch {
    throw new Error(`Not a valid absolute URL: ${JSON.stringify(url)}`);
  }
  if (scheme === "http" || scheme === "https" || scheme === "data") return;
  if (scheme === "file" && process.env.REAL_A11Y_MCP_ALLOW_FILE === "1") return;
  throw new Error(
    `Refusing to open a ${scheme}: URL — only http(s) (and data:) are allowed` +
      (scheme === "file"
        ? " (set REAL_A11Y_MCP_ALLOW_FILE=1 to permit file://)."
        : "."),
  );
}

let cachedExpr: string | undefined;
/**
 * The IIFE bundle wrapped as a single self-executing expression that hoists its
 * global (`var __realA11y__ = …`) onto `globalThis`.
 *
 * We inject this via `page.evaluate`, which runs through the CDP runtime and is
 * **not** subject to the page's CSP or Trusted Types. `addScriptTag` (sets
 * `<script>.text`) is blocked by `require-trusted-types-for 'script'`, and
 * `addInitScript` is CSP-gated too — both fail on YouTube, Google, GitHub, and
 * many enterprise apps. Evaluating the source directly is the robust path.
 */
function bundleExpression(): string {
  if (!cachedExpr) {
    cachedExpr = `(function(){\n${readBundle()}\n;globalThis.__realA11y__=__realA11y__;})()`;
  }
  return cachedExpr;
}

export interface BrowserSessionOptions {
  /** Launch headless (default true). Ignored when `cdpEndpoint` is set. */
  headless?: boolean;
  /**
   * Attach to a user's already-running Chrome over the DevTools protocol
   * instead of launching a fresh browser (e.g. "http://localhost:9222").
   */
  cdpEndpoint?: string;
  /**
   * Network proxy for the launched browser. Chromium does not honor
   * `HTTP_PROXY`/`HTTPS_PROXY` env vars on its own, so callers on corporate
   * networks must pass one explicitly. Ignored when `cdpEndpoint` is set (the
   * running browser already has its own network config). A `bypass` that
   * names a loopback host keeps every loopback host off the proxy, on every
   * Playwright version: up to 1.58, Playwright sent loopback through the proxy
   * whatever the list said.
   */
  proxy?: {
    server: string;
    bypass?: string;
    username?: string;
    password?: string;
  };
  /**
   * Path to a Playwright storage-state JSON (cookies + origin storage), loaded
   * into every **launched** context so pages open already authenticated. The
   * user creates it out-of-band (e.g. the CLI's `login` helper); this is never
   * an agent-supplied parameter. Applied at the single `newContext()` site, so
   * it survives device-emulation context rebuilds. Rejected together with
   * `cdpEndpoint` (a CDP connection reuses the running browser's own session).
   */
  storageState?: string;
  /**
   * Launch this browser binary (e.g. a Chrome for Testing build set up by
   * `real-a11y install`) instead of Playwright's bundled Chromium. Ignored
   * when `cdpEndpoint` is set (same contract as `headless`) — an already
   * running browser is the browser.
   */
  executablePath?: string;
  /**
   * When set (non-empty), extraction is refused unless the page's **final**
   * origin (after redirects) is in this allowlist. This is the control that
   * stops a redirect from an intended target to a different origin from
   * silently auditing an authenticated page the operator never asked for.
   * Empty/absent ⇒ no origin restriction (anonymous audits follow redirects
   * freely — logged-out content isn't sensitive). Origins are compared as
   * `new URL(...).origin` strings.
   */
  allowedOrigins?: string[];
  /**
   * The user's own scripts, run in that order before the page's own scripts
   * on every navigation of the tab this session opens (`page.addInitScript`,
   * never the context, so over `cdpEndpoint` no other tab of the user's
   * browser runs them). Read them with {@link readInitScript}, which refuses
   * one that doesn't parse. {@link BrowserSession.open} rejects with an
   * `InitScriptError` when one didn't run to its end in the top frame,
   * rather than read a page left in its default state.
   */
  initScripts?: readonly InitScript[];
}

/** Navigation / settle options for {@link A11ySession.open}. */
export interface OpenOptions {
  /**
   * Playwright navigation wait state. `"networkidle"` waits until the network
   * has been quiet for 500ms — the most reliable "the SPA finished rendering"
   * signal, at the cost of latency. Default `"load"`.
   */
  waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
  /**
   * Extra fixed settle time (ms) after the wait state, to let late-firing JS
   * (async content, consent dialogs) reach a stable state before extraction.
   * Default 0.
   */
  settleMs?: number;
  /**
   * Emulate a device by Playwright device name — e.g. `"iPhone 13"`,
   * `"Pixel 7"`, `"iPad Pro 11"`. Sets viewport, user-agent, touch, and device
   * scale so the extracted tree reflects the **mobile/tablet** layout, not
   * desktop. Changing device between calls rebuilds the browser context.
   * Not supported over a `cdpEndpoint` (reuses the running browser's context).
   */
  device?: string;
  /**
   * Explicit viewport override, e.g. `{ width: 375, height: 812 }`. Layered on
   * top of `device` when both are given.
   */
  viewport?: { width: number; height: number };
  /**
   * The page's language, as a BCP 47 tag — e.g. `"fr-FR"`. Sets
   * `navigator.language`, the `Accept-Language` header and the default of
   * every `Intl` formatter, so text a page formats for its reader (dates,
   * numbers, currency) reaches the tree as that reader would hear it. It does
   * not translate Chromium's own control names (a date field's "Day",
   * "Month", "Year"): those follow the browser's UI language. Changing it
   * between calls rebuilds the browser context, like `device`. Not supported
   * over a `cdpEndpoint`.
   */
  locale?: string;
  /**
   * The page's time zone, as an IANA name — e.g. `"Asia/Tokyo"`. Changing it
   * between calls rebuilds the browser context, like `device`. Not supported
   * over a `cdpEndpoint`.
   */
  timezoneId?: string;
  /** Navigation timeout in ms. Default is Playwright's 30s. */
  timeoutMs?: number;
  /**
   * Per-call origin allowlist. A non-empty array is intersected with the
   * session-level allowlist, so a single call cannot widen a pinned session's
   * origins. If the session-level allowlist is empty/absent, the per-call list
   * is used directly. An empty or absent per-call value falls back to the
   * session-level allowlist (`BrowserSessionOptions.allowedOrigins`). An empty
   * intersection (no shared origins) denies every origin instead of allowing
   * all of them.
   */
  allowedOrigins?: string[];
}

/**
 * The session surface the MCP server depends on. Implemented by
 * {@link BrowserSession} in production and faked in unit tests, so the server
 * wiring can be exercised without launching a browser.
 */
/**
 * What {@link A11ySession.open} reports: the page's title and the URL it
 * landed on, and `contextRebuilt` when a changed emulation made it throw the
 * session's browser context away (cookies, storage and the page with them)
 * and start a fresh one.
 */
export interface OpenResult {
  title: string;
  url: string;
  contextRebuilt?: boolean;
}

export interface A11ySession {
  open(url: string, options?: OpenOptions): Promise<OpenResult>;
  call<T>(fn: string, rootSelector: string, args?: unknown[]): Promise<T>;
  snapshot(
    rootSelector: string,
    options?: SnapshotOptions,
  ): Promise<PageSnapshot>;
  /** The browser's own (native) accessibility tree via CDP — Chromium only. */
  nativeAX(
    options?: NativeTreeOptions,
  ): Promise<{ tree: string; pairs: string[] }>;
  /**
   * The browser's own accessibility tree via CDP, normalized into the same
   * `ExtractionResult` model the DOM producer emits (`source.producer ===
   * "native"`). Read-only — nodes carry `a11y` and, where a DOM node backs
   * them, `dom`; never `interaction`. Field values follow ADR-0001 (shown,
   * sensitive ones `[redacted]`) unless `options.redactInput` withholds them
   * all. Per call, not per session, so one session can serve both.
   * `options.rootSelector` scopes the tree to one element and what it holds;
   * it rejects with a `NativeRootError` when the selector names none.
   * Chromium only.
   */
  nativeTree(options?: NativeReadOptions): Promise<ExtractionResult>;
  /**
   * Dispatch an action (click / type / focus) against a node from the native
   * tree, over CDP — the write side of the native producer. The `nodeId` is a
   * native node id (`ax-dom-<n>`); a node with no backing DOM element (e.g. a
   * synthesized document root) is refused. The result never carries typed
   * values or field content. Pass the `exclude` the tree was read with, if it
   * had one (`ActOptions`). Chromium only.
   */
  act(request: ActionRequest, options?: ActOptions): Promise<ActionResult>;
  /**
   * Where the page is **now** — see {@link BrowserSession.currentUrl}. On the
   * interface because a caller that records a URL alongside an extraction has to
   * read it at extraction time: a dispatched action can navigate, so the
   * address `open()` returned is the one the run *started* at, not the one the
   * data came from.
   *
   * Synchronous and `undefined`-when-closed so an implementation never has to
   * touch the page to answer it.
   */
  currentUrl(): string | undefined;
  /**
   * Record the timeline view (ADR-0002) on the open page — see
   * {@link BrowserSession.startTimeline}. Optional, so a session written
   * before the timeline existed still satisfies the interface: the MCP's
   * action tools then return no timeline, and `start_timeline` says the
   * session can't record one.
   */
  startTimeline?(options?: PageTimelineOptions): Promise<PageTimeline>;
  /**
   * Emulation signature of the current context, so callers can avoid reusing a
   * page whose device/viewport does not match the request.
   */
  currentEmulationKey?(): string;
  close(): Promise<void>;
}

export class BrowserSession implements A11ySession {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  /** Signature of the current context's emulation, to detect device changes. */
  private emulationKey = "";
  /** Whether the last `ensurePage` replaced a context that existed. */
  private contextRebuilt = false;
  /** Over CDP: whether we created `page` (so `close()` only closes our tab). */
  private ownsPage = false;
  /** The recording `startTimeline` started, until it is stopped. */
  private timeline: PageTimeline | undefined;
  /** Serializes every operation so concurrent tool calls can't race the page. */
  private queue: Promise<unknown> = Promise.resolve();
  /**
   * The origins the open page was last pinned to by
   * {@link assertAllowedOrigin}, or `null` when nothing pins it. A native
   * read passes them on, so a frame from any other origin isn't read either
   * (`NativeTreeOptions.frameOrigins`): the pin checks only the page's own
   * URL.
   */
  private pinnedOrigins: readonly string[] | null = null;
  /** The session's init scripts, and what the page says they threw. */
  private readonly initScripts: InitScriptTab;

  constructor(private readonly opts: BrowserSessionOptions = {}) {
    this.initScripts = new InitScriptTab(opts.initScripts ?? []);
    if (opts.storageState && opts.cdpEndpoint) {
      throw new Error(
        "storageState is for launched browsers — a CDP connection reuses the running browser's own session, so the two can't be combined.",
      );
    }
  }

  /**
   * Run `fn` after any in-flight operation. MCP clients dispatch tool calls
   * concurrently, but all tools share one mutable `page`, so we single-flight.
   */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn);
    // Keep the chain alive even if this op rejects.
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Navigate to `url`, settle, then confirm the bundle initialized. */
  async open(url: string, options: OpenOptions = {}): Promise<OpenResult> {
    return this.run(async () => {
      assertOpenableUrl(url);
      const {
        waitUntil = "load",
        settleMs = 0,
        timeoutMs,
        allowedOrigins,
      } = options;
      // Its device, viewport, locale and time zone: `ensurePage` reads only those.
      const page = await this.ensurePage(options);
      this.initScripts.reset();
      try {
        await page.goto(url, {
          waitUntil,
          ...(timeoutMs != null ? { timeout: timeoutMs } : {}),
        });
      } catch (err) {
        // Only tolerate a timeout for `networkidle` — chatty sites (analytics,
        // sockets) never fully idle. For other wait states a timeout means the
        // navigation didn't happen, so surface it.
        const isTimeout = err instanceof Error && err.name === "TimeoutError";
        if (!(isTimeout && waitUntil === "networkidle")) throw err;
      }
      if (settleMs > 0) await page.waitForTimeout(settleMs);
      // A tolerated timeout can leave us on about:blank (nav never committed) —
      // don't silently audit an empty tab as if it were the requested URL.
      if (page.url() === "about:blank") {
        throw new Error(
          `Navigation to ${url} did not complete (still on about:blank). Try waitUntil:"load" or a larger timeoutMs.`,
        );
      }
      // Origin pinning: with a session loaded, a redirect to a recorded cookie
      // domain would render an authenticated page we never intended to audit.
      // Enforce the per-call allowlist on the FINAL url, before injecting or
      // extracting, so a reused session can't leverage an earlier wider allowlist.
      this.assertAllowedOrigin(page.url(), allowedOrigins);
      await this.initScripts.assertRan(page);
      await this.injectBundle(page);
      await this.verifyReady(page);
      return {
        title: await page.title(),
        url: page.url(),
        ...(this.contextRebuilt ? { contextRebuilt: true } : {}),
      };
    });
  }

  /**
   * Run a named export from the injected bundle against a root selector.
   * Re-injects first if a navigation wiped the global.
   */
  async call<T>(
    fn: string,
    rootSelector: string,
    args: unknown[] = [],
  ): Promise<T> {
    return this.run(async () => {
      const page = this.requirePage();
      await this.ensureInjected(page);
      return page.evaluate(
        ({ fn, selector, args }) => {
          const ra = (globalThis as Record<string, unknown>).__realA11y__ as
            | Record<string, (root: Element, ...rest: unknown[]) => unknown>
            | undefined;
          if (!ra) throw new Error("__realA11y__ is not present on the page.");
          if (typeof ra[fn] !== "function") {
            throw new Error(
              `Real A11y bundle has no "${fn}" — the installed @real-a11y-dev/browser is too old; upgrade it.`,
            );
          }
          // Through the prototype, not `document.querySelector` / `.body`:
          // `Document` has [LegacyOverrideBuiltIns], so an `<img
          // name="querySelector">` on the page IS `document.querySelector`,
          // and the catch below reported the resulting TypeError as an invalid
          // selector — `Invalid rootSelector: "body"` for a call that passed
          // none. This runs serialized in the page, so it can't import core's
          // clobber-safe readers; it reaches the members itself.
          const docProto = Document.prototype;
          let root: Element | null;
          try {
            root = docProto.querySelector.call(document, selector);
          } catch {
            throw new Error(`Invalid rootSelector: "${selector}".`);
          }
          if (!root) {
            const body = Object.getOwnPropertyDescriptor(
              docProto,
              "body",
            )?.get?.call(document) as HTMLElement | null | undefined;
            if (selector === "body" && body) root = body;
            else {
              throw new Error(
                `rootSelector "${selector}" matched no element on the page.`,
              );
            }
          }
          return ra[fn](root, ...args) as unknown;
        },
        { fn, selector: rootSelector, args },
      ) as Promise<T>;
    });
  }

  /**
   * Extract the DOM tree **once** and derive all four views from it inside a
   * single `page.evaluate`, so findings / tree / outline / tab order always
   * describe the same instant — no cross-call drift on a moving page.
   */
  async snapshot(
    rootSelector: string,
    options: SnapshotOptions = {},
  ): Promise<PageSnapshot> {
    return this.run(async () => {
      const page = this.requirePage();
      await this.ensureInjected(page);
      return pageSnapshot(page, rootSelector, options);
    });
  }

  /**
   * Chromium's own accessibility tree, straight from Blink via the CDP
   * `Accessibility` domain — the authoritative computation, not our
   * reimplementation. Used to cross-check custom-engine fidelity.
   */
  async nativeAX(
    options: NativeTreeOptions = {},
  ): Promise<{ tree: string; pairs: string[] }> {
    return this.run(() =>
      nativeAXViewOf(this.requirePage(), this.withPin(options)),
    );
  }

  /**
   * Chromium's native accessibility tree as an {@link ExtractionResult} —
   * the same model the DOM producer emits, so `serialize` / `audit` / diff
   * treat it identically (`source.producer === "native"`). Read-only. Pass
   * `{ redactInput: true }` for the strict mode that withholds every field
   * value and all rich-text editor content, and `{ rootSelector }` to scope
   * the tree to one element (see `NativeReadOptions`).
   */
  async nativeTree(options: NativeReadOptions = {}): Promise<ExtractionResult> {
    return this.run(() =>
      computeNativeTree(this.requirePage(), this.withPin(options)),
    );
  }

  /**
   * Dispatch a click / type / focus against a node from the native tree, over
   * CDP (see `CdpActionBackend`). The write side of the native producer: pass an
   * `ActionRequest` whose `nodeId` is a native id (`ax-dom-<n>`, with its frame
   * for a node of an out-of-process frame). Read-only nodes are refused and no
   * field content is returned. Chromium only.
   */
  async act(
    request: ActionRequest,
    options: ActOptions = {},
  ): Promise<ActionResult> {
    return this.run(() =>
      actOnNativeNode(
        this.requirePage(),
        request,
        this.withPin<NativeTreeOptions & ActOptions>(options),
      ),
    );
  }

  /**
   * Start recording the timeline view (ADR-0002) on the open page: focus
   * moves and live-region announcements, in order, from an in-page recorder
   * injected for it alone (see {@link startPageTimeline}). The recording
   * lives in the page's current document; a navigation ends it, keeping
   * what came before. The handle's `stop()` joins this session's queue, so
   * it waits for an action already running.
   *
   * The session owns its recording: a new `startTimeline`, or `close()`,
   * stops one a caller never stopped (whose handle was lost to an error or
   * an interrupted command), which would otherwise hold the document's one
   * recording with no way left to stop it.
   *
   * @internal Until the CLI and MCP surfaces that use it ship: not a
   * stability promise.
   */
  async startTimeline(
    options: PageTimelineOptions = {},
  ): Promise<PageTimeline> {
    const timeline = await this.run(async () => {
      await this.dropTimeline();
      return startPageTimeline(this.requirePage(), options);
    });
    this.timeline = timeline;
    return {
      events: () => timeline.events(),
      ended: () => timeline.ended(),
      stop: () =>
        this.run(() => {
          if (this.timeline === timeline) this.timeline = undefined;
          return timeline.stop();
        }),
      callAtRoot: <T>(fn: string, args: unknown[] = []) =>
        this.run(() => this.callAtTimelineRoot<T>(timeline, fn, args)),
      sawPart: () => timeline.sawPart?.() ?? false,
    };
  }

  /**
   * {@link call} on the element `timeline` is bound to, not on what its
   * selector names by now: `undefined` when it is bound to none any more.
   */
  private async callAtTimelineRoot<T>(
    timeline: PageTimeline,
    fn: string,
    args: unknown[],
  ): Promise<T | undefined> {
    const page = this.requirePage();
    await this.ensureInjected(page);
    const root = (await timeline.root?.()) ?? null;
    if (!root) return undefined;
    try {
      return (await page.evaluate(
        ({ fn, root, args }) => {
          const ra = (globalThis as Record<string, unknown>).__realA11y__ as
            | Record<string, (root: Element, ...rest: unknown[]) => unknown>
            | undefined;
          if (!ra || typeof ra[fn] !== "function") {
            throw new Error(`Real A11y bundle has no "${fn}" on the page.`);
          }
          return ra[fn](root, ...args) as unknown;
        },
        { fn, root, args },
      )) as T;
    } finally {
      await root.dispose().catch(() => {});
    }
  }

  /** Stop the session's recording, if a caller left one running. */
  private async dropTimeline(): Promise<void> {
    const left = this.timeline;
    this.timeline = undefined;
    await left?.stop().catch(() => {});
  }

  /**
   * Capture the current context's storage state (cookies + origin storage) —
   * the "save" step behind the CLI's `login` helper. Returns the plain object;
   * the caller owns serialization + file writing (permissions, atomicity).
   * `indexedDB` is caller-gated: it's a no-op on Playwright < 1.51, so the CLI
   * passes it only when the resolved version supports it.
   */
  async captureStorageState(
    options: { indexedDB?: boolean } = {},
  ): Promise<unknown> {
    return this.run(async () => {
      const context = this.context;
      if (!context) {
        throw new Error("No browser context is open — call open() first.");
      }
      return context.storageState(options.indexedDB ? { indexedDB: true } : {});
    });
  }

  async close(): Promise<void> {
    return this.run(async () => {
      await this.dropTimeline();
      if (this.opts.cdpEndpoint) {
        // Attached to the user's own browser: close only the tab we created and
        // disconnect — never close their Chrome or their other tabs.
        if (this.ownsPage) await this.page?.close().catch(() => {});
        await this.browser?.close().catch(() => {});
      } else {
        await this.context?.close().catch(() => {});
        await this.browser?.close().catch(() => {});
      }
      this.browser = undefined;
      this.context = undefined;
      this.page = undefined;
      this.ownsPage = false;
      this.emulationKey = "";
    });
  }

  hasPage(): boolean {
    return this.page !== undefined && !this.page.isClosed();
  }

  /**
   * Where the page is **now** — which is not necessarily where `open()` put
   * it. A dispatched action can navigate (a click on a link or a submit
   * button), so a caller that reports a URL after acting has to re-read it or
   * it will report the address the run started from.
   *
   * Returns `undefined` when no page is open or the page has been closed. Not
   * queued: it reads Playwright's cached location rather than touching the page,
   * so it can't race the single-flight chain.
   */
  currentUrl(): string | undefined {
    return this.hasPage() ? this.page!.url() : undefined;
  }

  /** Emulation signature of the current context, or `""` when no page is open. */
  currentEmulationKey(): string {
    return this.hasPage() ? this.emulationKey : "";
  }

  // ── internals ────────────────────────────────────────────────────────────

  private requirePage(): Page {
    if (!this.hasPage()) {
      throw new Error("No page is open. Call the open_page tool first.");
    }
    return this.page!;
  }

  /** Refuse extraction when the final URL's origin isn't allowlisted. */
  public assertAllowedOrigin(finalUrl: string, list?: string[] | null): void {
    // A non-empty per-call list narrows the session-level allowlist. This
    // prevents a single open() from widening a pinned session, while still
    // allowing each run to enforce only the origins it requested.
    let source = this.opts.allowedOrigins;
    const hadPerCall = list && list.length;
    if (hadPerCall) {
      if (source && source.length) {
        const sessionSet = new Set(source);
        source = list.filter((origin) => sessionSet.has(origin));
      } else {
        source = list;
      }
    }
    const allowed =
      hadPerCall || (source && source.length) ? new Set(source ?? []) : null;
    // Recorded before the check, so a refused page's frames stay pinned too.
    this.pinnedOrigins = allowed ? [...allowed] : null;
    if (!allowed) return;
    let origin: string;
    try {
      origin = new URL(finalUrl).origin;
    } catch {
      throw new Error(`Refusing to audit an unparseable URL: ${finalUrl}`);
    }
    if (!allowed.has(origin)) {
      throw new Error(
        `Refusing to audit ${origin}: not an allowed audit origin under an authenticated session (a redirect may have left the intended site).`,
      );
    }
  }

  /** `options` for a native read, with the open page's pin
   *  ({@link pinnedOrigins}) taking the place of any `frameOrigins`. */
  private withPin<T extends NativeTreeOptions>(options: T): T {
    return this.pinnedOrigins
      ? { ...options, frameOrigins: this.pinnedOrigins }
      : options;
  }

  /**
   * CDP: attach to the running browser's context. Emulation can't be applied
   * to an already-open browser, so reject it explicitly.
   */
  private async attachOverCdp(
    chromium: BrowserType,
    endpoint: string,
    emu: Emulation,
  ): Promise<Page> {
    if (emu.device || emu.viewport) {
      throw new Error(
        "Device / viewport emulation is not supported over a CDP connection — it reuses the running browser's own context.",
      );
    }
    // Not applied per tab with `Emulation.setLocaleOverride` either: that
    // would change the user's own browser behind their back, and the attached
    // browser's locale and time zone are already the user's real ones.
    if (emu.locale !== undefined || emu.timezoneId !== undefined) {
      throw new Error(
        "Locale / time zone emulation is not supported over a CDP connection — it reuses the running browser's own context, with that browser's language and time zone.",
      );
    }
    if (this.page && !this.page.isClosed()) return this.page;
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.connectOverCDP(endpoint);
    }
    this.context =
      this.browser.contexts()[0] ?? (await this.browser.newContext());
    // Create our OWN tab rather than hijacking the user's oldest one.
    this.page = await this.context.newPage();
    this.ownsPage = true;
    await this.initScripts.prepare(this.page);
    return this.page;
  }

  private async ensurePage(emu: Emulation = {}): Promise<Page> {
    // playwright is a peer dep; load lazily so importing the server API
    // (types, buildServer) never requires playwright to be installed.
    // createRequire + file URL, not bare `import("playwright")` — see
    // playwright-load.ts (NODE_PATH / a sibling global must match --version).
    const { loadPlaywright } = await import("./playwright-load.js");
    const { chromium, devices } = await loadPlaywright();

    if (this.opts.cdpEndpoint) {
      return this.attachOverCdp(chromium, this.opts.cdpEndpoint, emu);
    }

    // Reuse the current page only when it's live and the emulation is
    // unchanged — or, when an init script's refusal closed it, a fresh tab in
    // the same context, so the run's cookies and storage survive (`reuseTab`).
    this.contextRebuilt = false;
    const key = emulationKeyFor(emu);
    const reused = await reuseTab(
      { page: this.page, context: this.context, browser: this.browser },
      key === this.emulationKey,
      this.initScripts,
    );
    if (reused) return (this.page = reused);

    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({
        headless: this.opts.headless ?? true,
        ...(this.opts.executablePath
          ? { executablePath: this.opts.executablePath }
          : {}),
        ...(this.opts.proxy
          ? { proxy: withLoopbackBypass(this.opts.proxy) }
          : {}),
      });
    }

    // Resolve the device descriptor, and check the locale and time zone,
    // BEFORE tearing down the old context, so a mistyped value doesn't destroy
    // the current session.
    let ctxOpts = emulationOptions(devices, emu);
    // Load the session into every launched context — including this one when a
    // device change rebuilds it, so auth is never silently dropped by emulation.
    if (this.opts.storageState) {
      ctxOpts = { ...ctxOpts, storageState: this.opts.storageState };
    }

    // Emulation changed (or first open) → rebuild the context with it. The
    // new context and its page come first, and the old context goes only once
    // they exist: Chromium checks a time zone only when it creates the page
    // (case-sensitively, so `asia/tokyo` and `+09:00` pass `Intl` and fail
    // here), and a refused value must leave the session as it was.
    const fresh = await this.browser.newContext(ctxOpts);
    let page: Page;
    try {
      page = await fresh.newPage();
    } catch (err) {
      await fresh.close().catch(() => {});
      throw refusedEmulation(err, emu);
    }
    if (this.context) {
      await this.context.close().catch(() => {});
      this.contextRebuilt = true;
    }
    this.context = fresh;
    this.page = page;
    await this.initScripts.prepare(page);
    this.emulationKey = key;
    return page;
  }

  /** Evaluate the bundle in the page (CSP / Trusted-Types-safe via CDP). */
  private async injectBundle(page: Page): Promise<void> {
    await page.evaluate(bundleExpression());
  }

  /** (Re)inject the bundle if a navigation wiped the global. */
  private async ensureInjected(page: Page): Promise<void> {
    if (!(await this.isReady(page))) await this.injectBundle(page);
  }

  /** Confirm the bundle initialized; throw a clear error if not. */
  private async verifyReady(page: Page): Promise<void> {
    if (!(await this.isReady(page))) {
      throw new Error(
        "Real A11y extraction bundle did not initialize on this page — a strict Content-Security-Policy may be blocking script evaluation here.",
      );
    }
  }

  private isReady(page: Page): Promise<boolean> {
    return page.evaluate(
      () =>
        typeof (globalThis as Record<string, unknown>).__realA11y__ ===
        "object",
    );
  }
}
