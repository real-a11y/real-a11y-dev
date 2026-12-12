/**
 * Playwright adapter for @real-a11y-dev/testing.
 *
 * Separate entrypoint so bundlers don't pull `playwright` into consumers
 * that only use the jsdom/Vitest helpers.
 *
 * Architecture:
 *   1. `attach()` carries the pre-built IIFE page-bundle as inlined source
 *      text from `@real-a11y-dev/browser` (the single home for the bundle).
 *   2. Injects it into the Playwright page by evaluating its source, which
 *      sets `window.__realA11y__` inside the browser. Evaluating rather than
 *      appending a `<script>` keeps injection working on pages that ship a
 *      strict Content-Security-Policy (see `attach`).
 *   3. Returns a `SemanticNavigatorPageHandle` whose methods call
 *      `page.evaluate()`, routing each call through the injected bundle.
 *
 * Error propagation: when an assertion function throws inside the page,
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
 * — and also a `Frame`, which is how you audit iframe content (extraction never
 * descends into iframes; see `attach`).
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
   * With `tree: "native"` the scope is exactly the element's subtree in
   * Chromium's tree. It doesn't widen to the page for an overlay mounted
   * outside the root, as the DOM tree does, and behind an open modal dialog
   * it is empty, because Chromium's tree is.
   */
  rootSelector?: string;
  /**
   * Which producer builds the tree:
   * - `"dom"` (default) — the injected page-bundle walks the light DOM.
   * - `"native"` — Chromium's own accessibility tree over CDP
   *   (`@real-a11y-dev/browser`'s `nativeTree`). Read-only: snapshot +
   *   assertion methods work, `rootSelector` scopes them, and
   *   `tabSequenceSnapshot()` throws (tab order needs interaction data a
   *   native tree doesn't carry).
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
  /** `"a11y"` (default) or `"dom"` tree extraction mode. */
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
  /** Focusable elements in computed tab order, numbered. */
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
 * Inject the Real A11y audit helpers into a Playwright page and return a
 * handle that wraps each helper in a `page.evaluate()` call.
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
 * ## iframes are not traversed (DOM producer)
 *
 * Extraction walks one document. It never descends into an `<iframe>` — the
 * frame is a single `group` node and its contents are absent from every
 * snapshot and assertion. So a page embedding a checkout or payment iframe
 * audits **clean while that content is never checked**. The native producer
 * (`{ tree: "native" }`) reads every frame, under its `html-iframe` row. With the
 * DOM producer, audit a frame by attaching to it directly:
 *
 * ```ts
 * const outer = await attach(page);                  // host document only
 * const frame = page.frame({ name: "checkout" })!;   // or page.frames()[1]
 * const inner = await attach(frame);                 // the iframe's document
 * await inner.assertNoUnlabeledInteractive();
 * ```
 *
 * ## Navigation
 *
 * The bundle lives on `window`, so a navigation wipes it. When the target is a
 * `Page`, `attach` registers an init script so every subsequent document
 * re-injects it automatically and the handle keeps working across `goto()`.
 * A `Frame` has no `addInitScript`; re-`attach` after it navigates.
 */
export async function attach(
  page: PlaywrightPage,
  options: AttachOptions = {},
): Promise<SemanticNavigatorPageHandle> {
  const rootSelector = options.rootSelector ?? "body";

  // Native producer: no page-bundle injection — read Chromium's own tree over
  // CDP and run the same serialize/audit helpers in Node. Same handle shape.
  // Any truthy value: a plain-JS `redactInput: 1` must not fail open.
  const redactInput = Boolean(options.redactInput);
  if (options.tree === "native") {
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
        const input = strict
          ? ra.extractA11yTree(root, { redactInput: true })
          : root;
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
};

/**
 * Native-producer variant of {@link attach}: reads Chromium's own accessibility
 * tree over CDP (`nativeTree`) and runs the same serialize/audit helpers in
 * Node, so `attach(page, { tree: "native" })` returns the same handle shape.
 *
 * The native tree is read-only: snapshot + assertion methods work;
 * `tabSequenceSnapshot()` throws (tab order needs interaction data the
 * native tree doesn't carry). Each call re-reads the tree so the handle
 * reflects the live page, matching the DOM handle's per-call re-extraction —
 * in strict mode when `redactInput` is set, on every read.
 *
 * A `rootSelector` other than the default scopes every read to that element:
 * the whole document is still read and classified, then cut at the element
 * (`nativeTree`'s `rootSelector`). It is resolved again on each read, as the
 * DOM handle resolves it, so a selector that matches nothing rejects there,
 * with the DOM handle's wording, and never widens to the whole page.
 */
async function attachNative(
  page: PlaywrightPage,
  rootSelector: string,
  treeOptions: { redactInput: boolean },
): Promise<SemanticNavigatorPageHandle> {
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
      if (!(error instanceof NativeRootError)) throw error;
      throw new Error(
        `@real-a11y-dev/testing/playwright: rootSelector "${error.selector}" ${NATIVE_ROOT_REFUSALS[error.reason]}`,
        { cause: error },
      );
    }
  };

  return {
    async treeSnapshot(opts: TreeSnapshotOptions = {}) {
      // `mode` is a DOM-producer concept (a11y vs raw-tag view); the native tree
      // is Chromium's own a11y tree, so it is ignored here.
      return serializeTree(await getTree(), {
        redact: opts.redact,
        includeGeneric: opts.includeGeneric,
        values: opts.values,
        states: opts.states,
      });
    },
    async outlineSnapshot() {
      return serializeOutline(await getTree());
    },
    tabSequenceSnapshot(): Promise<string> {
      // A native tree carries no interaction facet, so tab order can't be
      // computed. Reject rather than return a misleading "(nothing focusable)".
      // Don't read the tree first — the rejection is unconditional, so an
      // unrelated CDP read failure must not mask this read-only explanation.
      return Promise.reject(
        new Error(
          "@real-a11y-dev/testing/playwright: tabSequenceSnapshot() is not " +
            'available with { tree: "native" } — a native tree is read-only and ' +
            'carries no focusability/interaction data. Use { tree: "dom" }.',
        ),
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
