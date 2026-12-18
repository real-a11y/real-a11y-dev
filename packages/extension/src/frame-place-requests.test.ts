import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  askParentsToResend,
  forgetPlacedFrames,
} from "./frame-place-requests.js";
import { createTabState, type TabState } from "./tab-state.js";

const sendMessage = vi.fn();

beforeEach(() => {
  sendMessage.mockReset();
  vi.stubGlobal("chrome", { tabs: { sendMessage }, runtime: {} });
});

function stateAsking(): TabState {
  const state = createTabState();
  state.askedPlaces.set(2, {
    mark: "m",
    since: 0,
    asked: true,
    parent: 1,
    answered: false,
  });
  return state;
}

describe("forgetPlacedFrames", () => {
  it("keeps a frame that is still unplaced", () => {
    const state = stateAsking();
    forgetPlacedFrames(state, [2]);
    expect(state.askedPlaces.has(2)).toBe(true);
  });

  it("keeps a frame while it or its parent has no tree", () => {
    const state = stateAsking();
    forgetPlacedFrames(state, []);
    expect(state.askedPlaces.has(2)).toBe(true);
  });
});

describe("askParentsToResend", () => {
  it("asks each parent frame to send its tree again", () => {
    askParentsToResend(7, new Set([0, 4]));
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0]?.slice(0, 3)).toEqual([
      7,
      { type: "RESEND_TREE" },
      { frameId: 0 },
    ]);
  });
});
