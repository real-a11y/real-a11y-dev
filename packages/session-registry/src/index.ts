import { redactUrl } from "@real-a11y-dev/snapshot";

/** Upper bound for idle timeouts (1 hour) to avoid resource-exhaustion warnings. */
const MAX_IDLE_MS = 3_600_000;

/**
 * Holds named browser sessions and schedules work on them.
 *
 * - One command per session at a time, so concurrent invocations against
 *   the same session do not race a mutable page.
 * - Multiple sessions run independently.
 * - An idle timeout stops every session if no command has completed recently,
 *   preventing orphaned Chromium processes on quiet machines.
 *
 * This package is consumer-neutral: errors are the typed classes below, each
 * carrying a `hint`, and the embedding surface (CLI daemon, MCP server) maps
 * them onto its own error contract.
 */

/**
 * Base class for every error this registry throws. The `hint` is a remedy the
 * consumer can surface next to the message.
 */
export class SessionRegistryError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "SessionRegistryError";
  }
}

/**
 * A session was requested with browser-defining flags (or a working directory)
 * different from the ones it was created with.
 */
export class SessionIdentityError extends SessionRegistryError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "SessionIdentityError";
  }
}

/** A session reuse requested origins outside the session's pinned allowlist. */
export class SessionOriginError extends SessionRegistryError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "SessionOriginError";
  }
}

/**
 * A transient failure because the registry has been shut down. Consumers
 * should treat this as retryable against a fresh registry/daemon — the CLI
 * daemon maps it to its retryable `ESHUTDOWN` and respawns; the MCP server
 * surfaces the hint as a tool error. The default text is consumer-neutral
 * (this package doesn't know whether it's inside a daemon); pass a message
 * to override it.
 */
export class RegistryShutdownError extends SessionRegistryError {
  constructor(
    message = "the session registry has shut down and accepts no new work",
    hint = "retry the call — a restarted daemon or server starts sessions fresh",
  ) {
    super(message, hint);
    this.name = "RegistryShutdownError";
  }
}

/**
 * Internal: a session finished creating after `stopAll()` had already swept
 * the registry, so it was closed instead of committed. `run` retries — the
 * caller's request is still valid; only this creation attempt was stale.
 */
class StaleCreationError extends Error {
  constructor() {
    super("session creation raced stopAll; retrying");
    this.name = "StaleCreationError";
  }
}

export interface SessionLike {
  currentUrl(): string | undefined;
  close(): Promise<void>;
}

export interface SessionInfo {
  name: string;
  url?: string;
  createdAt: number;
  lastUsedAt: number;
  busy: boolean;
}

export interface SessionFlagsLike {
  headful?: boolean;
  cdp?: string;
  storageState?: string;
  /** The scripts a session runs before each page's own (`--init-script`). */
  initScripts?: readonly { label: string; source: string }[];
  allowedOrigins?: readonly string[];
  chromePath?: string;
  realA11yChromePath?: string;
  realA11yBrowsersDir?: string;
  proxy?: {
    server: string;
    bypass?: string;
    username?: string;
    password?: string;
  };
  verbose?: boolean;
  /**
   * Working directory pinned to the first run so a session cannot be reused
   * to auto-discover a config from an arbitrary directory.
   */
  cwd?: string;
}

interface SessionHolder<T extends SessionLike> {
  session: T;
  createdAt: number;
  lastUsedAt: number;
  queue: Promise<unknown>;
  busy: boolean;
  identityKey: string;
  allowedOrigins: string[];
  /** Working directory pinned to the first run. */
  cwd?: string;
}

export interface SessionRegistryOptions {
  /**
   * Idle timeout in ms; `0` disables automatic shutdown. Values above 1 hour
   * are capped at 1 hour.
   */
  idleTimeoutMs?: number;
  /** Called when the idle timer fires; the daemon stops itself. */
  onIdleTimeout?: () => void | Promise<void>;
}

interface CreationEntry<T extends SessionLike> {
  promise: Promise<SessionHolder<T>>;
  identityKey: string;
  allowedOrigins: readonly string[];
  /** Working directory pinned to the first run. */
  cwd?: string;
}

