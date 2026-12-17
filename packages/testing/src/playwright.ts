/**
 * Playwright adapter for @real-a11y-dev/testing.
 *
 * Separate entrypoint so bundlers don't pull `playwright` into consumers
 * that only use the jsdom/Vitest helpers.
 *
 * Architecture: two producers behind one handle shape.
 *   - By default (`tree: "native"`), `attach()` reads Chromium's own
 *     accessibility tree over CDP (`@real-a11y-dev/browser`'s `nativeTree`) and
 *     runs the serialize/audit helpers in Node. The views that exist only in
 *     the page, the tab sequence and the DOM view, run the page bundle there,
 *     injected on first use.
 *   - With `tree: "dom"`, `attach()` carries the pre-built IIFE page-bundle as
 *     inlined source text from `@real-a11y-dev/browser` (the single home for
 *     the bundle) and injects it by evaluating its source, which sets
 *     `window.__realA11y__` inside the browser. Evaluating rather than
 *     appending a `<script>` keeps injection working on pages that ship a
 *     strict Content-Security-Policy (see `attach`). Each method then calls
 *     `page.evaluate()`, routing the call through the injected bundle.
 *
 * Error propagation: with the native tree the assertions throw in Node. With
 * `tree: "dom"`, when an assertion function throws inside the page,
 * Playwright re-throws it in Node with the original message preserved.
 */

import { assertRules } from "@real-a11y-dev/audit";
import {
  NativeRootError,
  nativeTree,
  pageBundleSource,
} from "@real-a11y-dev/browser";
import { serializeTree, serializeOutline } from "@real-a11y-dev/serialize";

import {
  recordPageTimeline,
  type PlaywrightTimeline,
} from "./playwright-timeline.js";
import type { RecordTimelineOptions } from "./timeline.js";

export type { PlaywrightTimeline } from "./playwright-timeline.js";
export type { RecordTimelineOptions } from "./timeline.js";

/** What every message this module raises in Node begins with. */
const PREFIX = "@real-a11y-dev/testing/playwright:";

// ---------------------------------------------------------------------------
// Bundle source — the injected IIFE page-bundle lives in @real-a11y-dev/browser,
// which is private and inlined into this package. It arrives as SOURCE TEXT, not
// a path: a path computed from its `import.meta.url` would resolve inside THIS
// package's dist, where the file is not. `pageBundleSource()` caches internally.
// ---------------------------------------------------------------------------
function readBundle(): string {
  return pageBundleSource();
}

// ---------------------------------------------------------------------------
// Minimal structural types — consumers don't need to install playwright/
// @playwright/test to get correct types for the handle.
// ---------------------------------------------------------------------------

/**
 * Minimal structural type for a Playwright audit target. Accepts a real `Page`
 * — and, with `tree: "dom"`, also a `Frame`, which is how that tree audits
 * iframe content (its extraction never descends into iframes; see `attach`).
 */
export type PlaywrightPage = {
  /**
   * Playwright accepts either a function (with an optional serialisable
   * argument) or a raw source string. The string form is how `attach` injects
   * the page bundle — see the CSP note there.
   */
  evaluate<R>(
    pageFunction: ((arg: unknown) => R) | string,
    arg?: unknown,
  ): Promise<R>;
  /**
   * Present on `Page`, absent on `Frame` — hence optional. When available,
   * `attach` uses it to re-inject the bundle into every future document, so the
   * handle survives navigation.
   */
  addInitScript?(script: { content: string }): Promise<unknown>;
};

