import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EVENTS, type TimelinePayload } from "./constants.js";

// The manager channel, and the ResizeObserver the panel reads its own
// visibility from, as in-memory stand-ins.
const sb = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  const listeners = new Map<string, Set<Listener>>();
  return {
    /** Every event put on the channel, from either side, in order. */
    emitted: [] as string[],
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
    channel: {
      on(event: string, cb: Listener) {
        const set = listeners.get(event) ?? new Set();
        set.add(cb);
        listeners.set(event, set);
      },
      off(event: string, cb: Listener) {
        listeners.get(event)?.delete(cb);
      },
      emit(event: string, ...args: unknown[]) {
        sb.emitted.push(event);
        for (const cb of listeners.get(event) ?? []) cb(...args);
      },
    },
  };
});

vi.mock("storybook/manager-api", () => ({
  addons: { getChannel: () => sb.channel },
}));

const { TimelinePanel, STATUS_TEXT } = await import("./timeline-panel.js");

const observers = new Set<{ cb: ResizeObserverCallback }>();
class FakeResizeObserver {
  constructor(public cb: ResizeObserverCallback) {}
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}

/** Storybook laying the panel out at `width` × `height` (0 when it hides it). */
async function resize(width: number, height: number) {
  await act(async () => {
    for (const o of [...observers]) {
      o.cb(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        o as unknown as ResizeObserver,
      );
    }
  });
}

async function fromPreview(payload: TimelinePayload) {
  await act(async () => sb.channel.emit(EVENTS.TIMELINE_UPDATED, payload));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  sb.emitted.length = 0;
  observers.clear();
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<TimelinePanel />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const status = () => host.querySelector('[role="status"]')?.textContent;
const items = () =>
  [...host.querySelectorAll("ol[aria-label='Timeline'] > li")].map((li) => [
    li.getAttribute("data-kind"),
    li.textContent,
  ]);

describe("TimelinePanel", () => {
  it("asks for the timeline only while it can be seen", async () => {
    expect(sb.emitted).toEqual([]);
    await resize(600, 300);
    expect(sb.emitted).toEqual([EVENTS.REQUEST_TIMELINE]);
    await resize(0, 0);
    expect(sb.emitted).toEqual([EVENTS.REQUEST_TIMELINE, EVENTS.STOP_TIMELINE]);
    expect(sb.listenerCount(EVENTS.TIMELINE_UPDATED)).toBe(0);
  });

  it("asks again when the preview reloads", async () => {
    await resize(600, 300);
    await act(async () => sb.channel.emit(EVENTS.PREVIEW_READY));
    expect(
      sb.emitted.filter((e) => e === EVENTS.REQUEST_TIMELINE),
    ).toHaveLength(2);
  });

  it("is a named region the keyboard can scroll, holding a list", async () => {
    await resize(600, 300);
    await fromPreview({
      storyId: "a",
      status: "played",
      lines: ['focus     button "Save"'],
    });
    const region = host.querySelector('[role="region"]');
    expect(region?.getAttribute("aria-label")).toBe("Play function timeline");
    expect(region?.getAttribute("tabindex")).toBe("0");
    // WebKit drops a markerless list's semantics without the role.
    expect(region?.querySelector("ol")?.getAttribute("role")).toBe("list");
  });

  it("says no play function has run before one has", async () => {
    await resize(600, 300);
    expect(status()).toBe(STATUS_TEXT.idle);
    expect(items()).toEqual([]);
  });

  it("lists the lines, one item each, with their kind", async () => {
    await resize(600, 300);
    await fromPreview({
      storyId: "form--default",
      status: "played",
      lines: ['focus     button "Save"', 'announce  status "Saved"'],
    });
    expect(status()).toBe(STATUS_TEXT.played);
    expect(items()).toEqual([
      ["focus", 'focus button "Save"'],
      ["announce", 'announce status "Saved"'],
    ]);
  });

  it("says how a play function ended", async () => {
    await resize(600, 300);
    await fromPreview({ storyId: "a", status: "errored", lines: [] });
    expect(status()).toBe(STATUS_TEXT.errored);
    expect(host.textContent).toContain("(nothing recorded)");
    await fromPreview({ storyId: "a", status: "recording", lines: [] });
    expect(status()).toBe(STATUS_TEXT.recording);
    expect(host.textContent).not.toContain("(nothing recorded)");
  });
});
