import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { CliError, EXIT } from "../exit.js";

import { DaemonClient, DaemonTransportError } from "./client.js";

/**
 * A stand-in for the client's socket. A real one can't be made to fail after
 * it connects, or to close unconnected without an error first, on demand.
 */
class FakeSocket extends EventEmitter {
  write = vi.fn();
  destroy = vi.fn();
}

let socket: FakeSocket;

vi.mock("node:net", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:net")>()),
  createConnection: () => socket,
}));

beforeEach(() => {
  socket = new FakeSocket();
});

const client = new DaemonClient({ socketPath: "/unused", authToken: "t" });

/** `run` may change the page, so it must not be retried once it was sent. */
const run = () =>
  client.run({ session: "s", command: "tree", positionals: [], flags: {} });
/** `version` only reads, so it may be. */
const version = () => client.version();

const failure = (request: Promise<unknown>): Promise<unknown> =>
  request.then(
    () => expect.unreachable("the request should have been rejected"),
    (err: unknown) => err,
  );

describe("DaemonClient, when its connection ends before the answer", () => {
  it.each([
    {
      name: "fails before connecting",
      end: () => socket.emit("error", new Error("ENOENT")),
      message: "daemon connection failed: ENOENT",
    },
    {
      name: "closes before connecting",
      end: () => socket.emit("close"),
      message: "daemon connection closed before response",
    },
  ])("lets any request be retried if it $name", async ({ end, message }) => {
    for (const send of [run, version]) {
      const failed = failure(send());
      end();
      const err = await failed;
      expect(err).toBeInstanceOf(DaemonTransportError);
      expect(err).toMatchObject({
        message,
        hint: undefined,
        exitCode: EXIT.ERROR,
      });
    }
  });

  it.each([
    {
      name: "fails",
      end: () => socket.emit("error", new Error("ECONNRESET")),
      retryable: "daemon connection lost: ECONNRESET",
      final:
        "daemon connection lost during request; the command may already have run",
    },
    {
      name: "closes",
      end: () => socket.emit("close"),
      retryable: "daemon connection closed before response completed",
      final:
        "daemon connection closed during request; the command may already have run",
    },
  ])(
    "lets a read be retried, but not a run, if it $name once connected",
    async ({ end, retryable, final }) => {
      const read = failure(version());
      socket.emit("connect");
      end();
      const readErr = await read;
      expect(readErr).toBeInstanceOf(DaemonTransportError);
      expect(readErr).toMatchObject({
        message: retryable,
        hint: undefined,
        exitCode: EXIT.ERROR,
      });

      socket = new FakeSocket();
      const ran = failure(run());
      socket.emit("connect");
      end();
      const runErr = await ran;
      expect(runErr).toBeInstanceOf(CliError);
      expect(runErr).not.toBeInstanceOf(DaemonTransportError);
      expect(runErr).toMatchObject({
        message: final,
        hint: "run 'real-a11y session list' to check",
        exitCode: EXIT.ERROR,
      });
    },
  );

  it("reports the error, not the close that follows it", async () => {
    const failed = failure(run());
    socket.emit("connect");
    socket.emit("error", new Error("ECONNRESET"));
    socket.emit("close");
    expect(await failed).toMatchObject({
      message:
        "daemon connection lost during request; the command may already have run",
    });
  });
});

describe("DaemonClient, when the daemon answers with an error", () => {
  /** The daemon's answer to the request just sent, as one NDJSON line. */
  const answer = (error: Record<string, unknown>) =>
    socket.emit("data", `${JSON.stringify({ id: 1, type: "error", error })}\n`);

  it("lets the request be retried when the daemon is shutting down", async () => {
    const failed = failure(run());
    socket.emit("connect");
    answer({ code: "ESHUTDOWN", message: "daemon is shutting down" });
    const err = await failed;
    expect(err).toBeInstanceOf(DaemonTransportError);
    expect(err).toMatchObject({
      message: "daemon is shutting down",
      hint: undefined,
      exitCode: EXIT.ERROR,
    });
    expect(socket.destroy).toHaveBeenCalledTimes(1);
  });

  it("reports any other error as the command's own, with its hint and exit code", async () => {
    const failed = failure(version());
    socket.emit("connect");
    answer({
      code: "ECOMMAND",
      message: "no such node",
      hint: "run tree to list the ids",
      exitCode: EXIT.FINDINGS,
    });
    const err = await failed;
    expect(err).toBeInstanceOf(CliError);
    expect(err).not.toBeInstanceOf(DaemonTransportError);
    expect(err).toMatchObject({
      message: "no such node",
      hint: "run tree to list the ids",
      exitCode: EXIT.FINDINGS,
    });
    expect(socket.destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps that error when the connection closes after it", async () => {
    const failed = failure(run());
    socket.emit("connect");
    answer({ code: "ECOMMAND", message: "no such node" });
    socket.emit("close");
    const err = await failed;
    expect(err).not.toBeInstanceOf(DaemonTransportError);
    expect(err).toMatchObject({ message: "no such node", hint: undefined });
  });
});

describe("DaemonClient.run's request", () => {
  /** The one line the client wrote to its socket, parsed. */
  const sent = (): Record<string, unknown> => {
    expect(socket.write).toHaveBeenCalledTimes(1);
    const line = socket.write.mock.calls[0]![0] as string;
    expect(line.endsWith("\n")).toBe(true);
    return JSON.parse(line) as Record<string, unknown>;
  };

  it("carries every field it was given, under its own name", async () => {
    const failed = failure(
      client.run({
        session: "demo",
        command: "click",
        positionals: ["https://example.com"],
        flags: { role: "button", quiet: true },
        cwd: "/work",
        idleTimeoutMs: 5_000,
        env: { REAL_A11Y_CONFIG: "a.json", NO_COLOR: null },
      }),
    );
    socket.emit("connect");
    const request = sent();
    expect(request).toEqual({
      id: expect.any(String),
      method: "run",
      params: {
        session: "demo",
        command: "click",
        positionals: ["https://example.com"],
        flags: { role: "button", quiet: true },
        cwd: "/work",
        idleTimeoutMs: 5_000,
        env: { REAL_A11Y_CONFIG: "a.json", NO_COLOR: null },
      },
      authToken: "t",
    });
    expect(Object.keys(request.params as object)).toEqual([
      "session",
      "command",
      "positionals",
      "flags",
      "cwd",
      "idleTimeoutMs",
      "env",
    ]);
    socket.emit("close");
    await failed;
  });

  it("leaves out the fields it was not given", async () => {
    const failed = failure(run());
    socket.emit("connect");
    expect(sent().params).toEqual({
      session: "s",
      command: "tree",
      positionals: [],
      flags: {},
    });
    socket.emit("close");
    await failed;
  });
});