export interface AttachOptions {
  /**
   * CSS selector for the element to use as the audit root, as
   * `document.querySelector` resolves it: the first match in the page's own
   * document, never inside a shadow root or an `<iframe>`. Snapshots and
   * assertions then read that element and what it holds, with either tree.
   * One that matches nothing rejects on the first read.
   * Defaults to `"body"`.
   *
   * With the native tree (the default) the scope is exactly the element's
   * subtree in Chromium's tree. It doesn't widen to the page for an overlay
   * mounted outside the root, as the DOM tree does, and behind an open modal
   * dialog it is empty, because Chromium's tree is. The tab sequence and
   * `treeSnapshot({ mode: "dom" })` walk the page from the element, with
   * either tree.
   */
  rootSelector?: string;
  /**
   * Which producer builds the tree:
   * - `"native"` (default) — Chromium's own accessibility tree, the one it
   *   gives assistive technology, read over CDP (`@real-a11y-dev/browser`'s
   *   `nativeTree`). Every method works. The two views that exist only in the
   *   page run there, as the DOM tree's do: `tabSequenceSnapshot()` (a native
   *   tree knows what can take focus, not the order Tab visits it in) and
   *   `treeSnapshot({ mode: "dom" })`. Chromium only, and a `Page` only:
   *   `attach()` rejects in Firefox or WebKit, and on a `Frame`.
   * - `"dom"` — the tree this package builds in the page, by walking the
   *   DOM there: the injected page-bundle. Any browser, and a `Frame`. It
   *   was the default before the native tree; pass it to keep comparing with
   *   a snapshot committed then.
   */
  tree?: "dom" | "native";
  /**
   * Strict mode (ADR-0001's `redactInput`), for either tree: no node carries a
   * field value, and a name that would carry one, or a rich-text editor's
   * typed text, reads `"[redacted]"` whole. It holds for every method of the
   * handle: snapshots, the tab sequence and assertion messages. Default
   * false: each field's announced value is held, with sensitive fields
   * (`type="password"`, a credential or payment `autocomplete`) as
   * `"[redacted]"`, and snapshots print values only with
   * `treeSnapshot({ values: true })`.
   */
  redactInput?: boolean;
}

export interface TreeSnapshotOptions {
  /**
   * `"a11y"` (default) prints the handle's accessibility tree. `"dom"` prints
   * the page's DOM as this package walks it in the page, with either tree:
   * Chromium's accessibility tree has no view of the DOM.
   */
  mode?: "a11y" | "dom";
  /**
   * Regex patterns whose matches are replaced with `[REDACTED]` in accessible
   * names — keeps snapshots deterministic across runs. Mirrors the jsdom
   * `treeSnapshot` option; the adapter marshals each `RegExp` across the
   * `page.evaluate()` boundary (a `RegExp` can't be serialised directly) and
   * reconstructs it inside the page.
   */
  redact?: RegExp[];
  /** Include generic container nodes (`role="generic"`). Default false. */
  includeGeneric?: boolean;
  /**
   * Print each field's announced value — `textbox "Email" = "jane@x.com"`.
   * Default false, so an existing committed snapshot stays byte-identical. A
   * sensitive field (`type="password"`, a credential or payment `autocomplete`)
   * prints `"[redacted]"`. Mirrors the jsdom `treeSnapshot` option.
   */
  values?: boolean;
  /**
   * Print the states, description and announced properties a screen reader
   * presents beyond role and name, as a `{…}` block:
   * `checkbox "Subscribe" {checked=false}`. Default true. Pass `false` for
   * the text without blocks. Mirrors the jsdom `treeSnapshot` option.
   */
  states?: boolean;
}

/** Options for the adapter's {@link SemanticNavigatorPageHandle.tabSequenceSnapshot}. */
export interface TabSequenceSnapshotOptions {
  /**
   * Print each stop's `{…}` states block — `checkbox "Subscribe" {checked}`.
   * Default true. Pass `false` for the text without blocks. Mirrors the jsdom
   * `tabSequenceSnapshot` option.
   */
  states?: boolean;
}

