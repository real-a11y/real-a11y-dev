import { afterEach, describe, expect, it } from "vitest";

import {
  type LiveRegionLine,
  recordLiveRegions,
  recordTimeline,
  type TimelineItem,
} from "./timeline-recording.js";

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
});
