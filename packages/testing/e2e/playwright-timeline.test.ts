// The Playwright handle's `recordTimeline`, in Chromium: the recorder runs
// in the page (ADR-0002) whichever tree the handle reads, and `stop()` boxes
// the lines as jsdom's `stop()` does.

import { expect, test, type Page } from "@playwright/test";

import { attach as attachBuilt } from "../dist/playwright.js";
import { attach } from "../src/playwright.js";

const ORIGIN = "http://timeline-adapter.test";

/** Serve `pages` (path → body markup) on {@link ORIGIN} and open the first. */
async function serve(page: Page, pages: Record<string, string>) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    const body = pages[pathname];
    return body === undefined
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html lang="en"><title>t</title><body>${body}</body></html>`,
        });
  });
  await page.goto(`${ORIGIN}${Object.keys(pages)[0]}`);
}

// The ticket's flow: deleting a draft announces "Deleting…", removes the row
// (and the focused button with it), then moves focus to "New draft" and
// announces the result.
const DRAFTS = `<main>
  <h1>Drafts</h1>
  <ul>
    <li id="row">Quarterly report <button id="del">Delete draft</button></li>
  </ul>
  <button id="new">New draft</button>
  <p role="status" id="status"></p>
</main>
<script>
  document.getElementById("del").addEventListener("click", () => {
    const status = document.getElementById("status");
    status.textContent = "Deleting…";
    setTimeout(() => {
      document.getElementById("row").remove();
      setTimeout(() => {
        document.getElementById("new").focus();
        status.textContent = "Draft deleted.";
      }, 20);
    }, 20);
  });
</script>`;

// A status hidden by a stylesheet while it is empty, one hidden by a class
// the script swaps, and one the script inserts: each reaches assistive tech
// already holding its message.
const ARRIVALS = `<style>
  .live:empty { display: none; }
  .off { visibility: hidden; }
</style>
<main>
  <p id="empty" role="status" class="live"></p>
  <p id="swapped" role="status" class="off"></p>
  <p id="shown" role="status"></p>
  <div id="slot"></div>
  <button id="reveal">Reveal</button>
  <button id="swap">Swap</button>
  <button id="write">Write</button>
  <button id="insert">Insert</button>
</main>
<script>
  const byId = (id) => document.getElementById(id);
  byId("reveal").onclick = () => { byId("empty").textContent = "Saved."; };
  byId("swap").onclick = () => {
    byId("swapped").textContent = "Synced.";
    byId("swapped").classList.remove("off");
  };
  byId("write").onclick = () => { byId("shown").textContent = "Sent."; };
  byId("insert").onclick = () => {
    byId("slot").innerHTML = '<p role="status">Copied.</p>';
  };