export interface SemanticNavigatorPageHandle {
  /** Serialised A11y (or DOM) tree — deterministic, safe to snapshot. */
  treeSnapshot(options?: TreeSnapshotOptions): Promise<string>;
  /** Indented heading outline (h1..h6) in document order. */
  outlineSnapshot(): Promise<string>;
  /**
   * Focusable elements in the order Tab visits them, one per line. Walked in
   * the page with either tree: the order exists only there, as for the CLI's
   * `tabs`. With the native tree the page bundle is injected on first use.
   */
  tabSequenceSnapshot(options?: TabSequenceSnapshotOptions): Promise<string>;
  /** Throws if any interactive element, treeitem, tooltip, meter or progressbar has an empty accessible name. */
  assertNoUnlabeledInteractive(): Promise<void>;
  /** Throws if heading levels are skipped or there is not exactly one h1. */
  assertHeadingOrder(): Promise<void>;
  /** Throws if any dialog/alertdialog has no accessible name. */
  assertDialogsLabeled(): Promise<void>;
  /** Throws if the main/banner/contentinfo landmark structure is incorrect. */
  assertLandmarkStructure(): Promise<void>;
  /** Throws if two buttons, links, checkboxes or switches share an accessible name, or two radios, options, tabs, menu items or tree items in one container. */
  assertUniqueInteractiveNames(): Promise<void>;
  /**
   * Record what a keyboard and screen-reader user meets from now on, in
   * order: where focus goes, what live regions announce, and the keys,
   * clicks and typing that caused it (`{ interactions: false }` leaves those
   * out). The
   * lines are the ones jsdom's `recordTimeline` prints, and `stop()` returns
   * the same box:
   *
   * ```ts
   * const timeline = await sn.recordTimeline("main");
   * await page.getByRole("button", { name: "Delete draft" }).click();
   * await expect(page.getByText("Draft deleted.")).toBeVisible();
   * expect((await timeline.stop()).text).toMatchSnapshot("delete-draft.txt");
   * ```
   *
   * `root` is a CSS selector, default the handle's `rootSelector`. The
   * recorder runs in the page with either `tree` (the order exists only
   * there), keeps the handle's `redactInput`, and records the page's main
   * frame, so it needs a `Page` in Chromium. A navigation ends it: `stop()`
   * then returns what came before, and a note saying so. One recording per
   * page at a time, so call `stop()` even when the test fails first.
   */
  recordTimeline(options?: RecordTimelineOptions): Promise<PlaywrightTimeline>;
  recordTimeline(
    root: string | undefined,
    options?: RecordTimelineOptions,
  ): Promise<PlaywrightTimeline>;
}

/** `recordTimeline`'s two forms, `(options?)` and `(root, options?)`. */
function timelineFor(
  page: PlaywrightPage,
  rootSelector: string,
  redactInput: boolean,
) {
  return (
    rootOrOptions?: string | RecordTimelineOptions,
    options?: RecordTimelineOptions,
  ): Promise<PlaywrightTimeline> => {
    // Options are a plain object. Anything else in the first place is a
    // root, so a Locator reaches the "must be a CSS selector" error rather
    // than being read as options and widening the recording to the default.
    const proto =
      typeof rootOrOptions === "object" && rootOrOptions !== null
        ? (Object.getPrototypeOf(rootOrOptions) as unknown)
        : undefined;
    const isOptions = proto === Object.prototype || proto === null;
    const root = isOptions ? undefined : rootOrOptions;
    return recordPageTimeline(
      page,
      root === undefined ? rootSelector : (root as string),
      isOptions ? (rootOrOptions as RecordTimelineOptions) : (options ?? {}),
      redactInput,
    );
  };
}

// ---------------------------------------------------------------------------
// attach()
// ---------------------------------------------------------------------------