export class SessionRegistry<T extends SessionLike> {
  private sessions = new Map<string, SessionHolder<T>>();
  private creating = new Map<string, CreationEntry<T>>();
  /**
   * Bumped by `stopAll()`. A creation that finishes under a different
   * generation than it started in raced a sweep: it closes itself and the
   * caller retries, instead of either committing a session the sweep should
   * have covered or failing a perfectly valid request.
   */
  private generation = 0;
  private stopped = false;
  private idleTimer?: NodeJS.Timeout;
  private busyCount = 0;
  private idleMs: number;
  private readonly startupGraceMs: number;
  private hasRun = false;
  private readonly onIdleTimeout?: () => void | Promise<void>;

  constructor(options: SessionRegistryOptions = {}) {
    this.idleMs = this.clampIdleTimeout(options.idleTimeoutMs ?? 0);
    // Give the daemon enough time to bind its socket and process the first run
    // before an aggressive idle timeout can shut it down. After the first run
    // completes, the user-supplied idle timeout takes over.
    this.startupGraceMs = Math.max(this.idleMs, 30_000);
    this.onIdleTimeout = options.onIdleTimeout;
    if (this.idleMs > 0) this.resetIdleTimer();
  }

  /**
   * Run `task` exclusively for `name`.  Creates the session with `factory` on
   * first use; `factory` is only called once per name even for racing requests.
   *
   * Generic over the task's result: the CLI daemon returns exit codes, the MCP
   * server returns structured tool results — the scheduling is identical.
   */
  async run<R>(
    name: string,
    sessionFlags: SessionFlagsLike,
    idleTimeoutMs: number,
    factory: () => Promise<T>,
    task: (session: T) => Promise<R>,
  ): Promise<R> {
    if (this.stopped) {
      throw new RegistryShutdownError();
    }
    // A non-negative idle timeout overrides the registry default. `0` disables
    // automatic shutdown for the current run (and any concurrent sessions).
    if (idleTimeoutMs >= 0) {
      this.setIdleTimeout(idleTimeoutMs);
    }
    this.busyCount++;
    let holder: SessionHolder<T>;
    // A creation can race a concurrent `stopAll()` sweep; the closed-and-retry
    // path is bounded so back-to-back sweeps can't spin this forever.
    for (let attempt = 0; ; attempt++) {
      try {
        holder = await this.getOrCreate(name, sessionFlags, factory);
        break;
      } catch (err) {
        if (err instanceof StaleCreationError && attempt < 3) continue;
        this.busyCount--;
        this.resetIdleTimer();
        throw err instanceof StaleCreationError
          ? new RegistryShutdownError()
          : err;
      }
    }
    const next = (async () => {
      await holder.queue;
      holder.busy = true;
      this.clearIdleTimer();
      try {
        const result = await task(holder.session);
        holder.lastUsedAt = Date.now();
        return result;
      } finally {
        holder.busy = false;
      }
    })();
    holder.queue = next.catch(() => 0);
    try {
      return await next;
    } finally {
      this.busyCount--;
      this.hasRun = true;
      this.resetIdleTimer();
    }
  }

  list(): SessionInfo[] {
    return [...this.sessions.entries()].map(([name, holder]) => {
      const rawUrl = holder.session.currentUrl();
      return {
        name,
        url: rawUrl ? redactUrl(rawUrl) : undefined,
        createdAt: holder.createdAt,
        lastUsedAt: holder.lastUsedAt,
        busy: holder.busy,
      };
    });
  }

  async stop(name: string): Promise<boolean> {
    // A session still being created is a session all the same: wait for the
    // creation to commit (or fail), then stop it like any other. Otherwise a
    // stop racing the first run reports "not open" while the creation finishes
    // anyway and the session lives on.
    const inFlight = this.creating.get(name);
    if (inFlight) await inFlight.promise.catch(() => 0);
    const holder = this.sessions.get(name);
    if (!holder) return false;
    this.sessions.delete(name);
    // Let any in-flight work finish before tearing down the session.
    await holder.queue.catch(() => 0);
    await holder.session.close();
    this.resetIdleTimer();
    return true;
  }