</script>`;

test.describe("recordTimeline on the Playwright handle", () => {
  for (const tree of ["dom", "native"] as const) {
    test(`flags a region a stylesheet or a class shows holding its text {revealed}, under { tree: '${tree}' }`, async ({
      page,
    }) => {
      await serve(page, { "/": ARRIVALS });
      const a11y = await attach(page, { tree });
      const lines: string[] = [];
      for (const id of ["reveal", "swap", "write", "insert"]) {
        const timeline = await a11y.recordTimeline("main", {
          focus: false,
          interactions: false,
        });
        await page.click(`#${id}`);
        await page.waitForTimeout(50);
        lines.push((await timeline.stop()).text);
      }
      expect(lines).toEqual([
        `announce  status "Saved." {revealed}`,
        `announce  status "Synced." {revealed}`,
        `announce  status "Sent."`,
        `announce  status "Copied." {inserted}`,
      ]);
    });
  }

  test("records the delete-draft flow as jsdom's recorder prints it", async ({
    page,
  }) => {
    await serve(page, { "/": DRAFTS });
    const a11y = await attach(page);
    const timeline = await a11y.recordTimeline("main");
    await page.getByRole("button", { name: "Delete draft" }).click();
    await expect(page.getByText("Draft deleted.")).toBeVisible();
    const box = await timeline.stop();
    expect(box.text).toBe(
      [
        `focus     button "Delete draft"`,
        `click     button "Delete draft"`,
        `announce  status "Deleting…"`,
        `focus     (none)`,
        `focus     button "New draft"`,
        `announce  status "Draft deleted."`,
      ].join("\n"),
    );
    // The box jsdom's `stop()` returns: what a registered serializer prints,
    // and its text for a snapshot taken without one.
    expect(box["@real-a11y-dev/a11y-snapshot"]).toBe(true);
    expect(JSON.stringify(box)).toBe(JSON.stringify(box.text));
    // Later calls return the same box, and nothing more is recorded.
    await page.getByRole("button", { name: "New draft" }).blur();
    expect(await timeline.stop()).toBe(box);
  });

  test("records with the in-page recorder under { tree: 'native' } too", async ({
    page,
  }) => {
    await serve(page, { "/": DRAFTS });
    const a11y = await attach(page, { tree: "native" });
    const timeline = await a11y.recordTimeline({ interactions: true });
    await page.getByRole("button", { name: "Delete draft" }).click();
    await expect(page.getByText("Draft deleted.")).toBeVisible();
    expect((await timeline.stop()).text).toBe(
      [
        `focus     button "Delete draft"`,
        `click     button "Delete draft"`,
        `announce  status "Deleting…"`,
        `focus     (none)`,
        `focus     button "New draft"`,
        `announce  status "Draft deleted."`,
      ].join("\n"),
    );
  });

  // Both handles hand the recorder their own root and strict mode.
  for (const tree of ["native", "dom"] as const) {
    test(`defaults the root to the handle's rootSelector (${tree} tree)`, async ({
      page,
    }) => {
      await serve(page, {
        "/": `<nav><button id="out">Outside</button></nav>
        <main><button id="in">Inside</button></main>`,
      });
      const a11y = await attach(page, { tree, rootSelector: "main" });
      const timeline = await a11y.recordTimeline();
      await page.focus("#out");
      await page.focus("#in");
      // Focus outside the root reads as none, and none was where it started.
      expect((await timeline.stop()).text).toBe(`focus     button "Inside"`);
    });

    test(`never prints what was typed, and honours the handle's redactInput (${tree} tree)`, async ({
      page,
    }) => {
      await serve(page, {
        "/": `<main>
        <label>Search <input id="q"></label>
        <button id="go" aria-labelledby="q">x</button>
      </main>`,
      });
      // Strict mode: a name built from a field's value reads [redacted].
      const strict = await attach(page, { tree, redactInput: true });
      const timeline = await strict.recordTimeline({ interactions: true });
      await page.getByLabel("Search").pressSequentially("hunter2");
      await page.keyboard.press("Tab");
      const text = (await timeline.stop()).text;
      expect(text).not.toContain("hunter2");
      expect(text).toBe(
        [
          `focus     textbox "Search"`,
          `type      textbox "Search"`,
          `press     Tab`,
          `focus     button "[redacted]"`,
        ].join("\n"),
      );

      // Without strict mode, the same name carries the value.
      await page.goto(`${ORIGIN}/`);
      const loose = await attach(page, { tree });
      const again = await loose.recordTimeline();
      await page.getByLabel("Search").fill("hunter2");
      await page.keyboard.press("Tab");
      expect((await again.stop()).text).toContain(`button "hunter2"`);
    });
  }

  test("applies the caller's redact patterns to the lines", async ({
    page,
  }) => {
    await serve(page, { "/": DRAFTS });
    const a11y = await attach(page);
    const timeline = await a11y.recordTimeline("main", {
      focus: false,
      redact: [/Deleting|deleted/g],
    });
    await page.getByRole("button", { name: "Delete draft" }).click();
    await expect(page.getByText("Draft deleted.")).toBeVisible();
    expect((await timeline.stop()).text).toBe(
      [
        `click     button "Delete draft"`,
        `announce  status "[REDACTED]…"`,
        `announce  status "Draft [REDACTED]."`,
      ].join("\n"),
    );
  });

  test("keeps what came before a navigation, and says the navigation ended it", async ({
    page,
  }) => {
    await serve(page, {
      "/": `<main><a href="/next" id="go">Next page</a>
        <p role="status" id="s"></p></main>
        <script>
          document.getElementById("go").addEventListener("focus", () => {
            document.getElementById("s").textContent = "Leaving.";
          });
        </script>`,
      "/next": `<main><h1>Next</h1></main>`,
    });
    const a11y = await attach(page);
    const timeline = await a11y.recordTimeline("main");
    await page.getByRole("link", { name: "Next page" }).click();
    await page.waitForURL(`${ORIGIN}/next`);
    expect((await timeline.stop()).text).toBe(
      [
        `focus     link "Next page"`,
        `announce  status "Leaving."`,
        `click     link "Next page"`,
        `(a navigation ended the recording; the lines above came before it)`,
      ].join("\n"),
    );
    // The page holds no recording any more, so another can start.
    const next = await (await attach(page)).recordTimeline("main");
    expect((await next.stop()).text).toBe("(nothing recorded)");
  });

  test("a native handle scoped to a root records inside that root by default", async ({
    page,
  }) => {
    // The recorder's root defaults to the handle's rootSelector, which a
    // native handle can now set: the announcement outside <main> is not its.
    await serve(page, {
      "/": `<main><button id="save">Save</button>
          <p role="status" id="in"></p></main>
        <p role="status" id="out"></p>
        <script>
          document.getElementById("save").addEventListener("click", () => {
            document.getElementById("out").textContent = "Outside.";
            document.getElementById("in").textContent = "Saved.";
          });
        </script>`,
    });
    const a11y = await attach(page, { tree: "native", rootSelector: "main" });
    const timeline = await a11y.recordTimeline();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    expect((await timeline.stop()).text).toBe(
      [
        `focus     button "Save"`,
        `click     button "Save"`,
        `announce  status "Saved."`,
      ].join("\n"),
    );
  });

  test("rejects a root that matches nothing, options that record nothing, a second recording, and a Frame", async ({
    page,
  }) => {
    await serve(page, {
      "/": `<main><button>A</button></main><iframe srcdoc="<button>B</button>"></iframe>`,
    });
    const a11y = await attach(page);
    await expect(a11y.recordTimeline("#missing")).rejects.toThrow(
      /^@real-a11y-dev\/testing\/playwright: recordTimeline: root selector "#missing" matched no element on the page\.$/,
    );
    await expect(
      a11y.recordTimeline({
        focus: false,
        announcements: false,
        interactions: false,
      }),
    ).rejects.toThrow(/records nothing/);
    // A Locator is a root, not options: it is refused, not read as `{}`.
    await expect(
      a11y.recordTimeline(page.locator("main") as unknown as string),
    ).rejects.toThrow(/the root must be a CSS selector string/);

    const first = await a11y.recordTimeline("main");
    await expect(a11y.recordTimeline("main")).rejects.toThrow(
      /already recording on this page/,
    );
    await first.stop();

    const frame = page.frames()[1]!;
    await frame.waitForLoadState();
    const inFrame = await attach(frame, { tree: "dom" });
    await expect(inFrame.recordTimeline()).rejects.toThrow(
      /attached to a Frame/,
    );
  });

  test("ships in the built package with the recorder inlined", async ({
    page,
  }) => {
    await serve(page, { "/": DRAFTS });
    const a11y = await attachBuilt(page);
    const timeline = await a11y.recordTimeline("main");
    await page.getByRole("button", { name: "Delete draft" }).click();
    await expect(page.getByText("Draft deleted.")).toBeVisible();
    expect((await timeline.stop()).text).toContain(
      `announce  status "Draft deleted."`,
    );
  });
});
