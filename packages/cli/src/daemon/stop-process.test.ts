import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CliError } from "../exit.js";

import { waitForSocketRelease } from "./stop-process.js";

describe("waitForSocketRelease", () => {
  let dir: string;
  let socketPath: string;
  let server: Server | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "release-"));
    // Windows has no unix-socket files; a named pipe is its equivalent.
    socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\real-a11y-release-${process.pid}-${Date.now()}`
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

  const listen = async (): Promise<Server> => {
    const s = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => s.listen(socketPath, resolve));
    return s;
  };

  it("resolves when nothing is listening", async () => {
    await expect(waitForSocketRelease(socketPath, 1_000)).resolves.toBe(
      undefined,
    );
  });

  it("resolves once a listening server closes", async () => {
    server = await listen();
    const released = waitForSocketRelease(socketPath, 5_000);
    const closing = server;
    timer = setTimeout(() => closing.close(), 150);
    await expect(released).resolves.toBe(undefined);
  });

  it("rejects with the release error while a server keeps listening", async () => {
    server = await listen();
    const err = await waitForSocketRelease(socketPath, 150).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(CliError);
    expect(err).toMatchObject({
      message: "daemon socket did not release within 150ms",
      hint: "run 'real-a11y session stop <name>' and retry",
    });
  });
});
