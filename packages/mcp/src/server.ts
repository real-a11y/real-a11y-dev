/**
 * Real A11y MCP server.
 *
 * Exposes the semantic accessibility tree — and, more importantly, the audit
 * results — to AI agents over the Model Context Protocol.
 *
 * Design: audit-first. The `audit_page` tool is the reason this server exists;
 * the `get_*` tools are perception primitives that also let it stand alone
 * without a separate browser-automation MCP.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ALL_RULES } from "@real-a11y-dev/audit";
import type { A11yRule } from "@real-a11y-dev/audit";
import type { A11ySession } from "@real-a11y-dev/browser";
import { redactUrl } from "@real-a11y-dev/snapshot";
import { z } from "zod";

import { registerActTools } from "./act-tools.js";
import { registerCheckpointTools } from "./checkpoint-tools.js";
import type { CheckpointStore } from "./checkpoints.js";
import { assertExcludeGrammar, excludeOption } from "./exclude.js";
import { registerInspectTools } from "./inspect-tools.js";
import { assertGrammar, type ReadTree } from "./native-root.js";
import {
  serverInstructions,
  serverNotes,
  sessionErrText,
} from "./server-text.js";
import {
  DEFAULT_SESSION,
  singleSessionManager,
  type SessionManager,
  type SessionRecord,
} from "./sessions.js";
import { markIfWithheld, registerTimelineTools } from "./timeline-tools.js";
import { errText, pageTitle, READ_ONLY, text } from "./tool-output.js";

export {
  McpSessionManager,
  singleSessionManager,
  DEFAULT_SESSION,
  SESSION_NAME_RE,
  // The error contract of a custom `SessionManager`: this package bundles the
  // private registry, so these classes are only importable from HERE — an
  // embedder that can't reach them can only throw refusals the server won't
  // recognize as tool errors.
  SessionRegistryError,
  RegistryShutdownError,
  type SessionManager,
  type SessionRecord,
  type SessionInfo,
  type McpSessionManagerOptions,
} from "./sessions.js";

export { renderAudit, renderSnapshot } from "./render.js";

export { BrowserSession } from "@real-a11y-dev/browser";
export type {
  A11ySession,
  BrowserSessionOptions,
  PageSnapshot,
  SnapshotOptions,
} from "@real-a11y-dev/browser";

// Built from testing's ALL_RULES so the tool schema can never drift from the
// rules the engine actually runs (a hand-maintained copy dropped `image-alt`).
const RULES = ALL_RULES as unknown as [A11yRule, ...A11yRule[]];

/** This package's version, read at runtime — never hand-maintained in code. */
function packageVersion(): string {
  try {
    const p = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "package.json",
    );
    return (JSON.parse(readFileSync(p, "utf8")).version as string) ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export interface BuildServerOptions {
  /**
   * True when the server was started with a saved login session
   * (`REAL_A11Y_MCP_STORAGE_STATE`). Surfaces the fact to the agent — in
   * `open_page`'s description and result — so it doesn't try to "fix" a page
   * that's already authenticated. A boolean only; the path/contents are never
   * exposed through any tool.
   */
  authenticated?: boolean;
  /**
   * True when the browser was launched visibly (`REAL_A11Y_MCP_HEADFUL=1`).
   * The decision is made in the bin, so the server can only report it if it's
   * told — and it must report it, because "headless" is the default and a
   * human watching for a window otherwise concludes the browser never opened.
   *
   * Meaningless when `cdpAttached` is set — see below.
   */
  headful?: boolean;
  /**
   * True when the server attaches to an already-running Chrome
   * (`REAL_A11Y_MCP_CDP`) instead of launching one. Then `headful` describes a
   * launch that never happened: `BrowserSession` ignores `headless` entirely
   * over CDP, so the window state is whatever the user's browser already is.
   * Reporting "headless — set REAL_A11Y_MCP_HEADFUL=1 to see a window" there
   * is doubly wrong: there usually *is* a window, and that variable can't make
   * one. Say so instead of guessing.
   */
  cdpAttached?: boolean;
  /**
   * Strict mode (`REAL_A11Y_REDACT_INPUT=1`, ADR-0001's `redactInput`): no
   * field value and no rich-text editor content in any result. Off by
   * default: the live reads show what each field holds the way a screen
   * reader announces it, with sensitive fields (`type="password"`, a
   * credential or payment `autocomplete`) as `[redacted]`.
   */
  redactInput?: boolean;
}

/**
 * Build the MCP server and register every tool against the given session.
 * The session is injected so the server can be exercised in tests with a fake
 * (no browser); production wires in a real {@link BrowserSession}.
 */
export function buildServer(
  sessionOrManager: A11ySession | SessionManager,
  options: BuildServerOptions = {},
): McpServer {
  if (sessionOrManager === null || typeof sessionOrManager !== "object") {
    // Fail here, by name, instead of letting the first property probe throw
    // "Cannot use 'in' operator" (or worse, a late "manager.run is not a
    // function") with no mention of which argument was wrong.
    throw new TypeError(
      `buildServer requires an A11ySession or a SessionManager, got ${
        sessionOrManager === null ? "null" : typeof sessionOrManager
      }`,
    );
  }
  // Back-compat: embedders that pass one A11ySession get the old single-page
  // behavior under the default session name. Discriminate POSITIVELY on the
  // manager shape — a session-like object must not be misclassified just
  // because a property probe on it behaves unusually (e.g. a Proxy).
  const candidate = sessionOrManager as Partial<SessionManager>;
  const isManager =
    typeof candidate.run === "function" &&
    typeof candidate.stopAll === "function" &&
    typeof candidate.checkpoints === "function";
  const manager: SessionManager = isManager
    ? (sessionOrManager as SessionManager)
    : singleSessionManager(sessionOrManager as A11ySession);
  // The one page-visible difference between the two paths: whether named
  // sessions exist. Descriptions must not promise isolation a
  // `buildServer(session)` embedder can't deliver.
  const multiSession = isManager;
  const authenticated = options.authenticated === true;
  const cdpAttached = options.cdpAttached === true;
  const headful = options.headful === true;
  // What users entered into the page (ADR-0001). Every tree read goes through
  // `readTree`, so strict mode can't be forgotten at one call site; the live
  // views print values unless it is on. Persisted outputs (checkpoints, their
  // export) take their own opt-in `values` parameter.
  const redactInput = options.redactInput === true;
  const liveValues = !redactInput;
  // `rootSelector` and `exclude` are left out of a read that was given
  // neither, so that read's options are what they were before the parameters
  // existed. Every read goes through here, a checkpoint's own root and list
  // included, so the selector grammar can't be skipped at one call site
  // either: a refused selector is refused before the session sees it.
  const readTree: ReadTree = async (rec, { rootSelector, exclude } = {}) => {
    assertGrammar(rootSelector, redactInput);
    assertExcludeGrammar(exclude, redactInput);
    return rec.session.nativeTree({
      redactInput,
      ...(rootSelector === undefined ? {} : { rootSelector }),
      ...excludeOption(exclude),
    });
  };
  const { valuesNote, browserMode, authNote } = serverNotes({
    redactInput,
    cdpAttached,
    headful,
    authenticated,
  });
  const server = new McpServer(
    {
      name: "real-a11y",
      title: "Real A11y — accessibility audits",
      version: packageVersion(),
    },
    {
      instructions: serverInstructions(multiSession),
    },
  );

  // ── Sessions ─────────────────────────────────────────────────────────────
  // Per-session state (the browser session, the last opened URL, the tree
  // checkpoint) lives in a SessionRecord owned by the manager;
  // tools reach it only through `withSession`, which is what makes the
  // per-session single-flight guarantee structural. Findings checkpoints
  // deliberately SURVIVE navigation (cross-deploy diffs) AND the idle
  // timeout closing the browser (the store lives outside the record, see
  // `SessionManager.checkpoints`); the one thing that discards them is
  // close_browser.
  // No zod `.regex()` here on purpose: the SDK enforces the schema BEFORE the
  // handler runs, so a schema-level regex would reject bad names as a
  // protocol-level InvalidParams (a raw zod issue array) — the manager's own
  // check turns the same mistake into a tool error with the remedy attached.
  // The grammar lives in the description and in `SESSION_NAME_RE`.
  const sessionDescription = multiSession
    ? "Named browser session to use (1-32 characters from A-Z, a-z, 0-9, _ and -). Separate names are independent live pages with their own checkpoints; calls within one session run one at a time, different sessions run in parallel. Omit for the default session."
    : 'This server manages a single browser session — omit this parameter (or pass "default").';
  const sessionParam = z
    .string()
    .default(DEFAULT_SESSION)
    .describe(sessionDescription);
  // Session-level refusals (bad name, session cap, shutdown) are expected,
  // user-fixable conditions — surface them as tool errors with the remedy,
  // not as protocol-level exceptions.
  const withSession = async <R>(
    name: string,
    fn: (rec: SessionRecord) => Promise<R>,
  ): Promise<R | ReturnType<typeof errText>> => {
    try {
      return await manager.run(name, fn);
    } catch (err) {
      return sessionErrText(err);
    }
  };
  /**
   * Checkpoint-only tools (list / diff / export / import) never touch the
   * page, so they read the store WITHOUT reserving a session: a typo'd
   * `session` on `list_checkpoints` must not burn a `maxSessions` slot or
   * launch anything.
   */
  const withCheckpoints = async <R>(
    name: string,
    fn: (checkpoints: CheckpointStore) => Promise<R> | R,
  ): Promise<R | ReturnType<typeof errText>> => {
    try {
      return await fn(manager.checkpoints(name));
    } catch (err) {
      return sessionErrText(err);
    }
  };
  /**
   * The address a checkpoint should record — read at extraction time, not at
   * open time.
   *
   * `click_element` can navigate, and after it does, `openedUrl` names the page
   * the session STARTED on. Recording that would put the wrong address on the
   * page, and — since `differentUrl` compares these — would leave a diff across
   * two genuinely different pages looking like one page twice.
   */
  const pageUrl = (rec: SessionRecord) =>
    rec.session.currentUrl() ?? rec.openedUrl;

  // ── Session ────────────────────────────────────────────────────────────
  server.registerTool(
    "open_page",
    {
      title: "Open page",
      description:
        "Navigate the browser to a URL and prepare it for accessibility queries. Call this before any audit/get_* tool. For dynamic sites (SPAs, consent dialogs) set waitUntil='networkidle' and/or settleMs so the page settles first. To audit the MOBILE or TABLET layout — which can differ substantially from desktop (hamburger nav, hidden content, touch-only controls) — pass a `device`." +
        authNote,
      inputSchema: {
        url: z.string().url().describe("Absolute URL to open."),
        waitUntil: z
          .enum(["load", "domcontentloaded", "networkidle", "commit"])
          .default("load")
          .describe(
            "Navigation wait state. 'networkidle' is the most reliable 'SPA finished rendering' signal (slower).",
          ),
        settleMs: z
          .number()
          .int()
          .min(0)
          .max(15000)
          .default(0)
          .describe(
            "Extra wait (ms) after load for late JS / consent dialogs to settle.",
          ),
        timeoutMs: z
          .number()
          .int()
          .min(0)
          .max(120000)
          .optional()
          .describe("Navigation timeout in ms (default 30000)."),
        device: z
          .string()
          .optional()
          .describe(
            "Emulate a device so the tree reflects the mobile/tablet layout. A Playwright device name, e.g. 'iPhone 13', 'Pixel 7', 'iPad Pro 11'. Omit for desktop.",
          ),
        viewport: z
          .object({
            width: z.number().int().positive(),
            height: z.number().int().positive(),
          })
          .optional()
          .describe(
            "Explicit viewport override, e.g. { width: 375, height: 812 }. Layered on top of `device`.",
          ),
        locale: z
          .string()
          .optional()
          .describe(
            "The page's language, as a BCP 47 tag, e.g. 'fr-FR'. Sets navigator.language, Accept-Language and the default of every Intl formatter, so dates, numbers and text the page formats for its reader reach the tree as that reader hears them. Chromium's own control names (a date field's 'Day', 'Month', 'Year') stay in the browser's language. Omit for the browser's default. Changing it rebuilds the session's context, like `device`. Refused when the server is attached over REAL_A11Y_MCP_CDP.",
          ),
        timezoneId: z
          .string()
          .optional()
          .describe(
            "The page's time zone, as an IANA name, e.g. 'Asia/Tokyo'. Omit for the time zone of the machine running the server. Changing it rebuilds the session's context, like `device`. Refused when the server is attached over REAL_A11Y_MCP_CDP.",
          ),
        session: sessionParam,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({
      url,
      waitUntil,
      settleMs,
      timeoutMs,
      device,
      viewport,
      locale,
      timezoneId,
      session,
    }) =>
      withSession(session, async (rec) => {
        // Leaving the page ends a recording, and one that has ended is asked
        // nothing more: ask now, while the element it is bound to is here.
        await markIfWithheld(rec, redactInput);
        const info = await rec.session.open(url, {
          waitUntil,
          settleMs,
          timeoutMs,
          device,
          viewport,
          locale,
          timezoneId,
        });
        rec.openedUrl = info.url;
        // A changed emulation threw the session's context away and started a
        // fresh one. The agent has to hear it: what it did on the earlier
        // page (cookies, storage, a form half filled in) went with it.
        const rebuilt = info.contextRebuilt === true;
        // The tree checkpoint is deliberately NOT dropped here. It is now
        // Node-side data, and `diffNativeCheckpoint` detects a replaced
        // document on its own — from the document identity each native tree
        // carries (`source.document`), not from the URL. Letting it do that keeps one answer for every navigation:
        // an explicit `open_page` and a click that happened to navigate both
        // report where the checkpoint was captured and where the page is now.
        // Clearing it here would make the explicit case the one that says
        // "checkpoint first" instead, which is the shape README, the tools
        // page and R10's step 9 all promise is gone.
        const emu = device
          ? ` [${device}]`
          : viewport
            ? ` [${viewport.width}×${viewport.height}]`
            : "";
        return text(
          // `info.url` is where the page LANDED, not what was asked for — a
          // redirect chain ends here, and an OAuth one ends with the token in
          // the fragment. The failure path leaks the same URL through
          // Playwright's message; `sessionErrText` redacts that one.
          // `info.title` is `document.title` — page-controlled, straight from
          // the page realm. Redacting the URL beside it and leaving this raw
          // let a page inject an OSC-8 terminal hyperlink and forge extra
          // result lines, including a second `Opened <url>`. `singleLine` is
          // what kills the forgery half, so it matters as much as the escape
          // stripping. The question was never which URLs print raw — it is
          // which page-realm strings do.
          `Opened ${redactUrl(info.url)}${emu}\nTitle: ${pageTitle(info.title)}` +
            // Only when asked for: without them the page runs in the
            // server's own language and time zone, as it always has.
            (locale !== undefined ? `\nLocale: ${locale}` : "") +
            (timezoneId !== undefined ? `\nTime zone: ${timezoneId}` : "") +
            (rebuilt
              ? "\nContext: rebuilt for the new emulation — cookies, storage and page state from earlier calls in this session are gone" +
                (authenticated ? " (the storage state is loaded again)" : "")
              : "") +
            `\nBrowser: ${browserMode}` +
            (authenticated
              ? "\n(authenticated session: storage state loaded)"
              : cdpAttached
                ? "\n(session: whatever the attached Chrome holds — verify rather than assume)"
                : ""),
        );
      }),
  );

  server.registerTool(
    "close_browser",
    {
      title: "Close browser session(s)",
      description:
        "Close a named browser session (default: the default session) and free its resources, or pass all=true to close every live session — not both. Closing a session DISCARDS its saved findings checkpoints — export_checkpoint anything you still need first. Only call it when you're done; the other tools reopen nothing on their own.",
      inputSchema: {
        // No `.default()` here, unlike the shared sessionParam: this handler
        // must see whether `session` was actually passed, because passing it
        // TOGETHER with all=true is refused rather than silently widened to
        // "close everything".
        session: z
          .string()
          .optional()
          .describe(
            "Session to close. Omit for the default session. Not combinable with all=true.",
          ),
        all: z
          .boolean()
          .default(false)
          .describe("Close every live session instead of just one."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ session, all }) => {
      try {
        if (all && session !== undefined) {
          // A destructive tool must not do more than what was asked: closing
          // everything when a single session was named is exactly that.
          return errText(
            `Pass either session or all=true, not both. all=true closes EVERY live session; drop it to close just "${session}".`,
          );
        }
        if (all) {
          const count = manager.list().length;
          await manager.stopAll();
          return text(
            count === 0
              ? "No sessions were open."
              : `Closed ${count} session(s).`,
          );
        }
        const name = session ?? DEFAULT_SESSION;
        // Read before stop clears the store: the reply should say when saved
        // checkpoints went away with the session — including checkpoints that
        // outlived an idle-timeout browser close.
        const discarded = manager.checkpoints(name).size;
        const stopped = await manager.stop(name);
        const checkpointNote =
          discarded > 0 ? ` ${discarded} stored checkpoint(s) discarded.` : "";
        return text(
          stopped
            ? `Session "${name}" closed.${checkpointNote}`
            : `Session "${name}" was not open.${checkpointNote}`,
        );
      } catch (err) {
        return sessionErrText(err);
      }
    },
  );

  // ── Audit and inspect (the differentiator and the perception primitives) ─
  registerInspectTools({
    server,
    rules: RULES,
    redactInput,
    liveValues,
    valuesNote,
    sessionParam,
    withSession,
    readTree,
  });

  // ── Checkpoints (findings diff, export / import, interaction diff) ───────
  registerCheckpointTools({
    server,
    rules: RULES,
    version: packageVersion(),
    redactInput,
    liveValues,
    sessionParam,
    withSession,
    withCheckpoints,
    readTree,
    pageUrl,
  });

  // ── Act (the write side of the native producer) ──────────────────────────
  registerActTools({
    server,
    sessionParam,
    withSession,
    readTree,
    redactInput,
  });

  // ── Timeline (focus moves and announcements, in order; ADR-0002) ─────────
  registerTimelineTools({ server, sessionParam, withSession, redactInput });

  // ── Sessions (lifecycle view) ────────────────────────────────────────────
  server.registerTool(
    "list_sessions",
    {
      title: "List browser sessions",
      annotations: READ_ONLY,
      description:
        "List every live named browser session: name, current URL (redacted), created/last-used times, and whether a call is running on it right now. Sessions are created lazily by the first tool call that names them and closed by close_browser or the idle timeout (which keeps their checkpoints).",
      // A strict Zod OBJECT, not the `{}` raw shape: the SDK wraps a raw shape
      // in a non-strict object that drops unknown keys (the other tools rely on
      // that, so a parameter an older client still sends doesn't fail it), and
      // this is exactly the tool an agent will call with `{session: "alpha"}`
      // expecting a filter. A rejected extra property beats one that is
      // silently ignored.
      inputSchema: z.object({}).strict(),
    },
    async () => {
      const sessions = manager.list();
      if (sessions.length === 0) {
        return text(
          "No sessions. The first tool call (e.g. open_page) creates one.",
        );
      }
      const lines = sessions.map(
        (s) =>
          `  ${s.name}: ${s.url ?? "(no page open)"}${s.busy ? " [busy]" : ""} — created ${new Date(s.createdAt).toISOString()}, last used ${new Date(s.lastUsedAt).toISOString()}`,
      );
      return text(`${sessions.length} session(s):\n${lines.join("\n")}`);
    },
  );

  return server;
}
