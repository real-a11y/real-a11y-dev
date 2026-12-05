/**
 * Native auto-refresh, through the real build.
 *
 * By default the native tree reads itself again once, after a same-tab
 * navigation settles, and for a few seconds after an action or a key sent
 * through the tree, or a click or a key on the page itself, and otherwise
 * waits for Refresh. With "Follow page changes" on, it also reads
 * after every burst of page changes, backing off the longer that runs on
 * without the user (`native-auto-refresh.ts` is the policy). Either way it
 * follows only the tab a read succeeded on, and a frame's changes count
 * wherever the page shows the frame.
 */

import {
  ACTION_FOLLOW_MS,
  AUTO_REFRESH_MIN_GAP_MS,
  AUTO_REFRESH_QUIET_MS,
} from "../src/sidepanel/native-auto-refresh.ts";

import { expect, test, type NativeHarness } from "./harness";

type PanelPage = import("@playwright/test").Page;

/**
 * Long enough for a change to have been read, had it been going to be: the
 * quiet period, the minimum gap after the read before it, and a margin for
 * the read itself. A check that nothing was read waits this long, and each
 * suite pairs it with a case that does read within it.
 */
const READ_WINDOW_MS = AUTO_REFRESH_QUIET_MS + AUTO_REFRESH_MIN_GAP_MS + 2_000;

/** Automatic reads sent since the panel last loaded. */
async function autoReads(nav: NativeHarness): Promise<number> {
  return (await nav.nativeReads()).filter((r) => r.auto).length;
}

/** The native tree's row for `name`, found through its search box: the
 *  tree is virtualized, and a row appended at the end of the page can sit
 *  below the rendered window. */
async function findRow(panel: PanelPage, name: string) {
  await panel
    .getByRole("searchbox", { name: "Search native tree nodes" })
    .fill(name);
  return panel.getByRole("treeitem", { name: new RegExp(`^button "${name}"`) });
}

/** Add a button the native tree has never seen, to a page or a frame. */
async function addButton(
  page: Pick<PanelPage, "evaluate">,
  name: string,
): Promise<void> {
  await page.evaluate((text) => {
    const button = document.createElement("button");
    button.textContent = text;
    document.body.append(button);
  }, name);
}

