import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CliError } from "../exit.js";

const mocks = vi.hoisted(() => ({
  version: vi.fn(),
  readPidfile: vi.fn(),
  isProcessAlive: vi.fn(),
  stopDaemonProcess: vi.fn(),
}));

vi.mock("./client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./client.js")>();
  class FakeDaemonClient {
    version = mocks.version;
    quit = vi.fn();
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
  return { ...actual, stopDaemonProcess: mocks.stopDaemonProcess };
});

import { sessionPaths } from "./session-paths.js";
import { ensureDaemonClient } from "./spawn.js";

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
