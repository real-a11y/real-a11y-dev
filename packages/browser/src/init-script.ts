/**
 * Init scripts: the user's own JavaScript, run in the page before any of the
 * page's own scripts on every navigation of the tab this session opened — to
 * put the app in the state its tests run in (a `sessionStorage` key a dev-only
 * mock layer reads, say), which a storage-state file can't carry.
 *
 * Added with `page.addInitScript`, on the tab, never the browser context: over
 * CDP the context is the user's own browser, and a context-level script would
 * run in every tab they have open.
 *
 * A script that throws, or doesn't parse, leaves the page in its default state,
 * and Chromium carries on loading it. Audited like that, the run would report
 * on a state nobody asked for and exit 0. So each script is checked twice:
 *
 * - **Before launch**, {@link readInitScript} compiles it as a classic script
 *   (`vm.Script`), the grammar Chromium parses it with, so a syntax error
 *   fails the run before a browser starts.
 * - **After each `open()`**, {@link instrumentInitScript} has appended one
 *   statement to it that records, in the top frame only, that it ran to its
 *   end; {@link initScriptsNotRun} reads that record back. A script that threw
 *   never reaches the statement. Only the top frame counts: the script runs in
 *   every frame, and a sandboxed or cross-origin iframe where it throws (no
 *   `sessionStorage` there, say) leaves the page being audited as asked.
 *
 * Playwright evaluates each script inside a function of its own, so not even
 * a top-level `var` becomes a global: a script that wants to leave something
 * for the page (or for the next script) sets it on `window` or in storage.
 * The record is appended to that function's body, so it adds no scope of
 * its own.
 */

import { readFileSync } from "node:fs";
import { Script } from "node:vm";

import type { Browser, BrowserContext, Page } from "playwright";

/** One init script, read and syntax-checked by {@link readInitScript}. */
export interface InitScript {
  /** How errors name it: the path as the user gave it. */
  label: string;
  /** The script's source text. */
  source: string;
}

/**
 * The global the instrumented scripts record into, under `Symbol.for` so
 * nothing on the page collides with it by name.
 */
const RAN_KEY = "@real-a11y-dev/browser.init-scripts-ran";

/** The `sourceURL` each script is evaluated under, so a stack names it. */
const SOURCE_URL_PREFIX = "real-a11y-init-script:";

/**
 * Read `path` and check that it parses as a classic script. Throws an `Error`
 * whose message names `label` (default: `path`) and says what is wrong; the
 * file's contents never appear in it.
 */
export function readInitScript(path: string, label = path): InitScript {
  let source: string;
  try {
    source = readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new Error(
      code === "ENOENT"
        ? `init script not found: ${label}`
        : code === "EISDIR"
          ? `init script is a directory, not a file: ${label}`
          : `init script could not be read: ${label}`,
      { cause: err },
    );
  }
  // A hashbang is legal only as a script's very first characters, and
  // Playwright evaluates the script inside a function, where it isn't. Kept
  // as a comment, the file parses the same in the page as it does here.
  if (source.startsWith("#!")) source = `//${source.slice(2)}`;
  try {
    new Script(source, { filename: label });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`init script does not parse: ${label}: ${message}`, {
      cause: err,
    });
  }
  return { label, source };
}

/**
 * The text actually added to the page for script `index` of a session: the
 * script, then a statement recording that it ran to its end in the top frame.
 * The newline before it ends a trailing `//` comment; the `;` ends a trailing
 * expression statement.
 */
export function instrumentInitScript(
  script: InitScript,
  index: number,
): string {
  const record =
    `;if (window === window.top) ` +
    `(globalThis[Symbol.for(${JSON.stringify(RAN_KEY)})] ||= []).push(${index});`;
  // A label is a path, which can hold any character, so it is reduced to one
  // a URL survives before it becomes the sourceURL.
  const name = encodeURIComponent(script.label);
  return `${script.source}\n${record}\n//# sourceURL=${SOURCE_URL_PREFIX}${name}\n`;
}

/**
 * Add `scripts` to `page`, to run before the page's own on every navigation
 * from here on. Call it before the tab's first `goto`.
 */
