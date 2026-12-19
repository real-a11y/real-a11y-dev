/**
 * End-to-end: the timeline recorder injected into a real Chromium (ADR-0002).
 *
 * Pins what only a real browser can show: each run leaves the page through
 * the CDP binding as it settles, so a navigation keeps what came before; the
 * injection works where a strict CSP with Trusted Types blocks scripts; and a
 * real click's focus moves and announcements come out in the page's order.
 *
 * Run: `pnpm --filter @real-a11y-dev/browser test:e2e`
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { BrowserSession, startPageTimeline } from "@real-a11y-dev/browser";
import { serializeTimeline } from "@real-a11y-dev/serialize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function dataUrl(html: string): string {
  return "data:text/html," + encodeURIComponent(html);
}

// The delete-draft flow: the click moves focus off the deleted draft's
// button, which goes away, says so, then lands focus on the next control.
const DRAFTS = `<!doctype html><html><head><meta charset="utf-8"><title>drafts</title></head><body>
<main>
  <ul id="list"><li id="draft">Draft 1 <button id="del">Delete draft</button></li></ul>
  <button id="new">New draft</button>
  <p role="status" id="status"></p>
</main>
<script>
  document.getElementById("del").addEventListener("click", async () => {
    const status = document.getElementById("status");
    status.textContent = "Deleting…";
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById("draft").remove();
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById("new").focus();
    status.textContent = "Draft deleted.";
  });
</script>
</body></html>`;

// Chrome refuses a top-level navigation to a `data:` URL, so the two pages
// a link joins are served.
const PAGES: Record<string, string> = {
  "/link": `<!doctype html><title>link</title><main>
    <a id="go" href="/next">Go</a><p role="status" id="s"></p>
    <script>document.getElementById("go").addEventListener("focus", () => {
      document.getElementById("s").textContent = "Leaving soon.";
    });</script></main>`,
  "/next": `<!doctype html><title>next</title><p role="status">Arrived.</p>`,
};

describe("BrowserSession.startTimeline", () => {
  const session = new BrowserSession();
  let server: Server;
  let origin = "";

  beforeAll(async () => {
    server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGES[req.url ?? ""] ?? "");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await session.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it("records only focus moves and announcements when told to leave interactions out", async () => {
    await session.open(dataUrl(DRAFTS));
    const timeline = await session.startTimeline({
      root: "main",
      interactions: false,
    });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.click("#del");
    await page.waitForFunction(
      () => document.getElementById("status")!.textContent === "Draft deleted.",
    );
    const result = await timeline.stop();
    expect(result.end).toBe("stopped");
    expect(serializeTimeline(result.events)).toBe(
      [
        'focus     button "Delete draft"',
        'announce  status "Deleting…"',
        "focus     (none)",
        'focus     button "New draft"',
        'announce  status "Draft deleted."',
      ].join("\n"),
    );
  });

  it("streams a real click out by default, through the same checks", async () => {
    await session.open(dataUrl(DRAFTS));
    const timeline = await session.startTimeline({ root: "main" });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.click("#del");
    await page.waitForFunction(
      () => document.getElementById("status")!.textContent === "Draft deleted.",
    );
    // Out of the page through the binding already, not only at stop().
    expect(timeline.events().some((e) => e.kind === "click")).toBe(true);
    expect(serializeTimeline((await timeline.stop()).events)).toBe(
      [
        'focus     button "Delete draft"',
        'click     button "Delete draft"',
        'announce  status "Deleting…"',
        "focus     (none)",
        'focus     button "New draft"',
        'announce  status "Draft deleted."',
      ].join("\n"),
    );
  });

  it("streams a real keystroke and typing out, never what was typed", async () => {
    await session.open(
      dataUrl(
        `<!doctype html><meta charset="utf-8"><main><label>Email <input id="e"></label><button>Go</button></main>`,
      ),
    );
    const timeline = await session.startTimeline({ root: "main" });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.focus("#e");
    await page.keyboard.type("me@secret.test");
    await page.keyboard.press("Tab");
    await page.waitForFunction(
      () => document.activeElement?.tagName === "BUTTON",
    );
    // Out of the page through the binding as each block settles, not only
    // at stop(), which reads the page's own list.
    await expect
      .poll(() => timeline.events().map((e) => e.kind))
      .toEqual(["focus", "type", "press", "focus"]);
    const { events } = await timeline.stop();
    expect(JSON.stringify(events)).not.toContain("secret");
    expect(serializeTimeline(events)).toBe(
      [
        'focus     textbox "Email"',
        'type      textbox "Email"',
        "press     Tab",
        'focus     button "Go"',
      ].join("\n"),
    );
  });

  it("stops after a renderer crash, and leaves the session usable", async () => {
    // Its own session: the crash takes the page with it.
    const own = new BrowserSession();
    try {
      await own.open(dataUrl(DRAFTS));
      const timeline = await own.startTimeline({ root: "main" });
      const page = (own as unknown as { page: import("playwright").Page }).page;
      await page.goto("chrome://crash").catch(() => {});
      await expect.poll(() => timeline.ended()).toBe("closed");
      // Settles, though the target answers no CDP call now.
      expect((await timeline.stop()).end).toBe("closed");
    } finally {
      // Not wedged behind the stop in the session's queue.
      await own.close();
    }
  }, 30_000);

  it("records through pages that work against it", async () => {
    // A named element shadowing document.activeElement, and an
    // Array.prototype.toJSON that returns a string.
    await session.open(
      dataUrl(
        `<!doctype html><meta charset="utf-8"><script>Array.prototype.toJSON = function () { return "[]"; };</script>` +
          `<img name="activeElement" alt="logo"><main id="m"><button id="one">One</button><button id="two">Two</button></main>`,
      ),
    );
    const timeline = await session.startTimeline({ root: "main" });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.focus("#one");
    await page.focus("#two");
    // Streamed through the binding, not only read at stop().
    await expect
      .poll(() => serializeTimeline(timeline.events()))
      .toBe(['focus     button "One"', 'focus     button "Two"'].join("\n"));
    // Then the page swaps the root without a navigation: the recording
    // ends there, and says so.
    await page.evaluate(() => {
      const fresh = document.createElement("main");
      fresh.innerHTML = `<button id="three">Three</button>`;
      document.getElementById("m")!.replaceWith(fresh);
    });
    await expect.poll(() => timeline.ended()).toBe("detached");
    await page.focus("#three");
    const result = await timeline.stop();
    expect(result.end).toBe("detached");
    expect(serializeTimeline(result.events)).not.toContain("Three");
  });

  it("takes over a recording whose handle was lost", async () => {
    await session.open(dataUrl(DRAFTS));
    // Never stopped: the handle is dropped.
    await session.startTimeline({ root: "main" });
    const again = await session.startTimeline({ root: "main" });
    expect((await again.stop()).end).toBe("stopped");
  });

  it("keeps what came before a navigation, and says the document changed", async () => {
    await session.open(`${origin}/link`);
    const streamed: number[] = [];
    const timeline = await session.startTimeline({
      onEvents: (events) => streamed.push(events.length),
    });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.focus("#go");
    await page.waitForFunction(
      () => document.getElementById("s")?.textContent === "Leaving soon.",
    );
    await Promise.all([page.waitForURL(/\/next$/), page.click("#go")]);
    await page.waitForFunction(() => document.title === "next");
    const result = await timeline.stop();
    expect(result.end).toBe("navigated");
    expect(result.url).toBe(`${origin}/next`);
    // The click that navigated is kept: it reached the old document.
    expect(serializeTimeline(result.events)).toBe(
      [
        'focus     link "Go"',
        'announce  status "Leaving soon."',
        'click     link "Go"',
      ].join("\n"),
    );
    expect(streamed.reduce((a, b) => a + b, 0)).toBe(result.events.length);
  });

  it("sees a cross-site navigation end it before stop()", async () => {
    // 127.0.0.1 and localhost are different sites, so the new document can
    // come from another renderer process: `ended()` must say so all the same.
    await session.open(`${origin}/link`);
    const timeline = await session.startTimeline();
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.focus("#go");
    const other = origin.replace("127.0.0.1", "localhost");
    await page.goto(`${other}/next`);
    await expect.poll(() => timeline.ended()).toBe("navigated");
    const result = await timeline.stop();
    expect(result.end).toBe("navigated");
    expect(result.url).toBe(`${other}/next`);
    expect(serializeTimeline(result.events)).toMatch(/^focus {5}link "Go"/);
    // Nothing of the recording is left in the new page's main frame (a
    // child frame keeps the binding's global; see `fromPage`).
    expect(
      await page.evaluate(() =>
        Object.keys(globalThis).some((k) =>
          k.startsWith("__realA11yTimeline_"),
        ),
      ),
    ).toBe(false);
  });

  it("injects under a strict CSP with Trusted Types", async () => {
    await session.open(
      dataUrl(`<!doctype html><html><head>
        <meta http-equiv="Content-Security-Policy" content="script-src 'none'; require-trusted-types-for 'script'">
        <title>csp</title></head><body><main><button id="b">Save</button></main></body></html>`),
    );
    const timeline = await session.startTimeline();
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    await page.focus("#b");
    const result = await timeline.stop();
    expect(serializeTimeline(result.events)).toBe('focus     button "Save"');
  });

  it("names a focused node in strict mode as a strict tree does", async () => {
    await session.open(
      dataUrl(
        `<title>editor</title><main><div contenteditable="true" id="ed">my secret draft</div><button id="a" aria-labelledby="ed">x</button></main>`,
      ),
    );
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    const record = async (redactInput: boolean) => {
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      const timeline = await session.startTimeline({ redactInput });
      await page.focus("#a");
      return serializeTimeline((await timeline.stop()).events);
    };
    // The control: without strict mode the typed text names the button.
    expect(await record(false)).toBe('focus     button "my secret draft"');
    expect(await record(true)).toBe('focus     button "[redacted]"');
  });

  it("allows one recording per document, and refuses a root that matches nothing", async () => {
    await session.open(dataUrl(`<title>one</title><main></main>`));
    await expect(session.startTimeline({ root: "#nope" })).rejects.toThrow(
      /matched no element/,
    );
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    // On the page itself, a second recording is refused until the first
    // stops.
    const first = await startPageTimeline(page);
    await expect(startPageTimeline(page)).rejects.toThrow(/already recording/);
    expect((await first.stop()).end).toBe("stopped");
    // The session owns its recording instead: a second start stops the
    // first, which still answers with what it recorded.
    const held = await session.startTimeline();
    const next = await session.startTimeline();
    expect((await held.stop()).end).toBe("stopped");
    expect((await next.stop()).end).toBe("stopped");
  });

  it("asks the page about the element it is bound to, whatever its selector names by then", async () => {
    // A list linked to its card field only once it opens.
    await session.open(
      dataUrl(`<!doctype html><html lang="en"><title>pay</title><main>
<input id="month" role="combobox" aria-label="Month" autocomplete="cc-exp-month">
<div id="pop" hidden><ul id="lb" role="listbox" aria-label="Month">
<li id="o2" role="option" tabindex="-1">02</li>
<li id="o3" role="option" tabindex="0">03</li></ul></div>
<button id="open" onclick="month.setAttribute('aria-controls', 'lb'); pop.hidden = false">Open</button>
</main></html>`),
    );
    const root = "#pop[hidden] #o2, #open";
    const part = () => timeline.callAtRoot!("withheldChoicePart", [{}]);
    const timeline = await session.startTimeline({ root });
    const page = (session as unknown as { page: import("playwright").Page })
      .page;
    expect(await part()).toBeNull();
    await page.click("#open");
    // The selector names the button now; the recording is still on the option.
    expect(await session.call("withheldChoicePart", root, [{}])).toBeNull();
    expect(await part()).toEqual({ at: "root" });
    // Bound to no element once the page takes it out, or it has stopped.
    await page.evaluate(() => document.getElementById("o2")!.remove());
    expect(await part()).toBeUndefined();
    await timeline.stop();
    expect(await part()).toBeUndefined();

    const raw = await startPageTimeline(page, {
      root: "#pop:not([hidden]) #o3",
    });
    const bound = await raw.root!();
    expect(await bound!.evaluate((el) => el.id)).toBe("o3");
    await bound!.dispose();
    await raw.stop();
    expect(await raw.root!()).toBeNull();
  });

  it("says when its root came to hold part of a withheld choice, asked in the page as focus moves", async () => {
    // The list is linked to its card field as it opens, and focus goes to
    // the chosen month: not the one the recording is on.
    const pay = dataUrl(`<!doctype html><html lang="en"><title>pay</title><main>
<input id="month" role="combobox" aria-label="Month" autocomplete="cc-exp-month">
<ul id="lb" role="listbox" aria-label="Month">
<li id="o2" role="option" tabindex="-1">02</li>
<li id="o3" role="option" tabindex="0">03</li></ul>
<button id="open" onclick="month.setAttribute('aria-controls', 'lb'); o3.focus()">Open</button>
</main></html>`);
    const page = () =>
      (session as unknown as { page: import("playwright").Page }).page;
    await session.open(pay);
    const watched = await session.startTimeline({
      root: "#o2",
      watchPart: true,
    });
    expect(watched.sawPart!()).toBe(false);
    await page().click("#open");
    await expect.poll(() => watched.sawPart!()).toBe(true);
    // No line says so: focus never came to the root.
    expect(watched.events()).toEqual([]);
    // It stands once a navigation has ended the recording.
    await session.open(`${origin}/next`);
    expect(watched.ended()).toBe("navigated");
    expect(watched.sawPart!()).toBe(true);
    await watched.stop();

    // Not asked unless told to, nor of a root that holds the whole list.
    for (const options of [{ root: "#o2" }, { root: "#lb", watchPart: true }]) {
      await session.open(pay);
      const timeline = await session.startTimeline(options);
      await page().click("#open");
      await page().evaluate(() => new Promise(requestAnimationFrame));
      expect(timeline.sawPart!()).toBe(false);
      await timeline.stop();
    }
  });
});
