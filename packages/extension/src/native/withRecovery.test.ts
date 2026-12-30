import { beforeEach, describe, expect, it } from "vitest";

import type { DogfoodEvent } from "./dogfood.js";

import { withRecovery } from "./index.js";

/**
 * `withRecovery` now runs the capability pre-flight itself, so these tests need
 * a tab to classify. Default to an ordinary page; the pre-flight has its own
 * tests in capability.test.ts.
 */
function stubTab(url: string | undefined = "https://example.test/") {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: { get: async () => ({ url }) },
    extension: { isAllowedFileSchemeAccess: async () => false },
  };
}

beforeEach(() => stubTab());

// A minimal stand-in for NativeDebuggerSession: each withDebugger() call
// consumes the next scripted behavior. `withDebugger` classifies mid-operation
// failures itself, so a drop arrives as `connection-lost` rather than a throw;
// `throw` here models something escaping that classification entirely. Records
// are captured so we can assert exactly which reattach events were logged.
function fakeSession(
  behaviors: Array<{ throw?: true; outcome: { ok: boolean; error?: string } }>,
  detachReason?: string,
) {
  const records: DogfoodEvent[] = [];
  // The options each withDebugger() call was handed, in order.
  const booked: unknown[] = [];
  let call = 0;
  const session = {
    async withDebugger(_tabId: number, _fn: unknown, opts: unknown) {
      booked.push(opts);
      const b = behaviors[Math.min(call, behaviors.length - 1)];
      call++;
      if (b.throw) throw new Error("connection dropped");
      return { outcome: b.outcome };
    },
    // Why Chrome detached, as `onDetach` reported it (none by default).
    async detachReason() {
      return detachReason;
    },
    dogfoodLog() {
      return {
        async record(e: DogfoodEvent) {
          records.push(e);
        },
      };
    },
  };
  return { session, records, booked, calls: () => call };
}

const run = (s: ReturnType<typeof fakeSession>) =>
  withRecovery(s.session as any, 1, async () => "tree");

describe("withRecovery reattach accounting", () => {
  it("records reattach-ok when a mid-operation drop recovers", async () => {
    const s = fakeSession([
      { outcome: { ok: false, error: "connection-lost" } },
      { outcome: { ok: true } },
    ]);
    await run(s);
    expect(s.records.map((r) => r.kind)).toEqual(["reattach-ok"]);
  });

  it("records reattach-failed when a mid-operation drop does not recover", async () => {
    const s = fakeSession([
      { outcome: { ok: false, error: "connection-lost" } },
      { outcome: { ok: false, error: "attach-failed" } },
    ]);
    await run(s);
    expect(s.records.map((r) => r.kind)).toEqual(["reattach-failed"]);
  });

  it("does NOT record a reattach for a CDP command failure", async () => {
    // readNativeTree does not swallow protocol errors the way dispatchNative
    // does, so a failed command surfaces as `command-failed`. It is retried
    // best-effort but is not a service-worker lifecycle event, so counting it
    // would inflate the metric the ship/no-ship decision rests on.
    const s = fakeSession([
      { outcome: { ok: false, error: "command-failed" } },
      { outcome: { ok: true } },
    ]);
    await run(s);
    expect(s.records).toHaveLength(0);
    expect(s.calls()).toBe(2); // still retried
  });

  it("treats an unclassifiable throw as command-failed, not a drop", async () => {
    // runGuarded's backstop must not guess `connection-lost`.
    const s = fakeSession([
      { throw: true, outcome: { ok: false } },
      { outcome: { ok: true } },
    ]);
    await run(s);
    expect(s.records).toHaveLength(0);
  });

  it("does NOT record a reattach for a plain attach failure (unattachable page)", async () => {
    // chrome:// / Web Store / debugger-forbidden tab: attach never succeeds.
    // It's retried best-effort but must not touch the lifecycle metric.
    const s = fakeSession([
      { outcome: { ok: false, error: "attach-failed" } },
      { outcome: { ok: false, error: "attach-failed" } },
    ]);
    await run(s);
    expect(s.records).toHaveLength(0);
    expect(s.calls()).toBe(2); // still retried once
  });

  it("does not retry or record a conflict", async () => {
    const s = fakeSession([{ outcome: { ok: false, error: "conflict" } }]);
    await run(s);
    expect(s.records).toHaveLength(0);
    expect(s.calls()).toBe(1); // no retry
  });
});

