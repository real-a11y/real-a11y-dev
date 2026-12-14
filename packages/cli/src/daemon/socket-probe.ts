/**
 * Is a daemon actually listening on a socket path? A leaf module (no daemon
 * imports) so both the client and session probes can use it without a cycle.
 */

import { createConnection } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/** One connect attempt on `socketPath`: does something accept it? */
function connects(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection(socketPath);
    socket.on("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

/**
 * Try to connect to `socketPath` every `intervalMs` until an attempt
 * `"accepts"` or `"refuses"`, as `until` asks. `false` when an attempt that
 * finished after `timeoutMs` still had the other answer.
 */
export async function pollSocket(
  socketPath: string,
  until: "accepts" | "refuses",
  timeoutMs: number,
  intervalMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await connects(socketPath)) === (until === "accepts")) return true;
    if (Date.now() > deadline) return false;
    await sleep(intervalMs);
  }
}

export async function isSocketPresent(
  socketPath: string,
  timeoutMs = 500,
): Promise<boolean> {
  // A leftover socket file from a crashed daemon is not "present" in the sense
  // we care about; only report it if a daemon is actually listening.
  return new Promise((resolve) => {
    const socket = createConnection(socketPath);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(false);
    }, timeoutMs);

    socket.on("connect", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });
    socket.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(false);
    });
  });
}
