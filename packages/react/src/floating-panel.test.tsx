import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useRef } from "react";
import { describe, it, expect, afterEach } from "vitest";

import { fitPanel, maxPanelSize } from "./panel-geometry.js";

import { SemanticNavigator } from "./index.js";

// jsdom lays nothing out, so the panel's viewport is window.innerWidth and
// innerHeight (the root's client size reads 0). The frame's inline style is
// what Chromium draws: `box-sizing: border-box`, so width is the drawn width.

const original = { w: window.innerWidth, h: window.innerHeight };

function setViewport(w: number, h: number) {
  Object.defineProperty(window, "innerWidth", {
    value: w,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: h,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
});

function App(props: {
  panelWidth?: number;
  panelHeight?: number;
  panelGap?: number;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={rootRef}>
        <button>Go</button>
      </div>
      <SemanticNavigator root={rootRef} floating {...props} />
    </>
  );
}

async function mountFrame(props: Parameters<typeof App>[0] = {}) {
  render(<App {...props} />);
  return waitFor(
    () => {
      const el = document.querySelector<HTMLElement>(
        '[aria-label="Semantic Navigator panel"]',
      );
      expect(el).not.toBeNull();
      return el!;
    },
    { timeout: 3000 },
  );
}

const box = (frame: HTMLElement) => ({
  width: frame.style.width,
  height: frame.style.height,
  right: frame.style.right,
  bottom: frame.style.bottom,
});

describe("the floating panel fits the viewport", () => {
  it("starts no wider or taller than the viewport less its gaps", async () => {
    setViewport(375, 700);
    const frame = await mountFrame();
    expect(frame.style.boxSizing).toBe("border-box");
    // 375 - 2 * 16: the left edge, and its resize handle, stay on screen.
    expect(box(frame)).toEqual({
      width: "343px",
      height: "420px",
      right: "16px",
      bottom: "16px",
    });
  });

  it("keeps the props' size where it fits", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    expect(box(frame)).toEqual({
      width: "380px",
      height: "420px",
      right: "16px",
      bottom: "16px",
    });
  });

  it("refits when the window shrinks, and grows back when it grows", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();

    act(() => {
      setViewport(320, 400);
      window.dispatchEvent(new Event("resize"));
    });
    // The title bar used to leave the top of a window shorter than the panel.
    expect(box(frame)).toEqual({
      width: "288px",
      height: "368px",
      right: "16px",
      bottom: "16px",
    });

    act(() => {
      setViewport(1280, 800);
      window.dispatchEvent(new Event("resize"));
    });
    expect(box(frame)).toEqual({
      width: "380px",
      height: "420px",
      right: "16px",
      bottom: "16px",
    });
  });

  it("expands from collapsed no taller than the viewport", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame({ panelHeight: 700 });
    const toggle = () =>
      fireEvent.click(
        frame.querySelector<HTMLElement>(
          '[aria-label="Collapse panel"], [aria-label="Expand panel"]',
        )!,
      );

    act(toggle);
    // The title bar and the frame's two 1px borders.
    expect(frame.style.height).toBe("42px");

    act(() => {
      setViewport(1280, 500);
      window.dispatchEvent(new Event("resize"));
    });
    act(toggle);
    expect(frame.style.height).toBe("468px");
  });
});

describe("fitPanel", () => {
  const panel = {
    w: 380,
    h: 420,
    right: 16,
    bottom: 16,
    collapsed: false,
    savedH: 420,
  };

  it("narrows the gap before the 260px minimum, and the minimum last", () => {
    // 280 - 2 * 16 is 248: the gap gives way to 10 so the panel keeps 260.
    expect(fitPanel(panel, { vw: 280, vh: 700 }, 16).w).toBe(260);
    // A gap too large for the viewport doesn't squeeze the panel to nothing.
    expect(fitPanel(panel, { vw: 375, vh: 700 }, 200).w).toBe(260);
    // Narrower than the minimum itself: the whole viewport, and no wider.
    expect(fitPanel(panel, { vw: 240, vh: 700 }, 16).w).toBe(240);
    expect(maxPanelSize({ vw: 375, vh: 700 }, 16)).toEqual({
      maxW: 343,
      maxH: 668,
    });
    expect(fitPanel({ ...panel, w: 100 }, { vw: 1280, vh: 800 }, 16).w).toBe(
      260,
    );
  });

  it("keeps a moved panel's left and top edges on screen", () => {
    const moved = { ...panel, right: 2000, bottom: 2000 };
    const fitted = fitPanel(moved, { vw: 1280, vh: 800 }, 16);
    expect(fitted.right).toBe(1280 - 380);
    expect(fitted.bottom).toBe(800 - 420);
    expect(
      fitPanel({ ...panel, right: -50 }, { vw: 1280, vh: 800 }, 16).right,
    ).toBe(0);
  });

  it("never draws a panel shorter than its title bar while it fits", () => {
    const fitted = fitPanel(panel, { vw: 1280, vh: 50 }, 16);
    expect(fitted.h).toBe(42);
    expect(fitted.bottom).toBe(8);
  });

  it("leaves the chosen size and the rest of the state as they were", () => {
    const chosen = { ...panel, savedH: 500 };
    const fitted = fitPanel(chosen, { vw: 320, vh: 400 }, 16);
    expect(fitted).toEqual({ ...chosen, w: 288, h: 368 });
    expect(chosen).toEqual({ ...panel, savedH: 500 });
  });
});
