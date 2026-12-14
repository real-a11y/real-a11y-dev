import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { describe, it, expect, afterEach } from "vitest";

import {
  fitPanel,
  maxPanelSize,
  movePanelBy,
  nextCorner,
  resizePanelBy,
} from "./panel-geometry.js";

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
  panelTitle?: string;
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

async function mountFrame(
  props: Parameters<typeof App>[0] = {},
  { strict = false } = {},
) {
  render(
    strict ? (
      <StrictMode>
        <App {...props} />
      </StrictMode>
    ) : (
      <App {...props} />
    ),
  );
  return waitFor(
    () => {
      const el = document.querySelector<HTMLElement>(
        '[role="complementary"][data-real-a11y-panel]',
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
        frame.querySelector<HTMLElement>('[aria-label="Panel contents"]')!,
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

describe("the floating panel's own controls", () => {
  const button = (frame: HTMLElement, name: string) =>
    frame.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;

  it("moves from the keyboard on the Move button, and back on Home", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const move = button(frame, "Move panel");
    expect(move.tagName).toBe("BUTTON");

    act(() => {
      fireEvent.keyDown(move, { key: "ArrowLeft" });
      fireEvent.keyDown(move, { key: "ArrowUp", shiftKey: true });
    });
    expect(box(frame)).toEqual({
      width: "380px",
      height: "420px",
      right: "26px",
      bottom: "66px",
    });

    // A modifier other than Shift is left to the browser and the screen reader.
    act(() => {
      fireEvent.keyDown(move, { key: "ArrowLeft", altKey: true });
    });
    expect(frame.style.right).toBe("26px");

    act(() => {
      fireEvent.keyDown(move, { key: "Home" });
    });
    expect(box(frame)).toMatchObject({ right: "16px", bottom: "16px" });
  });

  it("resizes from the keyboard on the Resize button, and back on Home", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const resize = button(frame, "Resize panel");

    // The top-left corner follows the arrow: left and up grow the panel.
    act(() => {
      fireEvent.keyDown(resize, { key: "ArrowLeft", shiftKey: true });
      fireEvent.keyDown(resize, { key: "ArrowDown" });
    });
    expect(box(frame)).toEqual({
      width: "430px",
      height: "410px",
      right: "16px",
      bottom: "16px",
    });

    act(() => {
      fireEvent.keyDown(resize, { key: "Home" });
    });
    expect(box(frame)).toMatchObject({ width: "380px", height: "420px" });
  });

  it("moves to the next corner, and steps through sizes, on a click", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();

    act(() => {
      fireEvent.click(button(frame, "Move panel"));
    });
    // Bottom left: 1280 - 380 - 16.
    expect(box(frame)).toMatchObject({ right: "884px", bottom: "16px" });
    act(() => {
      fireEvent.click(button(frame, "Move panel"));
    });
    expect(box(frame)).toMatchObject({ right: "884px", bottom: "364px" });

    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    // The largest that fits, slid back on screen from the top-left corner.
    expect(box(frame)).toEqual({
      width: "1248px",
      height: "768px",
      right: "32px",
      bottom: "32px",
    });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "260px", height: "210px" });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "380px", height: "420px" });
  });

  it("drags with pointer events, so touch and pen move it too", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const titleBar = frame.querySelector<HTMLElement>(
      '[style*="cursor: move"]',
    )!;
    expect(titleBar.style.touchAction).toBe("none");
    frame.getBoundingClientRect = () =>
      ({ width: 380, height: 420, right: 1264, bottom: 784 }) as DOMRect;

    act(() => {
      fireEvent.pointerDown(titleBar, {
        button: 0,
        clientX: 900,
        clientY: 400,
      });
      fireEvent.pointerMove(document, { clientX: 700, clientY: 280 });
      fireEvent.pointerUp(document);
    });
    expect(box(frame)).toMatchObject({ right: "216px", bottom: "136px" });
  });

  it("follows one pointer: a second finger neither joins nor ends the drag", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const titleBar = frame.querySelector<HTMLElement>(
      '[style*="cursor: move"]',
    )!;
    const topEdge = frame.querySelector<HTMLElement>('[style*="n-resize"]')!;
    frame.getBoundingClientRect = () =>
      ({ width: 380, height: 420, right: 1264, bottom: 784 }) as DOMRect;

    act(() => {
      fireEvent.pointerDown(titleBar, {
        button: 0,
        pointerId: 1,
        clientX: 900,
        clientY: 400,
      });
      fireEvent.pointerDown(topEdge, { button: 0, pointerId: 2 });
      fireEvent.pointerMove(document, { pointerId: 2, clientX: 0, clientY: 0 });
      fireEvent.pointerUp(document, { pointerId: 2 });
      fireEvent.pointerMove(document, {
        pointerId: 1,
        clientX: 800,
        clientY: 350,
      });
    });
    expect(box(frame)).toEqual({
      width: "380px",
      height: "420px",
      right: "116px",
      bottom: "66px",
    });
    act(() => {
      fireEvent.pointerUp(document, { pointerId: 1 });
      fireEvent.pointerMove(document, { pointerId: 1, clientX: 0 });
    });
    expect(frame.style.right).toBe("116px");
  });

  it("leaves focus where it was when a drag starts", async () => {
    const frame = await mountFrame();
    const titleBar = frame.querySelector<HTMLElement>(
      '[style*="cursor: move"]',
    )!;
    expect(fireEvent.mouseDown(titleBar)).toBe(false);
    expect(fireEvent.mouseDown(button(frame, "Move panel"))).toBe(true);
  });

  it("restores the starting size on Home wherever the panel is", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const resize = button(frame, "Resize panel");
    act(() => {
      for (let i = 0; i < 3; i++) {
        fireEvent.keyDown(resize, { key: "ArrowRight", shiftKey: true });
      }
      fireEvent.keyDown(button(frame, "Move panel"), {
        key: "ArrowLeft",
        shiftKey: true,
      });
    });
    for (let i = 0; i < 25; i++) {
      act(() => {
        fireEvent.keyDown(button(frame, "Move panel"), {
          key: "ArrowLeft",
          shiftKey: true,
        });
      });
    }
    // At the left edge, 260px wide.
    expect(box(frame)).toMatchObject({ width: "260px", right: "1020px" });
    act(() => {
      fireEvent.keyDown(resize, { key: "Home" });
    });
    expect(box(frame)).toEqual({
      width: "380px",
      height: "420px",
      right: "900px",
      bottom: "16px",
    });
  });

  it("keeps the chosen width while a key resizes the height", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    act(() => {
      setViewport(320, 800);
      window.dispatchEvent(new Event("resize"));
    });
    expect(frame.style.width).toBe("288px");
    act(() => {
      fireEvent.keyDown(button(frame, "Resize panel"), { key: "ArrowDown" });
    });
    act(() => {
      setViewport(1280, 800);
      window.dispatchEvent(new Event("resize"));
    });
    expect(box(frame)).toMatchObject({ width: "380px", height: "410px" });
  });

  it("skips a size that looks like the one drawn", async () => {
    setViewport(600, 500);
    const frame = await mountFrame({ panelWidth: 1000, panelHeight: 1000 });
    expect(box(frame)).toMatchObject({ width: "568px", height: "468px" });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "260px", height: "468px" });
  });

  it("holds the drawn right edge when a key shrinks a panel a preset slid", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    act(() => {
      fireEvent.click(button(frame, "Move panel"));
    });
    act(() => {
      fireEvent.click(button(frame, "Move panel"));
    });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "1248px", right: "32px" });
    act(() => {
      fireEvent.keyDown(button(frame, "Resize panel"), { key: "ArrowRight" });
    });
    // The top-left corner moved right; the right edge stayed put.
    expect(box(frame)).toMatchObject({ width: "1238px", right: "32px" });
  });

  it("keeps the chosen place when a key can't grow the panel", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    act(() => {
      fireEvent.click(button(frame, "Move panel"));
    });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "1248px", right: "32px" });
    const resize = button(frame, "Resize panel");
    act(() => {
      fireEvent.keyDown(resize, { key: "ArrowLeft" });
    });
    act(() => {
      fireEvent.keyDown(resize, { key: "Home" });
    });
    // Back at the bottom-left corner it was moved to: 1280 - 16 - 380.
    expect(box(frame)).toMatchObject({ width: "380px", right: "884px" });
  });

  it("takes one step per Resize click under Strict Mode", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame({}, { strict: true });
    act(() => {
      fireEvent.keyDown(button(frame, "Resize panel"), { key: "ArrowDown" });
    });
    act(() => {
      fireEvent.click(button(frame, "Resize panel"));
    });
    expect(box(frame)).toMatchObject({ width: "1248px", height: "768px" });
  });

  it("never shrinks an open panel by key to its title bar alone", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    for (let i = 0; i < 20; i++) {
      act(() => {
        fireEvent.keyDown(button(frame, "Resize panel"), {
          key: "ArrowDown",
          shiftKey: true,
        });
      });
    }
    expect(frame.style.height).toBe("122px");
    const toggle = button(frame, "Panel contents");
    act(() => {
      fireEvent.click(toggle);
    });
    act(() => {
      fireEvent.click(toggle);
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(frame.style.height).toBe("122px");
  });

  it("keeps one name on the collapse button and reports its state", async () => {
    setViewport(1280, 800);
    const frame = await mountFrame();
    const toggle = button(frame, "Panel contents");
    const content = document.getElementById(
      toggle.getAttribute("aria-controls")!,
    );
    expect(content).not.toBeNull();
    expect(frame.contains(content)).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    act(() => {
      fireEvent.click(toggle);
    });
    expect(toggle.getAttribute("aria-label")).toBe("Panel contents");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(content!.style.display).toBe("none");
  });

  it("draws every control at least 24 x 24 px (WCAG 2.5.8)", async () => {
    const frame = await mountFrame();
    for (const b of frame.querySelectorAll<HTMLElement>("button")) {
      expect(b.style.width).toBe("24px");
      expect(b.style.height).toBe("24px");
    }
  });

  it("names its landmark by the title it shows", async () => {
    const frame = await mountFrame({ panelTitle: "Accessibility tree" });
    expect(frame.hasAttribute("aria-label")).toBe(false);
    const title = document.getElementById(
      frame.getAttribute("aria-labelledby")!,
    );
    expect(title?.textContent).toBe("Accessibility tree");
  });
});

