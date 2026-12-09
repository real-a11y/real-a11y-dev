// `recordTimeline` in a real browser, which runs microtasks between the
// events of a native focus move — with focus on <body> between them — where
// jsdom, driven by script, runs none.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

const dist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../dist",
);

interface TimelinePage {
  recordTimeline(
    root: Element,
    options?: { interactions?: boolean; focus?: boolean },
  ): { stop(): { text: string } };
  timeline: { stop(): { text: string } };
}

/** Open `body` with the built package imported, over http: Chromium blocks a
 *  module import from `file://`. */
async function open(page: Page, body: string): Promise<void> {
  await page.route("http://timeline.test/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith("/dist/")) {
      const file = path.join(dist, path.basename(pathname));
      return route.fulfill({
        contentType: "text/javascript",
        body: await readFile(file),
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body>${body}<script type="module">
        import { recordTimeline } from "/dist/index.js";
        window.recordTimeline = recordTimeline;
      </script></body>`,
    });
  });
  await page.goto("http://timeline.test/");
  await page.waitForFunction(() => "recordTimeline" in window);
}

const FORM = `<main>
  <button id="a">A</button>
  <button id="b">B</button>
  <p role="status" id="s"></p>
</main>`;

test.describe("recordTimeline in a browser", () => {
  test("flags a region a click inserts holding its text, not one it writes into", async ({
    page,
  }) => {
    await open(page, FORM);
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      const main = document.querySelector("main")!;
      document.getElementById("a")!.addEventListener("click", () => {
        main.insertAdjacentHTML("beforeend", `<p role="status">Saved.</p>`);
      });
      document.getElementById("b")!.addEventListener("click", () => {
        document.getElementById("s")!.textContent = "Synced.";
      });
      w.timeline = w.recordTimeline(main, { focus: false });
    });
    await page.click("#a");
    await page.click("#b");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `click     button "A"`,
        `announce  status "Saved." {inserted}`,
        `click     button "B"`,
        `announce  status "Synced."`,
      ].join("\n"),
    );
  });

  test("prints no (none) between the events of a native Tab move", async ({
    page,
  }) => {
    await open(page, FORM);
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      const a = document.getElementById("a")!;
      a.addEventListener("blur", () => {
        document.getElementById("s")!.textContent = "Checked A.";
      });
      a.focus();
      w.timeline = w.recordTimeline(document.querySelector("main")!);
    });
    await page.keyboard.press("Tab");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `focus     button "A"`,
        `press     Tab`,
        `announce  status "Checked A."`,
        `focus     button "B"`,
      ].join("\n"),
    );
  });

  test("puts a focus listener's message after the focus line on a click", async ({
    page,
  }) => {
    await open(page, FORM);
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      document.getElementById("b")!.addEventListener("focus", () => {
        document.getElementById("s")!.textContent = "On B.";
      });
      document.getElementById("a")!.focus();
      w.timeline = w.recordTimeline(document.querySelector("main")!);
    });
    await page.click("#b");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `focus     button "A"`,
        `focus     button "B"`,
        `announce  status "On B."`,
        // The button goes down, focus moves; it comes up, the page clicks.
        `click     button "B"`,
      ].join("\n"),
    );
  });

  test("places native keys, clicks and typing among focus and announcements, and never prints what was typed", async ({
    page,
  }) => {
    await open(
      page,
      `<main>
        <button id="a">A</button>
        <button id="b"><span>Save</span></button>
        <label>Password <input type="password" id="pw"></label>
        <p role="status" id="s"></p>
      </main>`,
    );
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      document.getElementById("b")!.addEventListener("click", () => {
        document.getElementById("s")!.textContent = "Saved.";
      });
      document.getElementById("a")!.focus();
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
    });
    await page.keyboard.press("Tab");
    await page.click("#b span");
    await page.click("#pw");
    await page.keyboard.type("hunter2");
    await page.keyboard.press("Shift+Tab");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `focus     button "A"`,
        `press     Tab`,
        `focus     button "Save"`,
        `click     button "Save"`,
        `announce  status "Saved."`,
        `focus     textbox "Password"`,
        `click     textbox "Password"`,
        `type      textbox "Password"`,
        `press     Shift+Tab`,
        `focus     button "Save"`,
      ].join("\n"),
    );
    expect(text).not.toContain("hunter2");
  });

  test("prints a native Enter on a combobox button before the click it activates", async ({
    page,
  }) => {
    await open(
      page,
      `<main><button id="sel" role="combobox" aria-label="Size" aria-expanded="false">M</button></main>`,
    );
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      document.getElementById("sel")!.focus();
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
    });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `focus     combobox "Size" {expanded=false, haspopup=listbox}`,
        `press     Enter`,
        `click     combobox "Size" {expanded=false, haspopup=listbox}`,
        `press     Space`,
        `click     combobox "Size" {expanded=false, haspopup=listbox}`,
      ].join("\n"),
    );
  });

  test("records with a cross-origin frame named defaultView on the page", async ({
    page,
  }) => {
    // Sandboxed without allow-same-origin: an opaque, so foreign, origin.
    await open(
      page,
      `<main><button id="b">Save</button></main>
      <iframe name="defaultView" sandbox srcdoc="<p>ad</p>"></iframe>`,
    );
    const text = await page.evaluate(async () => {
      const w = window as unknown as TimelinePage;
      const plain = w.recordTimeline(document.querySelector("main")!);
      const first = plain.stop().text;
      const timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
      document.getElementById("b")!.click();
      await new Promise((resolve) => setTimeout(resolve));
      return [first, timeline.stop().text];
    });
    expect(text).toEqual(["(nothing recorded)", `click     button "Save"`]);
  });

  test("names a pointer click on a web component's slotted label by the button around it", async ({
    page,
  }) => {
    await open(
      page,
      `<main><x-button id="host">Save changes</x-button></main>`,
    );
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      const shadow = document.getElementById("host")!.attachShadow({
        mode: "open",
      });
      shadow.innerHTML = `<button><slot></slot></button>`;
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
    });
    await page.getByText("Save changes").click();
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toBe(
      [
        `focus     button "Save changes"`,
        `click     button "Save changes"`,
      ].join("\n"),
    );
  });

  test("records typing an editor applies itself from a cancelled beforeinput, and never what was typed", async ({
    page,
  }) => {
    await open(
      page,
      `<main><div id="ed" contenteditable="true" role="textbox" aria-label="Message"></div></main>`,
    );
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage & { model: string[] };
      w.model = [];
      document.getElementById("ed")!.addEventListener("beforeinput", (e) => {
        e.preventDefault();
        w.model.push((e as InputEvent).data ?? "\\n");
      });
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
    });
    await page.click("#ed");
    await page.keyboard.type("hi there");
    await page.keyboard.press("Enter");
    await page.keyboard.type("more");
    await page.keyboard.press("Tab");
    const [text, model] = await page.evaluate(() => {
      const w = window as unknown as TimelinePage & { model: string[] };
      return [w.timeline.stop().text, w.model.join("")];
    });
    expect(model).toBe("hi there\\nmore");
    expect(text).toBe(
      [
        `focus     textbox "Message"`,
        `click     textbox "Message"`,
        `type      textbox "Message"`,
        `press     Tab`,
        `focus     (none)`,
      ].join("\n"),
    );
    expect(text).not.toContain("hi there");
  });

  test("names a click on a form that holds a control named nodeType", async ({
    page,
  }) => {
    await open(
      page,
      `<main><form aria-label="Search" style="padding:40px"><input name="nodeType" aria-label="Kind"></form></main>`,
    );
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
        focus: false,
      });
    });
    await page.click("form", { position: { x: 5, y: 5 } });
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(text).toMatch(/^click {5}/);
  });

  test("prints no type line for a checkbox clicked in a closed shadow root", async ({
    page,
  }) => {
    await open(page, `<main><x-prefs id="prefs"></x-prefs></main>`);
    await page.evaluate(() => {
      const w = window as unknown as TimelinePage;
      const root = document.getElementById("prefs")!.attachShadow({
        mode: "closed",
      });
      root.innerHTML = `<label><input type="checkbox" id="c"> Emails</label>`;
      (window as unknown as { box: HTMLInputElement }).box =
        root.getElementById("c") as HTMLInputElement;
      w.timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
        focus: false,
      });
    });
    // A pointer on the host lands on the checkbox's label in its root.
    await page.click("#prefs");
    const text = await page.evaluate(
      () => (window as unknown as TimelinePage).timeline.stop().text,
    );
    expect(
      await page.evaluate(
        () => (window as unknown as { box: HTMLInputElement }).box.checked,
      ),
    ).toBe(true);
    expect(text).toMatch(/^click {5}/);
    expect(text).not.toContain("type");
  });

  test("reads a focused radio's focus line once the run is over, though a cancelled click on another radio unchecked it for a while", async ({
    page,
  }) => {
    await open(
      page,
      `<main><fieldset><legend>Plan</legend><label><input type="radio" name="p" id="a" checked> Basic</label><label><input type="radio" name="p" id="b"> Pro</label></fieldset></main>`,
    );
    const [first, checked] = await page.evaluate(async () => {
      const w = window as unknown as TimelinePage;
      const a = document.getElementById("a") as HTMLInputElement;
      const b = document.getElementById("b") as HTMLInputElement;
      b.addEventListener("click", (e) => e.preventDefault());
      const timeline = w.recordTimeline(document.querySelector("main")!, {
        interactions: true,
      });
      a.focus();
      b.click();
      await new Promise((resolve) => setTimeout(resolve));
      return [timeline.stop().text.split("\n")[0], a.checked];
    });
    expect(checked).toBe(true);
    expect(first).toBe(`focus     radio "Basic" {checked}`);
  });
});