  /**
   * Drop all current sessions but keep the registry available for new runs —
   * including runs that arrive DURING the teardown, which simply create fresh
   * sessions. (An earlier version rejected the whole teardown window with
   * `RegistryShutdownError`; for a browser close that window is seconds long,
   * and it reopened on every idle timeout.) In-flight creations are swept by
   * the generation bump: they close themselves instead of committing.
   */
  async stopAll(): Promise<void> {
    this.generation++;
    this.clearIdleTimer();
    const holders = [...this.sessions.values()];
    const inFlight = [...this.creating.values()];
    this.sessions.clear();
    this.creating.clear();
    try {
      await Promise.allSettled([
        ...inFlight.map((entry) => entry.promise.catch(() => 0)),
        ...holders.map(async (h) => {
          await h.queue.catch(() => 0);
          await h.session.close();
        }),
      ]);
    } finally {
      this.resetIdleTimer();
    }
  }

  /** Shut the registry down permanently; no new runs will be accepted. */
  shutdown(): void {
    this.stopped = true;
    this.clearIdleTimer();
  }

  /** Whether the registry has been permanently shut down. */
  isShutdown(): boolean {
    return this.stopped;
  }

  /**
   * Whether `name` is live or currently being created. Capacity checks must
   * count both: a holder isn't committed to the live map until its factory
   * resolves, and `list()` deliberately shows only committed sessions.
   */
  has(name: string): boolean {
    return this.sessions.has(name) || this.creating.has(name);
  }

  /** Live plus in-creation session count — the number capacity checks want. */
  size(): number {
    return this.sessions.size + this.creating.size;
  }

  setIdleTimeout(ms: number): void {
    this.idleMs = this.clampIdleTimeout(ms);
    this.clearIdleTimer();
    this.resetIdleTimer();
  }

  private clampIdleTimeout(ms: number): number {
    if (!Number.isFinite(ms)) return 0;
    if (ms <= 0) return 0;
    return Math.min(ms, MAX_IDLE_MS);
  }

  private async getOrCreate(
    name: string,
    sessionFlags: SessionFlagsLike,
    factory: () => Promise<T>,
  ): Promise<SessionHolder<T>> {
    const requestedOrigins = sessionFlags.allowedOrigins ?? [];
    const requestedCwd = sessionFlags.cwd;
    const identity = identityKey(sessionFlags);

    const requested: SessionIdentity = {
      cwd: requestedCwd,
      identityKey: identity,
      allowedOrigins: requestedOrigins,
    };

    const existing = this.sessions.get(name);
    if (existing) {
      assertSameIdentity(name, existing, requested, MISMATCH.live);
      return existing;
    }

    const inFlight = this.creating.get(name);
    if (inFlight) {
      assertSameIdentity(name, inFlight, requested, MISMATCH.creating);
      return inFlight.promise;
    }

    const generationAtStart = this.generation;
    const create = (async () => {
      try {
        const session = await factory();
        if (this.stopped) {
          await session.close();
          throw new RegistryShutdownError();
        }
        if (this.generation !== generationAtStart) {
          // `stopAll()` swept the registry while the factory ran. Committing
          // now would resurrect a session the sweep promised to remove — close
          // it and let `run` retry against the new generation.
          await session.close();
          throw new StaleCreationError();
        }
        const holder: SessionHolder<T> = {
          session,
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
          queue: Promise.resolve(),
          busy: false,
          identityKey: identity,
          allowedOrigins: requestedOrigins.slice().sort(),
          cwd: requestedCwd,
        };
        this.sessions.set(name, holder);
        this.resetIdleTimer();
        return holder;
      } finally {
        this.creating.delete(name);
      }
    })();

    this.creating.set(name, {
      promise: create,
      identityKey: identity,
      allowedOrigins: requestedOrigins,
      cwd: requestedCwd,
    });
    return create;
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (this.idleMs <= 0 || this.busyCount > 0 || this.stopped) return;
    // Use a longer grace period until the first run completes so a short
    // idle timeout does not race the socket/pidfile handshake.
    const requestedDelay = this.hasRun ? this.idleMs : this.startupGraceMs;
    if (!Number.isFinite(requestedDelay) || requestedDelay < 0) return;
    // Two literal-bounded `setTimeout` call sites, not one `Math.min`: the
    // delay traces back to operator input (a CLI flag / env var), and this
    // shape is what proves to static analysis that neither call can arm an
    // unbounded timer. `Math.min` reads the same to a human and is opaque to
    // the checker — so does routing both through a shared helper.
    //
    // `unref` on both: the idle timer is cleanup, not work, and must never be
    // the only thing keeping a process alive. The daemon's socket server / the
    // MCP stdio transport hold the loop open while there is anyone to serve.
    if (requestedDelay > MAX_IDLE_MS) {
      this.idleTimer = setTimeout(() => this.fireIdleTimeout(), MAX_IDLE_MS);
      this.idleTimer.unref?.();
      return;
    }
    this.idleTimer = setTimeout(() => this.fireIdleTimeout(), requestedDelay);
    this.idleTimer.unref?.();
  }