/**
 * Return a handle that snapshots and audits a Playwright page. By default it
 * reads Chromium's own accessibility tree over CDP; `{ tree: "dom" }` injects
 * the Real A11y audit helpers into the page instead and wraps each one in a
 * `page.evaluate()` call.
 *
 * The native tree needs a `Page` in Chromium: in Firefox or WebKit, or on a
 * `Frame`, `attach()` rejects and names `{ tree: "dom" }`, which reads there.
 *
 * @example
 * ```ts
 * import { attach } from "@real-a11y-dev/testing/playwright";
 *
 * test("heading order", async ({ page }) => {
 *   await page.goto("/");
 *   const sn = await attach(page);
 *   await sn.assertHeadingOrder();
 *   expect(await sn.treeSnapshot()).toMatchSnapshot();
 * });
 * ```
 *
 * @example Narrow the audit root to a specific element
 * ```ts
 * const sn = await attach(page, { rootSelector: "main" });
 * await sn.assertNoUnlabeledInteractive();
 * ```
 *
 * ## iframes
 *
 * The native tree reads every frame, under its `html-iframe` row, so the
 * default handle on a `Page` covers an embedded checkout or payment frame.
 *
 * The DOM producer (`{ tree: "dom" }`) walks one document. It never descends
 * into an `<iframe>` — the frame is a single `group` node and its contents are
 * absent from every snapshot and assertion. So a page embedding a checkout or
 * payment iframe audits **clean while that content is never checked**. With
 * that tree, audit a frame by attaching to it directly:
 *
 * ```ts
 * const outer = await attach(page, { tree: "dom" }); // host document only
 * const frame = page.frame({ name: "checkout" })!;   // or page.frames()[1]
 * const inner = await attach(frame, { tree: "dom" }); // the iframe's document
 * await inner.assertNoUnlabeledInteractive();
 * ```
 *
 * ## Navigation
 *
 * The native tree is read again on every call, so the handle follows the page
 * across `goto()`. With `{ tree: "dom" }` the bundle lives on `window`, and a
 * navigation wipes it. When the target is a `Page`, `attach` registers an init
 * script so every subsequent document re-injects it automatically and the
 * handle keeps working across `goto()`. A `Frame` has no `addInitScript`;
 * re-`attach` after it navigates.
 */