export async function addInitScripts(
  page: Page,
  scripts: readonly InitScript[],
): Promise<void> {
  for (const [index, script] of scripts.entries()) {
    await page.addInitScript({ content: instrumentInitScript(script, index) });
  }
}

/** Whether an error's stack names one of our init scripts. */
export function isInitScriptError(error: Error): boolean {
  return (error.stack ?? "").includes(SOURCE_URL_PREFIX);
}

/**
 * The scripts that didn't run to their end in `page`'s top frame, in order —
 * empty when every one did. Reads the record {@link instrumentInitScript}
 * leaves, so it describes the document loaded now.
 */
export async function initScriptsNotRun(
  page: Page,
  scripts: readonly InitScript[],
): Promise<InitScript[]> {
  if (scripts.length === 0) return [];
  const ran = await page.evaluate((key) => {
    const list = (globalThis as Record<symbol, unknown>)[Symbol.for(key)];
    return Array.isArray(list)
      ? list.filter((n): n is number => typeof n === "number")
      : [];
  }, RAN_KEY);
  const done = new Set(ran);
  return scripts.filter((_, index) => !done.has(index));
}

/**
 * `BrowserSession.open`'s refusal when an init script didn't run to its end in
 * the page it opened: the page is in a state nobody asked for, so it isn't
 * read.
 */
export class InitScriptError extends Error {
  override readonly name = "InitScriptError";
  constructor(
    /** The script's label, as {@link readInitScript} was given it. */
    readonly script: string,
    /** What the page reported it threw, when it reported anything. */
    readonly reason: string | undefined,
  ) {
    super(
      `Init script ${script} did not run to its end in the page${reason ? `: ${reason}` : ""}.`,
    );
  }
}

/**
 * A session's init scripts on the one tab it opens: added before the tab's
 * first load, and checked after each `open()`.
 */
export class InitScriptTab {
  /**
   * What the page reported the scripts threw since the last {@link reset},
   * by message — the reason an {@link InitScriptError} gives.
   */
  private errors: string[] = [];

  constructor(private readonly scripts: readonly InitScript[]) {}

  /** Add the scripts to a tab just opened, before its first navigation. */
  async prepare(page: Page): Promise<void> {
    if (this.scripts.length === 0) return;
    page.on("pageerror", (error) => {
      if (isInitScriptError(error)) this.errors.push(error.message);
    });
    await addInitScripts(page, this.scripts);
  }

  /** A fresh tab in `context`, with the scripts added before its first load. */
  async openTab(context: BrowserContext): Promise<Page> {
    const page = await context.newPage();
    await this.prepare(page);
    return page;
  }

  /** Forget what earlier loads reported, as a new `open()` begins. */
  reset(): void {
    this.errors = [];
  }

  /**
   * Refuse a page a script didn't finish setting up, and close its tab
   * first, so no later read of the session (an MCP tool, a checkpoint, or a
   * `--session` run that finds the tab already on its URL and skips the
   * load) reads the page in its default state, or any page at all: each
   * says no page is open, and the next `open()` starts a fresh tab.
   */
  async assertRan(page: Page): Promise<void> {
    const [first] = await initScriptsNotRun(page, this.scripts);
    if (first === undefined) return;
    await page.close().catch(() => {});
    // The message the page reported, cut short: a reason, not a dump.
    const reported = this.errors[0];
    const reason =
      reported === undefined || reported.length <= 200
        ? reported
        : `${reported.slice(0, 199)}…`;
    throw new InitScriptError(first.label, reason);
  }
}

/**
 * The tab a session can go on using for an emulation it already has: its live
 * one, or, when that was closed ({@link InitScriptTab.assertRan} closes a
 * refused page's) while its browser and context live on, a fresh tab in the
 * same context. A rebuilt context would drop the cookies and storage the run
 * gathered there, so a signed-in run could read its next page signed out.
 * `undefined` when the session needs a new context.
 */
export async function reuseTab(
  session: { page?: Page; context?: BrowserContext; browser?: Browser },
  sameEmulation: boolean,
  tab: InitScriptTab,
): Promise<Page | undefined> {
  const { page, context, browser } = session;
  if (!sameEmulation || page === undefined) return undefined;
  if (!page.isClosed()) return page;
  if (context === undefined || !browser?.isConnected()) return undefined;
  return tab.openTab(context);
}
