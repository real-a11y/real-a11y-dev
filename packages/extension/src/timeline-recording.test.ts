import type { TimelineOptions } from "@real-a11y-dev/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type LiveRegionLine,
  recordLiveRegions,
  recordTimeline,
  type TimelineItem,
} from "./timeline-recording.js";

/** The options each recorder was started with. */
const started = vi.hoisted(() => [] as TimelineOptions[]);
vi.mock("@real-a11y-dev/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@real-a11y-dev/core")>();
  return {
    ...core,
    startTimeline: (root: Element, options: TimelineOptions = {}) => {
      started.push(options);
      return core.startTimeline(root, options);
    },
  };
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A button whose click writes `Saved.` into a status. */
function page(): { main: Element; button: HTMLElement } {
  document.body.innerHTML = `<main><button id="b">Save</button><p role="status" id="s"></p></main>`;
  const button = document.getElementById("b")!;
  button.addEventListener("click", () => {
    document.getElementById("s")!.textContent = "Saved.";
  });
  return { main: document.querySelector("main")!, button };
}

afterEach(() => {
  document.body.innerHTML = "";
  started.length = 0;
});

describe("the TIMELINE view's recording", () => {
  it("hands over what the user did beside what the page did", async () => {
    const { main, button } = page();
    const items: TimelineItem[] = [];
    const recording = recordTimeline(main, {
      focused: () => null,
      idFor: () => "n1",
      send: (run) => items.push(...run),
    });
    button.click();
    await tick();
    recording.stop();
    expect(items.map(({ event }) => event.kind)).toEqual(["click", "announce"]);
  });
});

describe("the live-region line", () => {
  it("sends announcements alone, not the click that caused one", async () => {
    const { main, button } = page();
    const lines: LiveRegionLine[] = [];
    const recording = recordLiveRegions(main, (line) => lines.push(line));
    button.click();
    await tick();
    recording?.stop();
    expect(lines).toEqual([
      { text: "Saved.", level: "polite", role: "status" },
    ]);
  });

  it("records no acts, so they never count towards its renewal", () => {
    const { main } = page();
    recordLiveRegions(main, () => {})?.stop();
    expect(started).toEqual([
      expect.objectContaining({ focus: false, interactions: false }),
    ]);
  });
});