export async function attach(
  page: PlaywrightPage,
  options: AttachOptions = {},
): Promise<SemanticNavigatorPageHandle> {
  const rootSelector = options.rootSelector ?? "body";

  // Any truthy value: a plain-JS `redactInput: 1` must not fail open.
  const redactInput = Boolean(options.redactInput);
  // A value neither producer answers to is refused rather than read as one of
  // them: a plain-JS `tree: "Native"` must not quietly pick a tree.
  const tree: unknown = options.tree ?? "native";
  if (tree !== "native" && tree !== "dom") {
    throw new TypeError(
      `${PREFIX} tree must be "native" or "dom" (received ${typeof tree === "string" ? `"${tree}"` : String(tree)}).`,
    );
  }
  // Native producer: no page-bundle injection — read Chromium's own tree over
  // CDP and run the same serialize/audit helpers in Node. Same handle shape.
  if (tree === "native") {
    return attachNative(page, rootSelector, { redactInput });
  }

  // Inject the bundle by EVALUATING its source rather than appending a
  // <script> element. `addScriptTag` inserts a real inline <script>, which a
  // page whose CSP `script-src` lacks 'unsafe-inline' blocks outright — and
  // pointing tests at a production-like deployment is exactly when that bites.
  // `page.evaluate(source)` runs through the debugger protocol instead and is
  // not subject to the page's CSP (the same approach axe-core's Playwright
  // adapter takes). The bundle is `var __realA11y__ = (…)(…)`, so evaluating it
  // completes with `undefined` — nothing non-serialisable crosses back.
  // Calling this repeatedly on one page stays harmless: the IIFE just
  // overwrites the same global.
  const bundle = readBundle();

  // Survive navigation. The global lives on `window`, so `page.goto()` (or any
  // hard navigation) wipes it and every later handle call would explode inside
  // the page. An init script re-injects the bundle into each new document, so
  // the handle stays usable across a multi-page test. `Frame` has no
  // `addInitScript` — those callers re-attach after navigating, and the guard
  // in the page functions tells them so.
  //
  // `addInitScript` runs its content inside a function wrapper, so the bundle's
  // top-level `var __realA11y__` would be function-scoped rather than global.
  // Promote it explicitly. (Plain `page.evaluate(source)` runs at global scope,
  // so the `var` already lands on `window` there — no promotion needed.)
  await page.addInitScript?.({
    content: `${bundle}\n;globalThis.__realA11y__ = __realA11y__;`,
  });

  await page.evaluate(bundle);

  // Verify the injection succeeded before returning the handle.
  const ready = await page.evaluate(
    () =>
      typeof (globalThis as Record<string, unknown>).__realA11y__ === "object",
  );
  if (!ready) {
    throw new Error(
      "@real-a11y-dev/testing/playwright: injection failed — " +
        "`__realA11y__` is not an object after injecting the page bundle. " +
        "If the page sends a Content-Security-Policy, create the browser " +
        "context with `{ bypassCSP: true }` and try again.",
    );
  }

  // ── Core helper: call a named export from the page bundle ───────────────

  // In strict mode every helper gets a tree extracted in it rather than the
  // root, which each of them takes as well: a name is built at extraction, so
  // that is the one place a value can be kept out of it.
  function evalFn<T>(fnName: string, extraArgs: unknown[] = []): Promise<T> {
    type EvalArg = {
      selector: string;
      fn: string;
      args: unknown[];
      strict: boolean;
    };
    return page.evaluate(
      (arg) => {
        const { selector, fn, args, strict } = arg as EvalArg;
        const ra = (globalThis as Record<string, unknown>)
          .__realA11y__ as Record<
          string,
          (root: unknown, ...a: unknown[]) => unknown
        >;
        // The global is gone when the document changed under us. Say so —
        // dereferencing it gave "Cannot read properties of undefined", which
        // names neither the cause nor the fix.
        if (!ra) {
          throw new Error(
            "@real-a11y-dev/testing/playwright: the page bundle is missing — " +
              "this document navigated since attach(). Call attach() again.",
          );
        }
        // Fail loudly on a selector that matches nothing. Falling back to
        // <body> would silently audit the whole page — a typo'd or since-
        // refactored `rootSelector` would then pass assertions and snapshot
        // the entire document while looking like it checked one region.
        // (The implicit default is the literal selector "body", which always
        // matches, so this only ever fires for an explicit selector.)
        //
        // Through the prototype, not `document.querySelector`: `Document` has
        // [LegacyOverrideBuiltIns], so an `<img name="querySelector">` on the
        // page IS `document.querySelector` and every call would reject — even
        // with no rootSelector. This function is serialized into the page, so
        // it can't import core's clobber-safe readers; it reaches the method
        // itself.
        const root = Document.prototype.querySelector.call(document, selector);
        if (!root) {
          throw new Error(
            `@real-a11y-dev/testing/playwright: rootSelector "${selector}" matched no element.`,
          );
        }
        // The tab order reads the DOM view, which keeps an `aria-hidden` stop.
        const extract =
          fn === "tabSequenceSnapshot" ? ra.extractDomTree : ra.extractA11yTree;
        const input = strict ? extract(root, { redactInput: true }) : root;
        return ra[fn](input, ...args) as T;
      },
      {
        selector: rootSelector,
        fn: fnName,
        args: extraArgs,
        strict: redactInput,
      } satisfies EvalArg,
    );
  }

  return {
    treeSnapshot(opts: TreeSnapshotOptions = {}) {
      const { mode, redact, includeGeneric, values, states } = opts;
      // `RegExp` doesn't survive `page.evaluate()` serialisation — it arrives
      // as an empty `{}`. Marshal each pattern to a plain `{ source, flags }`
      // pair and rebuild the `RegExp` inside the page.
      const redactParts = redact?.map((re) => ({
        source: re.source,
        flags: re.flags,
      }));

      type TreeArg = {
        selector: string;
        mode?: "a11y" | "dom";
        redact?: { source: string; flags: string }[];
        includeGeneric?: boolean;
        values?: boolean;
        states?: boolean;
        redactInput: boolean;
      };

      return page.evaluate(
        (arg) => {
          const a = arg as TreeArg;
          const ra = (globalThis as Record<string, unknown>)
            .__realA11y__ as Record<
            string,
            (root: Element, options?: unknown) => unknown
          >;
          // Same contract as evalFn — name the cause instead of letting an
          // undefined global surface as "Cannot read properties of undefined".
          if (!ra) {
            throw new Error(
              "@real-a11y-dev/testing/playwright: the page bundle is missing — " +
                "this document navigated since attach(). Call attach() again.",
            );
          }
          // Same contract as evalFn: a non-matching rootSelector is an error,
          // not a silent widening of the audit to the whole document. And the
          // same prototype read, for the same shadowed `document.querySelector`.
          const root = Document.prototype.querySelector.call(
            document,
            a.selector,
          );
          if (!root) {
            throw new Error(
              `@real-a11y-dev/testing/playwright: rootSelector "${a.selector}" matched no element.`,
            );
          }
          const options: Record<string, unknown> = {};
          if (a.mode) options.mode = a.mode;
          if (a.includeGeneric !== undefined)
            options.includeGeneric = a.includeGeneric;
          if (a.values !== undefined) options.values = a.values;
          if (a.states !== undefined) options.states = a.states;
          if (a.redactInput) options.redactInput = true;
          if (a.redact)
            options.redact = a.redact.map((r) => new RegExp(r.source, r.flags));
          return ra.treeSnapshot(root, options) as string;
        },
        {
          selector: rootSelector,
          mode,
          redact: redactParts,
          includeGeneric,
          values,
          states,
          redactInput,
        } satisfies TreeArg,
      );
    },
    outlineSnapshot() {
      return evalFn<string>("outlineSnapshot");
    },
    tabSequenceSnapshot(opts: TabSequenceSnapshotOptions = {}) {
      // Only `states` crosses: the in-page call needs no other option, and a
      // plain object survives `page.evaluate()` serialisation as is.
      return evalFn<string>(
        "tabSequenceSnapshot",
        opts.states === undefined ? [] : [{ states: opts.states }],
      );
    },
    assertNoUnlabeledInteractive() {
      return evalFn<void>("assertNoUnlabeledInteractive");
    },
    assertHeadingOrder() {
      return evalFn<void>("assertHeadingOrder");
    },
    assertDialogsLabeled() {
      return evalFn<void>("assertDialogsLabeled");
    },
    assertLandmarkStructure() {
      return evalFn<void>("assertLandmarkStructure");
    },
    assertUniqueInteractiveNames() {
      return evalFn<void>("assertUniqueInteractiveNames");
    },
    recordTimeline: timelineFor(page, rootSelector, redactInput),
  };
}

