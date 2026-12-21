/**
 * The browser session each page of a page-set run (`audit`, `snapshot`) is
 * read in.
 *
 * Init scripts are the same: a session adds its scripts to the one tab it
 * opens, before the first page loads, so pages that run different scripts
 * (`initScript` per page) are read in different sessions too, grouped on the
 * storage state and the scripts together.
 *
 * A storage state is loaded when a browser context is created, so pages that
 * need different ones need different contexts: a signed-out page read in the
 * member's context is the dashboard it redirects to, and a cookie one page set
 * would reach the next. A one-shot run therefore opens one session per
 * distinct storage state (`byPageSession`), the first time a page needs it,
 * and reads every page in config order. A `--session` daemon holds one
 * session, so every page shares it (`shared`); a page list that would need
 * another is refused before the run starts (`assertPageSessionsHonoured`).
 */

import type { BrowserSession } from "@real-a11y-dev/browser";

import type { FlagValues } from "../args.js";
import type { ConfigPage } from "../config.js";
import { createSession } from "../session.js";
import { validateStorageStatePath } from "../storage-state.js";

import {
  isAuthenticated,
  pageInitScriptsOf,
  pageStorageStateOf,
  sessionFlags,
  type Target,
} from "./common.js";

export type PageTarget = Target & { page: ConfigPage };

/** Where one page is read, and what pins it. */
export interface PageSession {
  session: BrowserSession;
  /**
   * Origin pinning for this page's session: the origins of every page read in
   * it, plus `--audit-origin`. Set only when the session loads a storage
   * state, as for a single `--storage-state` run.
   */
  allowedOrigins: string[] | undefined;
  /** True when the session loads a saved session (see `openPage`). */
  authenticated: boolean;
}

export interface PageSessions {
  sessionFor(target: PageTarget): Promise<PageSession>;
  close(): Promise<void>;
}

/** Every page in one session that already exists — a `--session` daemon's. */
export function shared(
  session: BrowserSession,
  flags: FlagValues,
  targets: readonly Target[],
): PageSessions {
  const one: PageSession = {
    session,
    allowedOrigins: sessionFlags(flags, targets).allowedOrigins,
    authenticated: isAuthenticated(flags),
  };
  return {
    sessionFor: async () => one,
    // Not ours to close: the daemon owns it.
    close: async () => {},
  };
}

/**
 * The storage state each target is read with (see {@link pageStorageStateOf}),
 * each file validated now, so a missing or malformed one fails before any
 * browser launches.
 */
export function storageStatesOf(
  targets: readonly PageTarget[],
  flags: FlagValues,
  seeded: ReadonlySet<string>,
): (string | undefined)[] {
  const checked = new Set<string>();
  return targets.map((target) => {
    const state = pageStorageStateOf(target.page, flags, seeded);
    if (state !== undefined && !checked.has(state)) {
      validateStorageStatePath(state);
      checked.add(state);
    }
    return state;
  });
}

/**
 * One session per distinct storage state and list of init scripts among
 * `targets`, each opened the first time a page needs it, and pinned to the
 * origins of its own pages. With one of each for every page — every run
 * before pages could carry their own — that is exactly the one session the
 * run always opened.
 */
export function byPageSession(
  targets: readonly PageTarget[],
  flags: FlagValues,
  seeded: ReadonlySet<string>,
): PageSessions {
  const states = storageStatesOf(targets, flags, seeded);
  const scripts = targets.map((target) =>
    pageInitScriptsOf(target.page, flags, seeded),
  );
  // `null` keys the signed-out session.
  const keys = targets.map((_, i) =>
    JSON.stringify([states[i] ?? null, scripts[i]]),
  );
  const groups = new Map<string, Target[]>();
  targets.forEach((target, i) => {
    const key = keys[i]!;
    groups.set(key, [...(groups.get(key) ?? []), target]);
  });
  const keyOf = new Map<PageTarget, string>(
    targets.map((target, i) => [target, keys[i]!]),
  );
  // Each group's session config, built now rather than at launch, so a flag
  // `sessionFlags` refuses fails the run before any browser starts. The run's
  // flags with this group's state and scripts in place of the flags' own, so
  // everything else (headful, the Chrome binary, the proxy) is shared.
  const configs = new Map<string, ReturnType<typeof sessionFlags>>();
  targets.forEach((_, i) => {
    const key = keys[i]!;
    if (configs.has(key)) return;
    const groupFlags: FlagValues = { ...flags };
    delete groupFlags["storage-state"];
    if (states[i] !== undefined) groupFlags["storage-state"] = states[i];
    configs.set(
      key,
      sessionFlags(groupFlags, groups.get(key) ?? [], scripts[i]),
    );
  });
  const open = new Map<string, Promise<PageSession>>();

  const start = async (key: string): Promise<PageSession> => {
    const config = configs.get(key)!;
    const session = await createSession(config);
    return {
      session,
      allowedOrigins: config.allowedOrigins,
      authenticated: config.storageState !== undefined,
    };
  };

  return {
    sessionFor(target) {
      const key = keyOf.get(target)!;
      let started = open.get(key);
      if (started === undefined) {
        started = start(key);
        open.set(key, started);
      }
      return started;
    },
    async close() {
      const sessions = await Promise.allSettled(open.values());
      await Promise.all(
        sessions.flatMap((s) =>
          s.status === "fulfilled" ? [s.value.session.close()] : [],
        ),
      );
    },
  };
}