describe("withRecovery after the user's Cancel on Chrome's bar", () => {
  it("doesn't retry a drop the Cancel caused: no second attach", async () => {
    // A Refresh or an action the Cancel cut short. Attaching again would put
    // the bar straight back, and an action would run a second time.
    const s = fakeSession(
      [
        { outcome: { ok: false, error: "connection-lost" } },
        { outcome: { ok: true } },
      ],
      "canceled_by_user",
    );
    const { outcome } = await run(s);
    expect(s.calls()).toBe(1);
    expect(outcome).toEqual({ ok: false, error: "cancelled-by-user" });
    expect(s.records.map((r) => r.kind)).toEqual(["reattach-abandoned"]);
  });

  it("still retries a drop Chrome gave another reason for", async () => {
    const s = fakeSession(
      [
        { outcome: { ok: false, error: "connection-lost" } },
        { outcome: { ok: true } },
      ],
      "target_closed",
    );
    const { outcome } = await run(s);
    expect(s.calls()).toBe(2);
    expect(outcome.ok).toBe(true);
  });
});

describe("withRecovery with retryDrop: false (a pick)", () => {
  const runNoDropRetry = (s: ReturnType<typeof fakeSession>) =>
    withRecovery(s.session as any, 1, async () => "picked", {
      retryDrop: false,
    });

  it("returns a drop as-is: no second attach, and an abandoned verdict", async () => {
    // A pick that lost its connection is over, whether the user cancelled
    // Chrome's debugging infobar or the tab went away. A retry would re-attach
    // against the one and fail against the other. The drop is already booked
    // upstream, so it still gets a verdict: `reattach-abandoned`, since
    // nothing was attempted.
    const s = fakeSession([
      { outcome: { ok: false, error: "connection-lost" } },
      { outcome: { ok: true } },
    ]);
    const res = await runNoDropRetry(s);
    expect(res.outcome.error).toBe("connection-lost");
    expect(s.calls()).toBe(1);
    expect(s.records.map((r) => r.kind)).toEqual(["reattach-abandoned"]);
  });

  it("still retries a failure that is not a drop", async () => {
    // Only the drop changes. A command that failed while the connection held
    // keeps its single best-effort retry.
    const s = fakeSession([
      { outcome: { ok: false, error: "command-failed" } },
      { outcome: { ok: true } },
    ]);
    const res = await runNoDropRetry(s);
    expect(res.outcome.ok).toBe(true);
    expect(s.calls()).toBe(2);
  });
});

describe("withRecovery as the one funnel", () => {
  it("refuses an unattachable tab without attaching, and records the reason", async () => {
    // The pre-flight used to be hand-copied into NATIVE_READ only, so the same
    // blocked page answered `browser-ui` for a read and `attach-refused` for a
    // click. Both go through here now.
    stubTab("chrome://extensions/");
    const s = fakeSession([{ outcome: { ok: true } }]);
    const res = await withRecovery(s.session as any, 1, async () => "tree", {
      log: s.session.dogfoodLog() as any,
    });
    expect(res.outcome.error).toBe("unavailable");
    expect(res.outcome.reason).toBe("browser-ui");
    expect(s.calls()).toBe(0); // never attached, so never flashed the banner
    // And the refusal is RECORDED — the panel used to short-circuit before the
    // read, which is why five of the eight reason codes could never appear in
    // the Capability split at all.
    expect(s.records.map((r) => r.kind)).toEqual(["unavailable"]);
    expect(s.records[0].reason).toBe("browser-ui");
  });

  it("hands each attempt the booking options, and never the log", async () => {
    const s = fakeSession([
      { outcome: { ok: false, error: "connection-lost" } },
      { outcome: { ok: true } },
    ]);
    const stillWanted = () => true;
    await withRecovery(s.session as any, 1, async () => "tree", {
      log: s.session.dogfoodLog() as any,
      pick: true,
      respectCancel: true,
      stillWanted,
    });
    const options = { pick: true, respectCancel: true, stillWanted };
    expect(s.booked).toEqual([options, options]);
  });

  it("hands an attempt empty options when the caller gave none", async () => {
    const s = fakeSession([{ outcome: { ok: true } }]);
    await run(s);
    expect(s.booked).toEqual([{}]);
  });

  it("translates an attach refusal into the same vocabulary", async () => {
    const s = fakeSession([{ outcome: { ok: false, error: "conflict" } }]);
    const res = await withRecovery(s.session as any, 1, async () => "tree", {
      log: s.session.dogfoodLog() as any,
    });
    expect(res.outcome.reason).toBe("devtools-conflict");
    expect(s.records.map((r) => r.kind)).toEqual(["unavailable"]);
  });
});