/** How the native handle words each way a `rootSelector` names no element
 *  to read. A selector that matches nothing reads as the DOM handle's does. */
const NATIVE_ROOT_REFUSALS: Record<NativeRootError["reason"], string> = {
  "no-match": "matched no element.",
  invalid: "is not a valid CSS selector.",
  changed:
    "named a different element by the end of each read: the page is still changing. Wait for it to settle, then read again.",
  excluded: "names an element inside what exclude leaves out.",
};

function rootRefusal(
  selector: string,
  reason: NativeRootError["reason"],
  cause?: unknown,
): Error {
  return new Error(
    `${PREFIX} rootSelector "${selector}" ${NATIVE_ROOT_REFUSALS[reason]}`,
    cause === undefined ? undefined : { cause },
  );
}

/** What a native read needs, as the refusals below begin it. */
const NATIVE_NEEDS = `${PREFIX} the native tree, attach()'s default, is Chromium's own accessibility tree, read from a Page over a CDP session`;

function engineRefusal(engine: string | undefined): string {
  return `${NATIVE_NEEDS}, which Playwright opens only in Chromium, and this page runs in ${engine ?? "another browser"}. Pass { tree: "dom" } to read the tree this package builds in the page, which works in every browser.`;
}

/** Playwright's own refusal of a CDP session outside Chromium. A read meets
 *  it only where {@link engineOf} couldn't name the engine. */
const CDP_CHROMIUM_ONLY = /CDP session is only available in Chromium/;

/** The engine Playwright launched `page` in (`"chromium"`, `"firefox"`,
 *  `"webkit"`), or `undefined` where its context names no browser, as a
 *  persistent context's doesn't. */
function engineOf(page: PlaywrightPage): string | undefined {
  type Launched = {
    context(): { browser(): { browserType(): { name(): string } } | null };
  };
  return (page as unknown as Launched)
    .context()
    .browser()
    ?.browserType()
    .name();
}

/**
 * Why a native read can't run on `page`, or `undefined` when it can or this
 * can't tell. A persistent context's page names no browser, so outside
 * Chromium its first read refuses instead (see `CDP_CHROMIUM_ONLY`).
 */
