import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CliError } from "../exit.js";

import { DaemonTimeoutError, DaemonTransportError } from "./client.js";

const mocks = vi.hoisted(() => ({
  version: vi.fn(),
  readPidfile: vi.fn(),
  isProcessAlive: vi.fn(),
  stopDaemonProcess: vi.fn(),
  quit: vi.fn(),
  waitForSocketRelease: vi.fn(),
}));

vi.mock("./client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./client.js")>();
  class FakeDaemonClient {
    version = mocks.version;
    quit = mocks.quit;
  }
  return { ...actual, DaemonClient: FakeDaemonClient };
});
vi.mock("./pidfile.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pidfile.js")>();
  return {
    ...actual,
    readPidfile: mocks.readPidfile,
    isProcessAlive: mocks.isProcessAlive,
  };
});
vi.mock("./stop-process.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./stop-process.js")>();
  return {
    ...actual,
    stopDaemonProcess: mocks.stopDaemonProcess,
    waitForSocketRelease: mocks.waitForSocketRelease,
  };
});

import { sessionPaths } from "./session-paths.js";
import { ensureDaemonClient, stopSession } from "./spawn.js";

// Characterizes how ensureDaemonClient treats a live daemon it cannot reuse:
// every route that finds a live pidfile process must stop it, and refuse to go
// on when it will not exit.
describe("ensureDaemonClient replacing an existing daemon", () => {
  let home: string;
  let prevHome: string | undefined;
  let prevProfile: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "real-a11y-spawn-"));
    prevHome = process.env["HOME"];
    prevProfile = process.env["USERPROFILE"];
    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home; // os.homedir() on Windows
    vi.clearAllMocks();
    mocks.readPidfile.mockResolvedValue({ pid: 4242, startedAt: "t0" });
    mocks.isProcessAlive.mockReturnValue(true);
    mocks.stopDaemonProcess.mockResolvedValue(false);
  });

  afterEach(async () => {
    if (prevHome === undefined) delete process.env["HOME"];
    else process.env["HOME"] = prevHome;
    if (prevProfile === undefined) delete process.env["USERPROFILE"];
    else process.env["USERPROFILE"] = prevProfile;
    await rm(home, { recursive: true, force: true });
  });

  const unstoppable = {
    name: "CliError",
    message: 'existing daemon process for session "scout" could not be stopped',
  };

  it("refuses when a failed handshake's live daemon will not exit", async () => {
    mocks.version.mockRejectedValue(new Error("bad auth"));
    const err = await ensureDaemonClient("scout", "/nope").catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err).toMatchObject(unstoppable);
    expect(mocks.stopDaemonProcess).toHaveBeenCalledTimes(1);
  });

  it("rethrows the handshake error when there is no live pidfile process", async () => {
    const boom = new Error("bad auth");
    mocks.version.mockRejectedValue(boom);
    mocks.readPidfile.mockResolvedValue(undefined);
    await expect(ensureDaemonClient("scout", "/nope")).rejects.toBe(boom);
    expect(mocks.stopDaemonProcess).not.toHaveBeenCalled();
  });

  it("refuses when a version-mismatched daemon will not exit", async () => {
    mocks.version.mockResolvedValue({ version: "0.0.0-ancient" });
    const err = await ensureDaemonClient("scout", "/nope").catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err).toMatchObject(unstoppable);
    expect(mocks.stopDaemonProcess).toHaveBeenCalledTimes(1);
  });

  it("refuses when a stale-socket pidfile process will not exit", async () => {
    const stale = Object.assign(new Error("connect ENOENT"), {
      code: "ENOENT",
    });
    mocks.version.mockRejectedValue(stale);
    const err = await ensureDaemonClient("scout", "/nope").catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err).toMatchObject(unstoppable);
    expect(mocks.stopDaemonProcess).toHaveBeenCalledTimes(1);
  });
});

