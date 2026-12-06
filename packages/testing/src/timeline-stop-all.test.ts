import { afterEach, describe, expect, it, vi } from "vitest";

import { recordTimeline, stopAllTimelines } from "./index.js";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function page(): HTMLElement {
  document.body.innerHTML = `<main>
    <p role="status" id="s"></p>
    <button id="a">Save</button>
    <button id="b">Cancel</button>
  </main>`;
  return document.querySelector("main")!;
}

afterEach(() => {
  stopAllTimelines();
  document.body.innerHTML = "";
});

describe("stopAllTimelines", () => {
  it("stops every running recorder, and each keeps what it heard", async () => {
    const main = page();
    const first = recordTimeline(main);
    const second = recordTimeline(main, { announcements: false });
    document.getElementById("a")!.focus();
    await tick();

    expect(stopAllTimelines()).toBe(2);

    // Nothing after the call is recorded.
    document.getElementById("b")!.focus();
    document.getElementById("s")!.textContent = "Saved.";
    await tick();

    expect(first.stop().text).toBe(`focus     button "Save"`);
    expect(second.stop().text).toBe(`focus     button "Save"`);
  });

  it("counts only the recorders still running", () => {
    const main = page();
    recordTimeline(main).stop();
    recordTimeline(main);
    expect(stopAllTimelines()).toBe(1);
    expect(stopAllTimelines()).toBe(0);
  });

  it("returns the same box from stop() after stopping it", () => {
    const timeline = recordTimeline(page());
    stopAllTimelines();
    const box = timeline.stop();
    expect(timeline.stop()).toBe(box);
    expect(box.text).toBe("(nothing recorded)");
  });

  it("reaches a recorder started through another copy of the package", async () => {
    // A second module instance stands in for the package's other build
    // (ESM next to CJS), or a second version in one app: each bundles its
    // own code, so the registry has to be shared through the realm.
    vi.resetModules();
    const other = await import("./timeline.js");
    const timeline = other.recordTimeline(page());
    expect(stopAllTimelines()).toBe(1);
    document.getElementById("a")!.focus();
    await tick();
    expect(timeline.stop().text).toBe("(nothing recorded)");
  });
});