function nativeUnavailable(page: PlaywrightPage): string | undefined {
  // A `Frame` has no `context()`, which a CDP session is opened on, and nor
  // does a stand-in that only `PlaywrightPage`'s shape asks for.
  if (typeof (page as { context?: unknown }).context !== "function") {
    return `${NATIVE_NEEDS}, and this target has no context() to open one on, as a Frame hasn't. Attach to its page instead: the page's tree holds each frame's document under the frame's html-iframe row. Or pass { tree: "dom" } to read this frame's document alone.`;
  }
  const engine = engineOf(page);
  return engine === undefined || engine === "chromium"
    ? undefined
    : engineRefusal(engine);
}

/** The page bundle's two views a native handle reads in the page. */
type PageView = "tabSequenceSnapshot" | "treeSnapshot";

/** One read {@link readInPage} makes: which view, from which root. */
type PageViewRequest = {
  view: PageView;
  selector: string;
  options: Record<string, unknown>;
  redact?: RegExp[];
};

/** What the in-page half of {@link readInPage} answers. */
type PageViewResult =
  { text: string } | { missing: true } | { refused: "no-match" | "invalid" };

/**
 * Print `view` from the page bundle, in the page, starting at `selector`'s
 * element: what a native handle reads there, because only the page holds it.
 * The bundle is injected on first use, and again after a navigation wipes
 * it, never ahead of a call and never into later documents: a native handle
 * that asks for neither view leaves the page as it found it. A root the page
 * can't start at is refused as the native reads refuse it.
 */
async function readInPage(
  page: PlaywrightPage,
  request: PageViewRequest,
): Promise<string> {
  type ViewArg = Omit<PageViewRequest, "redact"> & {
    redact?: { source: string; flags: string }[];
  };
  const { view, selector, redact } = request;
  const arg: ViewArg = {
    view,
    selector,
    options: request.options,
    // A `RegExp` arrives in the page as `{}`, so each crosses as its parts.
    redact: redact?.map((re) => ({ source: re.source, flags: re.flags })),
  };
  const run = () =>
    page.evaluate((input) => {
      const a = input as ViewArg;
      const ra = (globalThis as Record<string, unknown>).__realA11y__ as
        Partial<Record<PageView, unknown>> | undefined;
      // Only the bundle counts: a `<form name="__realA11y__">` is an object
      // on `window` too, with no views, and injecting replaces it.
      const print = ra?.[a.view];
      if (typeof print !== "function") {
        return { missing: true } satisfies PageViewResult;
      }
      let root: Element | null;
      try {
        // Through the prototype, as the DOM handle reads it: a page can
        // shadow `document.querySelector` with a named element.
        root = Document.prototype.querySelector.call(document, a.selector);
      } catch (error) {
        if ((error as { name?: unknown }).name !== "SyntaxError") throw error;
        return { refused: "invalid" } satisfies PageViewResult;
      }
      if (!root) return { refused: "no-match" } satisfies PageViewResult;
      const options = { ...a.options };
      if (a.redact)
        options.redact = a.redact.map((r) => new RegExp(r.source, r.flags));
      const text = (print as (root: Element, options: unknown) => string).call(
        ra,
        root,
        options,
      );
      return { text } satisfies PageViewResult;
    }, arg) as Promise<PageViewResult>;

  let result = await run();
  if ("missing" in result) {
    // At global scope, so the bundle's `var __realA11y__` lands on `window`.
    await page.evaluate(readBundle());
    result = await run();
  }
  if ("refused" in result) throw rootRefusal(selector, result.refused);
  if ("missing" in result) {
    throw new Error(
      `${PREFIX} injection failed — \`__realA11y__.${view}\` is not a function after injecting the page bundle.`,
    );
  }
  return result.text;
}

