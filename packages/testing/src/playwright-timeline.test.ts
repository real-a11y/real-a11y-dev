// The Node side of the Playwright handle's `recordTimeline`: what it asks
// `startPageTimeline` for, and how it boxes each way a recording can end.
// The recorder itself, in Chromium, is `e2e/playwright-timeline.test.ts`'s.

import type { PageTimelineResult } from "@real-a11y-dev/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({
  started: [] as unknown[],
  result: undefined as PageTimelineResult | undefined,
  stops: 0,
  stopError: undefined as Error | undefined,
}));

vi.mock("@real-a11y-dev/browser", () => ({
  startPageTimeline: vi.fn(async (_page: unknown, options: unknown) => {
    browser.started.push(options);
    return {
      events: () => [],
      ended: () => null,
      stop: async () => {
        browser.stops++;
        if (browser.stopError) throw browser.stopError;
        return browser.result!;
      },
    };
  }),
}));

const { recordPageTimeline } = await import("./playwright-timeline.js");

const page = { context: () => ({}) };
const FOCUS = {
  kind: "focus",
  hidden: false,
  stop: {
    role: "button",
    name: "Save 42",
    description: "",
    states: {},
    properties: {},
    isExposedToAT: true,
  },
} as const;

beforeEach(() => {
  browser.started = [];
  browser.stops = 0;
  browser.stopError = undefined;
  browser.result = { events: [FOCUS], end: "stopped", truncated: false };
});

describe("recordPageTimeline", () => {
  it("passes the root, the switches and redactInput to the page's recorder", async () => {
    await recordPageTimeline(page, "main", { announcements: false }, true);
    expect(browser.started).toEqual([
      {
        root: "main",
        focus: undefined,
        announcements: false,
        // Left for the page's recorder, which records them by default.
        interactions: undefined,
        redactInput: true,
        maxEvents: 10_000,
      },
    ]);
  });

  it("boxes the lines with the caller's redact patterns, once", async () => {
    const timeline = await recordPageTimeline(
      page,
      "body",
      { redact: [/\d+/g] },
      false,
    );
    const box = await timeline.stop();
    expect(box.text).toBe(`focus     button "Save [REDACTED]"`);
    expect(await timeline.stop()).toBe(box);
    expect(browser.stops).toBe(1);
  });

  it.each([
    [
      "navigated",
      "(a navigation ended the recording; the lines above came before it)",
    ],
    ["closed", "(the page closed or crashed, which ended the recording)"],
    [
      "detached",
      "(the page removed or replaced the recorded root (main) without a navigation, which ended the recording; the lines above came before it)",
    ],
  ] as const)("ends a recording the page %s with a note", async (end, note) => {
    browser.result = {
      events: [FOCUS],
      end,
      url: "http://x.test/",
      truncated: false,
    };
    const timeline = await recordPageTimeline(page, "main", {}, false);
    expect((await timeline.stop()).text).toBe(
      `focus     button "Save 42"\n${note}`,
    );
  });

  it("says when it dropped events past the cap", async () => {
    browser.result = { events: [], end: "stopped", truncated: true };
    const timeline = await recordPageTimeline(page, "body", {}, false);
    expect((await timeline.stop()).text).toBe(
      "(nothing recorded)\n(the recording kept its first 10000 events and dropped the rest)",
    );
  });

  it("names itself when stopping fails, keeping Playwright's detail in the cause", async () => {
    const err = new Error(
      "page.evaluate: Error: Protocol error (Runtime.evaluate): boom\nCall log: x",
    );
    browser.stopError = err;
    const timeline = await recordPageTimeline(page, "body", {}, false);
    const failed = (await timeline.stop().catch((e: unknown) => e)) as Error;
    expect(failed.message).toBe(
      "@real-a11y-dev/testing/playwright: recordTimeline: Protocol error (Runtime.evaluate): boom",
    );
    expect(failed.cause).toBe(err);
  });

  it("strips only the prefix Playwright adds", async () => {
    browser.stopError = new Error("Protocol error: no target");
    const timeline = await recordPageTimeline(page, "body", {}, false);
    await expect(timeline.stop()).rejects.toThrow(
      /^@real-a11y-dev\/testing\/playwright: recordTimeline: Protocol error: no target$/,
    );
  });

  it("refuses before touching the page: a non-selector root, nothing to record, a Frame", async () => {
    await expect(
      recordPageTimeline(page, {} as unknown as string, {}, false),
    ).rejects.toThrow(/the root must be a CSS selector string/);
    await expect(
      recordPageTimeline(
        page,
        "body",
        { focus: false, announcements: false, interactions: false },
        false,
      ),
    ).rejects.toThrow(/records nothing/);
    await expect(
      recordPageTimeline({ evaluate: () => {} }, "body", {}, false),
    ).rejects.toThrow(/attached to a Frame/);
    expect(browser.started).toEqual([]);
  });
});