/** Turn "Follow page changes" on. */
async function followPageChanges(panel: PanelPage): Promise<void> {
  const toggle = panel.getByRole("button", { name: "Follow page changes" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
}

test.afterEach(async ({ nav }) => {
  // The setting persists in the worker's profile; start each test without it.
  await nav.panel.evaluate(() =>
    chrome.storage.local.remove("settings.nativeFollowPageChanges"),
  );
});

test.describe("by default", () => {
  test("a page change waits for Refresh", async ({ nav }) => {
    const page = await nav.showNative("native-panel.html");
    await addButton(page, "Added later");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(0);

    await nav.panel
      .getByRole("button", { name: "Refresh native tree" })
      .click();
    await expect(await findRow(nav.panel, "Added later")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("a same-tab navigation shows the new page's native tree", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-panel.html");
    await expect(
      nav.panel.getByRole("treeitem", {
        name: /^heading H1 "Native panel fixture"/,
      }),
    ).toBeVisible();

    await page.goto(new URL("/accordion.html", page.url()).href);
    await expect(
      nav.panel.getByRole("treeitem", { name: /^heading H1 "Accordion"/ }),
    ).toBeVisible({ timeout: READ_WINDOW_MS });
    await expect(
      nav.panel.getByRole("treeitem", {
        name: /^heading H1 "Native panel fixture"/,
      }),
    ).toHaveCount(0);
    // Once: the new page's later changes wait for Refresh again.
    const reads = await autoReads(nav);
    expect(reads).toBe(1);
    await addButton(page, "Added on the new page");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(reads);
  });

  test("a navigation that commits late still shows the new page, though the old one changed meanwhile", async ({
    nav,
  }) => {
    // The panel hears of a navigation when it starts. Until the new page
    // commits, the old one keeps running: here it shows a spinner, and that
    // change is read. That read is of the page being left, so it must not
    // stand for the new page's.
    const page = await nav.showNative("native-panel.html");
    await expect(
      nav.panel.getByRole("treeitem", {
        name: /^heading H1 "Native panel fixture"/,
      }),
    ).toBeVisible();
    const before = await autoReads(nav);
    // One script: the old page can't be driven from here once it is leaving.
    await page.evaluate(() => {
      setTimeout(() => {
        location.href = "/slow?ms=3000&to=accordion.html";
        setTimeout(() => {
          const spinner = document.createElement("button");
          spinner.textContent = "Loading…";
          document.body.append(spinner);
        }, 100);
      });
    });
    // The old page's change is read while the navigation is pending.
    await expect
      .poll(() => autoReads(nav), { timeout: 3000 })
      .toBeGreaterThan(before);

    await expect(
      nav.panel.getByRole("treeitem", { name: /^heading H1 "Accordion"/ }),
    ).toBeVisible({ timeout: 3000 + READ_WINDOW_MS });
  });

  test("a navigation that never commits leaves the same page's tree in place", async ({
    nav,
  }) => {
    // The panel drops its tree when a navigation starts. One answered with
    // No Content never commits, so the page, and the tree read back from it
    // next, are the same as before: that read must still fill the tree.
    const page = await nav.showNative("native-panel.html");
    const heading = nav.panel.getByRole("treeitem", {
      name: /^heading H1 "Native panel fixture"/,
    });
    await expect(heading).toBeVisible();

    await page.evaluate(() => {
      location.href = "/no-content";
    });
    // Dropped when the navigation starts…
    await expect(heading).toHaveCount(0, { timeout: 5_000 });
    // …then the page changes in a way its accessibility tree doesn't show,
    // which is the signal that the page is there.
    await page.evaluate(() => {
      const note = document.createElement("div");
      note.hidden = true;
      document.body.append(note);
    });
    await expect(heading).toBeVisible({ timeout: READ_WINDOW_MS });
    expect(new URL(page.url()).pathname).toBe("/native-panel.html");
  });
});

test.describe("after an action, by default", () => {
  test("what a click loads after its re-read reaches the native tree", async ({
    nav,
  }) => {
    // The button adds a form a second after the click: later than the
    // action's own re-read, so only a read that follows it sees the form.
    const page = await nav.showNative("native-follow-action.html");
    await (
      await findRow(nav.panel, "Load form")
    ).dblclick({
      position: { x: 5, y: 5 },
    });
    await expect(await findRow(nav.panel, "Save form")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
    expect(await autoReads(nav)).toBe(1);

    // For a few seconds only: after that a change waits for Refresh again.
    await nav.panel.waitForTimeout(ACTION_FOLLOW_MS);
    await addButton(page, "Added much later");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(1);
  });

  test("what lands while a slow re-read is under way is read after it", async ({
    nav,
  }) => {
    // Each read's answer comes back 2.5 s after the read looked at the page:
    // the form, a second after the click, lands in between.
    await nav.showNative("native-follow-action.html");
    await nav.setNativeReads("hold:2500");
    await (
      await findRow(nav.panel, "Load form")
    ).dblclick({
      position: { x: 5, y: 5 },
    });
    await expect(await findRow(nav.panel, "Save form")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("so does what the page a click leads to loads later", async ({
    nav,
  }) => {
    // The click navigates a second after it, past the action's own re-read,
    // and the page it leads to adds its result after its first read.
    await nav.showNative("native-follow-action.html");
    await (
      await findRow(nav.panel, "Search")
    ).dblclick({
      position: { x: 5, y: 5 },
    });
    await expect(await findRow(nav.panel, "Result 1")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("so does what it loads inside a frame", async ({ nav }) => {
    await nav.showNative("native-follow-action.html");
    await (
      await findRow(nav.panel, "Create contact")
    ).dblclick({
      position: { x: 5, y: 5 },
    });
    await expect(await findRow(nav.panel, "Save contact")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
    expect(await autoReads(nav)).toBe(1);
  });
});

test.describe("after a click on the page itself, by default", () => {
  test("what it loads reaches the native tree", async ({ nav }) => {
    // The same follow-up as an action sent through the tree, for a click the
    // user makes on the page.
    const page = await nav.showNative("native-follow-action.html");
    await page.click("#load");
    await expect(await findRow(nav.panel, "Save form")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
    expect(await autoReads(nav)).toBe(1);
  });

  test("so does what a click inside a frame loads", async ({ nav }) => {
    const page = await nav.showNative("native-follow-action.html");
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await frame.click("#create");
    await expect(await findRow(nav.panel, "Save contact")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
  });

  test("so does what Enter in a field loads", async ({ nav }) => {
    const page = await nav.showNative("native-follow-action.html");
    await page.press("#query", "Enter");
    await expect(await findRow(nav.panel, "Open answer")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
  });

  test("and what the page a click leads to loads later", async ({ nav }) => {
    // The click navigates a second after it, and the page it leads to adds
    // its result after its first read.
    const page = await nav.showNative("native-follow-action.html");
    await page.click("#search");
    await expect(await findRow(nav.panel, "Result 1")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("a click that changes nothing reads nothing", async ({ nav }) => {
    const page = await nav.showNative("native-follow-action.html");
    await page.click("h1");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(0);
  });

  test("typing after a click elsewhere ends what the click is followed for", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-follow-action.html");
    await page.click("h1");
    await page.focus("#query");
    await page.keyboard.type("calendar", { delay: 100 });
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(0);
  });

  test("typing in a field the user clicked into reads nothing", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-follow-action.html");
    await page.click("#query");
    await page.keyboard.type("calendar", { delay: 100 });
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(0);
  });
});

test.describe("with Follow page changes on", () => {
  test("its toggle looks pressed, hovered or not", async ({ nav }) => {
    await nav.showNative("native-panel.html");
    const toggle = nav.panel.getByRole("button", {
      name: "Follow page changes",
    });
    const background = () =>
      toggle.evaluate((el) => getComputedStyle(el).backgroundColor);
    const accent = await toggle.evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.background = "var(--sn-accent)";
      el.parentElement!.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
    expect(await background()).not.toBe(accent);

    // The pointer stays on it after the click.
    await followPageChanges(nav.panel);
    expect(await background()).toBe(accent);
    await nav.panel.mouse.move(0, 0);
    expect(await background()).toBe(accent);
  });

  test("a page change reaches the native tree without Refresh", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-panel.html");
    await followPageChanges(nav.panel);
    const added = await findRow(nav.panel, "Added later");
    await expect(added).toHaveCount(0);

    await addButton(page, "Added later");
    await expect(added).toBeVisible({ timeout: READ_WINDOW_MS });
    // An automatic read says nothing in the status line, a live region: it
    // would be announced every few seconds.
    await expect(
      nav.panel.locator(".sn-page-url[aria-live]"),
    ).not.toContainText("reading");
  });

  test("a change inside a frame the page shows reaches the native tree", async ({
    nav,
  }) => {
    // The native read puts a frame's content under its html-iframe row, so the
    // frame changing is the page changing.
    const page = await nav.showNative("pick-mode.html");
    await followPageChanges(nav.panel);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const added = await findRow(nav.panel, "Added inside the frame");
    await expect(added).toHaveCount(0);

    await addButton(frame, "Added inside the frame");
    await expect(added).toBeVisible({ timeout: READ_WINDOW_MS });
    expect(await autoReads(nav)).toBe(1);
  });

  test("a hidden frame's changes don't prompt a read", async ({ nav }) => {
    // An animating ad in a hidden frame would otherwise keep Chrome's
    // debugging bar up, for content the native tree doesn't show.
    const page = await nav.showNative("pick-mode.html");
    await followPageChanges(nav.panel);
    // Hiding it is a change to the top frame, which is read.
    await page.evaluate(() => {
      document.getElementById("child")!.style.display = "none";
    });
    await expect
      .poll(() => autoReads(nav), { timeout: READ_WINDOW_MS })
      .toBe(1);

    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await addButton(frame, "Added while hidden");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(1);

    // The top frame's own change still is.
    await addButton(page, "Added to the top frame");
    await expect
      .poll(() => autoReads(nav), { timeout: READ_WINDOW_MS })
      .toBe(2);
  });

  test("a page that never goes quiet is still read, and backs off", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-panel.html");
    await followPageChanges(nav.panel);
    // A ticking clock: a change every 400 ms, closer together than the quiet
    // period, for as long as the test runs.
    await page.evaluate(() => {
      const clock = document.createElement("p");
      document.body.append(clock);
      let n = 0;
      setInterval(() => {
        clock.textContent = `tick ${++n}`;
      }, 400);
    });
    await addButton(page, "Added while ticking");
    await expect(await findRow(nav.panel, "Added while ticking")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });

    // A navigation starts the back-off over: the new page is read at once,
    // not after the gap the ticking page built up.
    await expect
      .poll(() => autoReads(nav), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(4);
    await page.goto(new URL("/accordion.html", page.url()).href);
    await expect(
      nav.panel.getByRole("treeitem", { name: /^heading H1 "Accordion"/ }),
    ).toBeVisible({ timeout: READ_WINDOW_MS });
  });

  test("a tab switch disarms it: the new tab's changes wait for Refresh", async ({
    nav,
  }) => {
    await nav.showNative("native-panel.html");
    await followPageChanges(nav.panel);

    const second = await nav.open("tree-view.html");
    await second.page.bringToFront();
    await expect
      .poll(() => nav.panel.locator(".sn-node").count(), { timeout: 5_000 })
      .toBe(0);

    // The change signal arrives, but no read on this tab has succeeded yet,
    // so nothing attaches to it.
    await addButton(second.page, "Added on the second tab");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await nav.panel.locator(".sn-node").count()).toBe(0);
    expect(await autoReads(nav)).toBe(0);

    // Refresh reads it, and arms auto-refresh on this tab from then on.
    await nav.panel
      .getByRole("button", { name: "Refresh native tree" })
      .click();
    await expect(
      await findRow(nav.panel, "Added on the second tab"),
    ).toBeVisible({ timeout: 20_000 });
    await addButton(second.page, "Added after Refresh");
    await expect(await findRow(nav.panel, "Added after Refresh")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
  });

  test("a reveal goes out during an automatic read", async ({ nav }) => {
    // An automatic read doesn't change the ids a reveal names, so it doesn't
    // hold one back the way a read the user started does.
    const page = await nav.showNative("native-panel.html");
    await followPageChanges(nav.panel);
    await nav.setNativeReads("delay:3000");
    await addButton(page, "Added later");
    await expect
      .poll(() => autoReads(nav), { timeout: READ_WINDOW_MS })
      .toBe(1);

    // The read is in flight for 3 s from here.
    await nav.panel
      .getByRole("treeitem", { name: /^heading H1 "Native panel fixture"/ })
      .click();
    await expect
      .poll(
        async () =>
          (await nav.nativeActs()).filter((a) => a.action === "reveal").length,
        { timeout: 2_000 },
      )
      .toBe(1);
  });

  test("a failed automatic read pauses it, keeps the tree, and Refresh resumes it", async ({
    nav,
  }) => {
    const page = await nav.showNative("native-panel.html");
    await followPageChanges(nav.panel);

    // Fail every automatic read as the user's Cancel on Chrome's debugging
    // bar does. A read the user asked for goes through untouched.
    await nav.panel.evaluate(() => {
      const w = window as typeof window & { __failAutoReads?: boolean };
      w.__failAutoReads = true;
      const real = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = ((message: unknown, ...rest: unknown[]) => {
        const m = message as { type?: unknown; auto?: unknown } | null;
        if (m?.type === "NATIVE_READ" && m.auto === true && w.__failAutoReads) {
          return Promise.resolve({ ok: false, error: "cancelled-by-user" });
        }
        return (
          real as (message: unknown, ...rest: unknown[]) => Promise<unknown>
        )(message, ...rest);
      }) as typeof chrome.runtime.sendMessage;
    });
    const status = nav.panel.locator(".sn-page-url[aria-live]");
    const rows = () => nav.panel.locator(".sn-node").count();

    await addButton(page, "First change");
    await expect(status).toContainText(
      "auto-refresh paused — you cancelled Chrome's debugging bar",
      { timeout: READ_WINDOW_MS },
    );
    await expect(status).toContainText("Refresh to resume");
    const reads = await autoReads(nav);
    // The tree it had stays up.
    expect(await rows()).toBeGreaterThan(0);

    // Paused: a later change doesn't try again.
    await addButton(page, "Second change");
    await nav.panel.waitForTimeout(READ_WINDOW_MS);
    expect(await autoReads(nav)).toBe(reads);

    // Refresh reads both changes and arms it again.
    await nav.panel.evaluate(() => {
      (
        window as typeof window & { __failAutoReads?: boolean }
      ).__failAutoReads = false;
    });
    await nav.panel
      .getByRole("button", { name: "Refresh native tree" })
      .click();
    await expect(status).toContainText(/^\d+ nodes$/);
    await expect(await findRow(nav.panel, "Second change")).toBeVisible();
    await addButton(page, "Third change");
    await expect(await findRow(nav.panel, "Third change")).toBeVisible({
      timeout: READ_WINDOW_MS,
    });
    expect(await autoReads(nav)).toBeGreaterThan(reads);
  });
});
