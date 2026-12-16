import { beforeEach, describe, expect, it, vi } from "vitest";

import { recoverMissingFrames } from "./frame-recovery.js";
import { createTabState } from "./tab-state.js";

const sendMessage = vi.fn();

beforeEach(() => {
  sendMessage.mockReset();
  vi.stubGlobal("chrome", {
    tabs: { sendMessage },
    runtime: {},
  });
});

describe("recoverMissingFrames", () => {
  it("asks only frames with no tree that could host a content script", () => {
    const state = createTabState();
    state.droppedFrames.add(3);
    const pinged = recoverMissingFrames(7, state, [
      { frameId: 0, url: "https://example.com/" },
      { frameId: 1, url: "data:text/html,x" },
      { frameId: 2, url: "about:blank" },
      { frameId: 3, url: "https://example.com/gone" },
      { frameId: 4 },
    ]);
    expect(pinged).toBe(3);
    expect(sendMessage.mock.calls.map((c) => c[2])).toEqual([
      { frameId: 0 },
      { frameId: 2 },
      { frameId: 4 },
    ]);
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({ type: "RESEND_TREE" });
  });

  it("spends the one-shot flag only once the frame list arrived", () => {
    const state = createTabState();
    expect(recoverMissingFrames(7, state, [])).toBe(0);
    expect(state.recoveryChecked).toBe(false);
    expect(
      recoverMissingFrames(7, state, [{ frameId: 0, url: "http://a/" }]),
    ).toBe(1);
    expect(state.recoveryChecked).toBe(true);
    expect(
      recoverMissingFrames(7, state, [{ frameId: 0, url: "http://a/" }]),
    ).toBe(0);
  });
});