// Characterizes the session lock ensureDaemonClient holds: a lock its holder
// left behind is cleared rather than waited out, and releasing removes only a
// lock this process still owns.
describe("ensureDaemonClient's session lock", () => {
  let home: string;
  let prevHome: string | undefined;
  let prevProfile: string | undefined;
  const boom = new Error("bad auth");

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "real-a11y-spawn-lock-"));
    prevHome = process.env["HOME"];
    prevProfile = process.env["USERPROFILE"];
    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home; // os.homedir() on Windows
    vi.clearAllMocks();
    // No live daemon to stop, so a failed handshake rethrows straight away.
    mocks.version.mockRejectedValue(boom);
    mocks.readPidfile.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    if (prevHome === undefined) delete process.env["HOME"];
    else process.env["HOME"] = prevHome;
    if (prevProfile === undefined) delete process.env["USERPROFILE"];
    else process.env["USERPROFILE"] = prevProfile;
    await rm(home, { recursive: true, force: true });
  });

  const lockPath = (): string =>
    join(sessionPaths("scout").sessionDir, ".lock");
  const readLockPid = async (): Promise<number | undefined> =>
    (JSON.parse(await readFile(lockPath(), "utf8")) as { pid?: number }).pid;

  it("clears a lock a dead holder left, takes it, and releases it", async () => {
    await mkdir(sessionPaths("scout").sessionDir, { recursive: true });
    await writeFile(lockPath(), JSON.stringify({ pid: 4242, startedAt: 0 }));
    mocks.isProcessAlive.mockReturnValue(false);
    let heldBy: number | undefined;
    mocks.version.mockImplementation(async () => {
      heldBy = await readLockPid();
      throw boom;
    });
    await expect(ensureDaemonClient("scout", "/nope")).rejects.toBe(boom);
    expect(heldBy).toBe(process.pid);
    await expect(readFile(lockPath(), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("leaves a lock another process has taken since in place", async () => {
    mocks.isProcessAlive.mockReturnValue(true);
    mocks.version.mockImplementation(async () => {
      await writeFile(lockPath(), JSON.stringify({ pid: 4242, startedAt: 0 }));
      throw boom;
    });
    await expect(ensureDaemonClient("scout", "/nope")).rejects.toBe(boom);
    expect(await readLockPid()).toBe(4242);
  });
});

// Characterizes what stopSession reports for each way it can find (or not
// find) a daemon, and that it removes the session directory only when no
// daemon is left running.
describe("stopSession", () => {
  let home: string;
  let prevHome: string | undefined;
  let prevProfile: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "real-a11y-spawn-stop-"));
    prevHome = process.env["HOME"];
    prevProfile = process.env["USERPROFILE"];
    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home; // os.homedir() on Windows
    vi.clearAllMocks();
    await mkdir(sessionPaths("scout").sessionDir, { recursive: true });
    mocks.readPidfile.mockResolvedValue(undefined);
    mocks.isProcessAlive.mockReturnValue(true);
    mocks.quit.mockResolvedValue(undefined);
    mocks.waitForSocketRelease.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    // Both stubs are file-wide; don't leave this block's answers to the
    // ensureDaemonClient tests.
    mocks.quit.mockReset();
    mocks.waitForSocketRelease.mockReset();
    if (prevHome === undefined) delete process.env["HOME"];
    else process.env["HOME"] = prevHome;
    if (prevProfile === undefined) delete process.env["USERPROFILE"];
    else process.env["USERPROFILE"] = prevProfile;
    await rm(home, { recursive: true, force: true });
  });

  const sessionDirGone = (): Promise<boolean> =>
    stat(sessionPaths("scout").sessionDir).then(
      () => false,
      () => true,
    );

  it("stops a live pidfile daemon and removes the session", async () => {
    mocks.readPidfile.mockResolvedValue({ pid: 4242, startedAt: "t0" });
    mocks.stopDaemonProcess.mockResolvedValue(true);
    await expect(stopSession("scout")).resolves.toBe("stopped");
    expect(mocks.stopDaemonProcess).toHaveBeenCalledWith(
      expect.anything(),
      4242,
      "t0",
      undefined,
    );
    expect(mocks.quit).not.toHaveBeenCalled();
    expect(await sessionDirGone()).toBe(true);
  });

  it("fails, keeping the session, when a live pidfile daemon will not exit", async () => {
    mocks.readPidfile.mockResolvedValue({ pid: 4242, startedAt: "t0" });
    mocks.stopDaemonProcess.mockResolvedValue(false);
    await expect(stopSession("scout")).resolves.toBe("failed");
    expect(await sessionDirGone()).toBe(false);
  });

  it("reports a dead pidfile process as stopped without probing", async () => {
    mocks.readPidfile.mockResolvedValue({ pid: 4242, startedAt: "t0" });
    mocks.isProcessAlive.mockReturnValue(false);
    await expect(stopSession("scout")).resolves.toBe("stopped");
    expect(mocks.stopDaemonProcess).not.toHaveBeenCalled();
    expect(mocks.quit).not.toHaveBeenCalled();
    expect(await sessionDirGone()).toBe(true);
  });

  it("with no pidfile, stops a daemon that answers quit", async () => {
    await expect(stopSession("scout")).resolves.toBe("stopped");
    expect(mocks.quit).toHaveBeenCalledTimes(1);
    expect(mocks.waitForSocketRelease).toHaveBeenCalledTimes(1);
    // It waits the stop's full 15 seconds for the socket to let go.
    expect(mocks.waitForSocketRelease).toHaveBeenCalledWith(
      sessionPaths("scout").socketPath,
      15_000,
    );
    expect(await sessionDirGone()).toBe(true);
  });

  it("with no pidfile, fails when the answering daemon keeps its socket", async () => {
    mocks.waitForSocketRelease.mockRejectedValue(new Error("still bound"));
    await expect(stopSession("scout")).resolves.toBe("failed");
    expect(await sessionDirGone()).toBe(false);
  });

  it("with no pidfile and nothing listening, reports not-running", async () => {
    mocks.quit.mockRejectedValue(new DaemonTransportError("ENOENT"));
    await expect(stopSession("scout")).resolves.toBe("not-running");
    expect(mocks.waitForSocketRelease).not.toHaveBeenCalled();
    expect(await sessionDirGone()).toBe(true);
  });

  it("with no pidfile, fails on a quit that times out", async () => {
    mocks.quit.mockRejectedValue(new DaemonTimeoutError("timed out"));
    await expect(stopSession("scout")).resolves.toBe("failed");
    expect(mocks.waitForSocketRelease).not.toHaveBeenCalled();
    expect(await sessionDirGone()).toBe(false);
  });

  it("with no pidfile, fails when something answers quit with an error", async () => {
    mocks.quit.mockRejectedValue(new CliError("bad token"));
    await expect(stopSession("scout")).resolves.toBe("failed");
    expect(mocks.waitForSocketRelease).not.toHaveBeenCalled();
    expect(await sessionDirGone()).toBe(false);
  });
});