/**
 * Native-producer variant of {@link attach}, and its default: reads
 * Chromium's own accessibility tree over CDP (`nativeTree`) and runs the same
 * serialize/audit helpers in Node, so it returns the same handle shape as
 * `attach(page, { tree: "dom" })`. Each call re-reads the tree so the handle
 * reflects the live page, matching the DOM handle's per-call re-extraction —
 * in strict mode when `redactInput` is set, on every read.
 *
 * Two views exist only in the page, and are read there with the page bundle
 * as the DOM handle reads them (`readInPage`): the tab sequence, since a
 * native tree knows what can take focus but not the order Tab visits it in,
 * and `treeSnapshot({ mode: "dom" })`, the page's DOM.
 *
 * A `rootSelector` other than the default scopes every read to that element:
 * the whole document is still read and classified, then cut at the element
 * (`nativeTree`'s `rootSelector`). The two in-page views start their walk at
 * it instead, as the CLI's `tabs --root` does. It is resolved again on each
 * read, as the DOM handle resolves it, so a selector that matches nothing
 * rejects there, with the DOM handle's wording, and never widens to the whole
 * page.
 */
async function attachNative(
  page: PlaywrightPage,
  rootSelector: string,
  treeOptions: { redactInput: boolean },
): Promise<SemanticNavigatorPageHandle> {
  const unavailable = nativeUnavailable(page);
  if (unavailable) throw new Error(unavailable);
  // `nativeTree` needs a full Playwright `Page` (it opens a CDP session). Derive
  // its exact parameter type from the function so this file needs no direct
  // `playwright` import (keeping the DOM path's structural-typing contract).
  const nativePage = page as unknown as Parameters<typeof nativeTree>[0];
  // The default root is the whole document, read as it always was. The
  // literal, not whatever `body` resolves to: nothing is looked up for it.
  const readOptions =
    rootSelector === "body" ? treeOptions : { ...treeOptions, rootSelector };
  const getTree = async () => {
    try {
      return await nativeTree(nativePage, readOptions);
    } catch (error) {
      if (error instanceof NativeRootError) {
        throw rootRefusal(error.selector, error.reason, error);
      }
      if (error instanceof Error && CDP_CHROMIUM_ONLY.test(error.message)) {
        throw new Error(engineRefusal(undefined), { cause: error });
      }
      throw error;
    }
  };
  // The in-page views keep the handle's root and strict mode.
  const inPage = (
    view: PageView,
    options: Record<string, unknown>,
    redact?: RegExp[],
  ) =>
    readInPage(page, {
      view,
      selector: rootSelector,
      options: treeOptions.redactInput
        ? { ...options, redactInput: true }
        : options,
      redact,
    });

  return {
    async treeSnapshot(opts: TreeSnapshotOptions = {}) {
      const { mode, redact, includeGeneric, values, states } = opts;
      // The DOM view is the page's DOM, which Chromium's accessibility tree
      // has no view of: walk it in the page, as the DOM handle does.
      if (mode === "dom") {
        return inPage(
          "treeSnapshot",
          { mode, includeGeneric, values, states },
          redact,
        );
      }
      return serializeTree(await getTree(), {
        redact,
        includeGeneric,
        values,
        states,
      });
    },
    async outlineSnapshot() {
      return serializeOutline(await getTree());
    },
    tabSequenceSnapshot(opts: TabSequenceSnapshotOptions = {}) {
      // In the page, as the CLI's `tabs` and the MCP's `get_tab_order` read
      // it: `tabindex` never reaches a native node, so Chromium's tree knows
      // what can take focus but not the order Tab visits it in.
      return inPage(
        "tabSequenceSnapshot",
        opts.states === undefined ? {} : { states: opts.states },
      );
    },
    async assertNoUnlabeledInteractive() {
      assertRules(await getTree(), ["no-unlabeled-interactive"]);
    },
    async assertHeadingOrder() {
      assertRules(await getTree(), ["heading-order"]);
    },
    async assertDialogsLabeled() {
      assertRules(await getTree(), ["dialog-labeled"]);
    },
    async assertLandmarkStructure() {
      assertRules(await getTree(), ["landmark-structure"]);
    },
    async assertUniqueInteractiveNames() {
      assertRules(await getTree(), ["unique-interactive-names"]);
    },
    // In the page, as with the DOM tree (ADR-0002): a native tree has no
    // record of the order a page moved focus and announced in.
    recordTimeline: timelineFor(page, rootSelector, treeOptions.redactInput),
  };
}