describe("moving and resizing by steps", () => {
  const viewport = { vw: 1280, vh: 800 };
  const shown = {
    w: 380,
    h: 420,
    right: 16,
    bottom: 16,
    collapsed: false,
    savedH: 420,
  };

  it("keeps a moved panel wholly on screen", () => {
    expect(movePanelBy(shown, viewport, 100, 100)).toMatchObject({
      right: 0,
      bottom: 0,
    });
    expect(movePanelBy(shown, viewport, -5000, -5000)).toMatchObject({
      right: 900,
      bottom: 380,
    });
  });

  it("grows no further than the viewport's edge, and keeps a collapsed height", () => {
    const grown = resizePanelBy(shown, viewport, 16, { w: 5000, h: 5000 });
    expect(grown).toMatchObject({ w: 1248, h: 768, savedH: 768 });
    expect(
      resizePanelBy(shown, viewport, 16, { w: -5000, h: -5000 }),
    ).toMatchObject({
      w: 260,
      // An open panel keeps room for some tree: 80px under the title bar.
      h: 122,
    });
    const collapsed = { ...shown, h: 42, collapsed: true };
    expect(
      resizePanelBy(collapsed, viewport, 16, { w: 10, h: 100 }),
    ).toMatchObject({
      w: 390,
      h: 42,
      savedH: 420,
    });
  });

  it("goes round the corners from the one nearest", () => {
    const corners = [];
    let at = shown;
    for (let i = 0; i < 4; i++) {
      at = nextCorner(at, viewport, 16);
      corners.push([at.right, at.bottom]);
    }
    expect(corners).toEqual([
      [884, 16],
      [884, 364],
      [16, 364],
      [16, 16],
    ]);
  });

  it("visits each spot once where the panel spans the viewport one way", () => {
    // 343px wide in a 375px viewport: both bottom corners are one spot.
    const wide = { ...shown, w: 343 };
    const narrow = { vw: 375, vh: 700 };
    const first = nextCorner(wide, narrow, 16);
    expect([first.right, first.bottom]).toEqual([16, 264]);
    const second = nextCorner(first, narrow, 16);
    expect([second.right, second.bottom]).toEqual([16, 16]);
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
