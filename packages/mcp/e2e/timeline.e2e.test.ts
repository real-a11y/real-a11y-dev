/**
 * End-to-end: one timeline recording (ADR-0002) through the `BrowserSession`
 * the MCP server holds, in a real Chromium.
 *
 * The MCP has no timeline tool yet. This is here because this suite gates a
 * merge and the `browser` package's own e2e doesn't: it is the one required
 * check that injects the timeline bundle into a real page, streams a run out
 * through the CDP binding, and stops it.
 */

import { BrowserSession } from "@real-a11y-dev/browser";
import { serializeTimeline } from "@real-a11y-dev/serialize";
import { afterAll, describe, expect, it } from "vitest";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<main>
  <button id="save">Save</button>
  <p role="status" id="status"></p>
</main>
<script>
  document.getElementById("save").addEventListener("click", () => {
    document.getElementById("status").textContent = "Saved.";
  });
</script>
</body></html>`;

const session = new BrowserSession({ headless: true });

describe("timeline through the MCP's BrowserSession", () => {
  afterAll(async () => {
    await session.close();
  });

  it("injects the recorder, streams a run out, and stops it", async () => {
    await session.open(`data:text/html,${encodeURIComponent(PAGE)}`);
    const timeline = await session.startTimeline({
      root: "main",
      interactions: true,
    });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.click("#save");
    // Out of the page through the binding, before any stop.
    await expect
      .poll(() => timeline.events().some((e) => e.kind === "announce"))
      .toBe(true);
    const result = await timeline.stop();
    expect(result.end).toBe("stopped");
    expect(serializeTimeline(result.events)).toBe(
      [
        'focus     button "Save"',
        'click     button "Save"',
        'announce  status "Saved."',
      ].join("\n"),
    );
  });
});