  private fireIdleTimeout(): void {
    // A run may have started between arming and firing; don't shut down
    // while a command is still in progress.
    if (this.busyCount > 0 || this.stopped) return;
    void (this.onIdleTimeout ? this.onIdleTimeout() : this.stopAll());
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }
}

function identityKey(flags: SessionFlagsLike): string {
  const base: Record<string, unknown> = {
    headful: flags.headful,
    cdp: flags.cdp,
    chromePath: flags.chromePath,
    realA11yChromePath: flags.realA11yChromePath,
    realA11yBrowsersDir: flags.realA11yBrowsersDir,
    storageState: flags.storageState,
    // The text, in order, and not the label: a session started with one
    // version of a script must not quietly run the next caller's run with
    // it, and one file named two ways (a typed relative path, a config's
    // absolute one) is the same script.
    initScripts: flags.initScripts?.map(({ source }) => source),
    proxy: flags.proxy,
    cwd: flags.cwd,
  };
  return JSON.stringify(base);
}

/**
 * The identity a run asks for, or the one a session was pinned with, whether
 * live or still being created.
 */
interface SessionIdentity {
  cwd?: string;
  identityKey: string;
  allowedOrigins: readonly string[];
}

/**
 * How each mismatch reads, after `session "<name>"`: against a live session,
 * and against one still being created.
 */
const MISMATCH = {
  live: {
    cwd: "was created in a different working directory",
    flags: "was created with different browser flags",
    origins: "does not include all requested origins",
  },
  creating: {
    cwd: "is already being created in a different working directory",
    flags: "is already being created with different browser flags",
    origins: "is already being created without all requested origins",
  },
} as const;

/**
 * Throw when a run asks for a different working directory, different browser
 * flags, or origins beyond those `name` was pinned with — checked in that
 * order, so the first mismatch is the one reported.
 */
function assertSameIdentity(
  name: string,
  pinned: SessionIdentity,
  requested: SessionIdentity,
  says: (typeof MISMATCH)[keyof typeof MISMATCH],
): void {
  // `identityKey` covers `cwd` too, so this check is never the only one that
  // would fail: it runs first so a directory change gets the directory message.
  if (pinned.cwd !== requested.cwd) {
    throw new SessionIdentityError(
      `session "${name}" ${says.cwd}`,
      "stop the session first, then retry with the new directory",
    );
  }
  if (pinned.identityKey !== requested.identityKey) {
    throw new SessionIdentityError(
      `session "${name}" ${says.flags}`,
      "stop the session first, then retry with the new flags",
    );
  }
  if (!isOriginSubset(requested.allowedOrigins, pinned.allowedOrigins)) {
    throw new SessionOriginError(
      `session "${name}" ${says.origins}`,
      "stop the session first, then retry with the new targets or --audit-origin",
    );
  }
}

function isOriginSubset(
  requested: readonly string[],
  pinned: readonly string[],
): boolean {
  if (requested.length === 0) return true;
  const pinnedSet = new Set(pinned);
  return requested.every((origin) => pinnedSet.has(origin));
}
