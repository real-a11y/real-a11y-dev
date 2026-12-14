import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isSocketPresent, pollSocket } from "./socket-probe.js";

describe("isSocketPresent", () => {
  let dir: string | undefined;
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve(),
    );
    server = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("is false when nothing is listening", async () => {
    dir = await mkdtemp(join(tmpdir(), "probe-"));
    expect(await isSocketPresent(join(dir, "none.sock"))).toBe(false);
  });

  it("is true while a server listens, with the default and an explicit timeout", async () => {
    dir = await mkdtemp(join(tmpdir(), "probe-"));
    // Windows has no unix-socket files; a named pipe is its equivalent.
    const socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\real-a11y-probe-${process.pid}-${Date.now()}`
        : join(dir, "live.sock");
    server = createServer((s) => s.end());
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
    expect(await isSocketPresent(socketPath)).toBe(true);
    expect(await isSocketPresent(socketPath, 1_000)).toBe(true);
  });
});

describe("pollSocket", () => {
  let dir: string;
  let socketPath: string;
  let server: Server | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "poll-"));
    // Windows has no unix-socket files; a named pipe is its equivalent.
    socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\real-a11y-poll-${process.pid}-${Date.now()}`
        : join(dir, "daemon.sock");
  });

  afterEach(async () => {
    clearTimeout(timer);
    await new Promise<void>((resolve) =>
      server?.listening ? server.close(() => resolve()) : resolve(),
    );
    server = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("is true once a server starts listening, until accepts", async () => {
    const accepted = pollSocket(socketPath, "accepts", 5_000, 50);
    timer = setTimeout(() => {
      server = createServer((s) => s.end());
      server.on("error", () => {});
      server.listen(socketPath);
    }, 150);
    expect(await accepted).toBe(true);
  });

  it("is false when nothing listens before the timeout, until accepts", async () => {
    expect(await pollSocket(socketPath, "accepts", 150, 50)).toBe(false);
  });

  it("is true at once when nothing listens, until refuses", async () => {
    expect(await pollSocket(socketPath, "refuses", 0, 50)).toBe(true);
  });
});
