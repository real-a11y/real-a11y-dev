// Where `attach()`'s default, the native tree, can't run: what it refuses, and
// when. CI's e2e suite runs Chromium alone, so the other engines are stood in
// for here by the part of Playwright's API the adapter reads. Everything the
// handle does in Chromium is `e2e/playwright.test.ts`'s.

import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  count: 0,
  error: undefined as Error | undefined,
}));

vi.mock("@real-a11y-dev/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@real-a11y-dev/browser")>()),
  nativeTree: vi.fn(async () => {
    reads.count++;
    if (reads.error) throw reads.error;
    throw new Error("no tree in a unit test");
  }),
}));

const { attach } = await import("./playwright.js");

/** Answers every check the DOM path makes with `true`. Typed to resolve
 *  `never` so it stands in for Playwright's generic `evaluate<R>`. */
const evaluateTrue = () => vi.fn(async (): Promise<never> => true as never);

/** A `Page` as Playwright gives one in `engine`, or in a persistent context,
 *  whose `browser()` is `null`. */
function pageIn(engine: string | null) {
  return {
    context: () => ({
      browser: () =>
        engine === null
          ? null
          : { browserType: () => ({ name: () => engine }) },
    }),
    addInitScript: vi.fn(async () => undefined),
    evaluate: evaluateTrue(),
  };
}

/** Playwright's own refusal, as its server words it outside Chromium. */
const CDP_REFUSAL = new Error(
  "browserContext.newCDPSession: CDP session is only available in Chromium",
);

beforeEach(() => {
  reads.count = 0;
  reads.error = undefined;
});

describe("attach() where the native tree can't be read", () => {
  it.each(["firefox", "webkit"])(
    'refuses in %s, by default and when asked, and names { tree: "dom" }',
    async (engine) => {
      const page = pageIn(engine);
      const refusal =
        "@real-a11y-dev/testing/playwright: the native tree, attach()'s default, is Chromium's own accessibility tree, read from a Page over a CDP session, " +
        `which Playwright opens only in Chromium, and this page runs in ${engine}. ` +
        'Pass { tree: "dom" } to read the tree this package builds in the page, which works in every browser.';
      await expect(attach(page)).rejects.toThrow(refusal);
      await expect(attach(page, { tree: "native" })).rejects.toThrow(refusal);
      // Refused before anything is read or injected.
      expect(reads.count).toBe(0);
      expect(page.evaluate).not.toHaveBeenCalled();
    },
  );

  it("reads the DOM tree there when asked for it", async () => {
    const page = pageIn("firefox");
    const sn = await attach(page, { tree: "dom" });
    expect(typeof sn.treeSnapshot).toBe("function");
    expect(page.addInitScript).toHaveBeenCalledOnce();
  });

  it("refuses a Frame, which has no context to open a CDP session on", async () => {
    const frame = { evaluate: evaluateTrue() };
    await expect(attach(frame)).rejects.toThrow(
      /, and this target has no context\(\) to open one on, as a Frame hasn't\. Attach to its page instead: the page's tree holds each frame's document under the frame's html-iframe row\. Or pass \{ tree: "dom" \} to read this frame's document alone\.$/,
    );
    expect(frame.evaluate).not.toHaveBeenCalled();
  });

  it("attaches in Chromium without reading, and reads on each call", async () => {
    const sn = await attach(pageIn("chromium"));
    expect(reads.count).toBe(0);
    await expect(sn.outlineSnapshot()).rejects.toThrow("no tree");
    expect(reads.count).toBe(1);
  });

  it("in a persistent context, which names no browser, refuses at the first read", async () => {
    reads.error = CDP_REFUSAL;
    const sn = await attach(pageIn(null));
    const error = await sn.treeSnapshot().then(
      () => undefined,
      (e: Error) => e,
    );
    expect(error?.message).toMatch(
      /which Playwright opens only in Chromium, and this page runs in another browser\. Pass \{ tree: "dom" \}/,
    );
    expect(error?.cause).toBe(CDP_REFUSAL);
  });

  it("passes any other read failure through as it is", async () => {
    const failure = new Error(
      "Target page, context or browser has been closed",
    );
    reads.error = failure;
    const sn = await attach(pageIn(null));
    await expect(sn.assertHeadingOrder()).rejects.toBe(failure);
  });
});

describe("attach()'s tree option", () => {
  it.each([["Native"], ["chromium"], [1], [false]])(
    "refuses %j, which names neither tree",
    async (tree) => {
      await expect(
        attach(pageIn("chromium"), { tree: tree as "native" }),
      ).rejects.toThrow(
        new TypeError(
          `@real-a11y-dev/testing/playwright: tree must be "native" or "dom" (received ${typeof tree === "string" ? `"${tree}"` : String(tree)}).`,
        ),
      );
    },
  );
});
