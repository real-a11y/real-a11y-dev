// The floating panel's title-bar buttons: Move, Resize and the collapse
// toggle. WCAG 2.1.1 wants a keyboard path and 2.5.7 a single-pointer one, so
// Move and Resize take arrow keys, and step through corners and sizes on a
// click. Each is 24 x 24 px, WCAG 2.5.8's minimum target.

import { useRef, type Dispatch, type SetStateAction } from "react";

import {
  KEY_STEP,
  KEY_STEP_LARGE,
  fitPanel,
  movePanelBy,
  nextCorner,
  panelSizePresets,
  readViewport,
  resizePanelBy,
  type PanelState,
  type Viewport,
} from "./panel-geometry.js";

// The arrow a key names, as a unit step: x grows rightward, y downward.
const ARROWS: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const CONTROL_SIZE = 24; // px, each way

const MOVE_HINT =
  "Arrow keys move the panel, farther with Shift; Home puts it back. Click to send it to the next corner.";
const RESIZE_HINT =
  "Arrow keys move its top-left corner, farther with Shift; Home restores the size. Click for the next size.";

type Step = (shown: PanelState, viewport: Viewport) => PanelState;

/**
 * Reads a key on the Move or Resize button as an arrow step, Shift for the
 * larger one, or Home. Any other key, or one held with Alt, Control or Meta,
 * is left to the browser and the screen reader.
 */
function readKey(
  e: React.KeyboardEvent,
): { home: true } | { dx: number; dy: number } | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === "Home") return { home: true };
  const arrow = ARROWS[e.key];
  if (!arrow) return null;
  const px = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
  return { dx: arrow[0] * px, dy: arrow[1] * px };
}

function usePanelSteps(
  setPanel: Dispatch<SetStateAction<PanelState>>,
  gap: number,
  initial: { w: number; h: number },
) {
  // Each step starts from where the panel is drawn at that moment, so two
  // presses React batches into one render still take two steps.
  const apply = (to: Step) =>
    setPanel((prev) => to(fitPanel(prev, readViewport(), gap), readViewport()));
  // Moving changes only where the panel is, not the size the user chose.
  const move = (to: Step) =>
    setPanel((prev) => {
      const { right, bottom } = to(
        fitPanel(prev, readViewport(), gap),
        readViewport(),
      );
      return { ...prev, right, bottom };
    });

  const preset = useRef(0);

  return {
    onMoveKey(e: React.KeyboardEvent) {
      const key = readKey(e);
      if (!key) return;
      e.preventDefault();
      move((shown, vp) =>
        "home" in key
          ? { ...shown, right: gap, bottom: gap }
          : movePanelBy(shown, vp, key.dx, key.dy),
      );
    },
    onResizeKey(e: React.KeyboardEvent) {
      const key = readKey(e);
      if (!key) return;
      e.preventDefault();
      // The top-left corner follows the arrow: left and up grow the panel.
      apply((shown, vp) =>
        resizePanelBy(
          shown,
          vp,
          gap,
          "home" in key
            ? { w: initial.w - shown.w, h: initial.h - shown.h }
            : { w: -key.dx, h: -key.dy },
        ),
      );
    },
    onMoveClick() {
      move((shown, vp) => nextCorner(shown, vp, gap));
    },
    onResizeClick() {
      const presets = panelSizePresets(initial, readViewport(), gap);
      preset.current = (preset.current + 1) % presets.length;
      const { w, h } = presets[preset.current] ?? initial;
      apply((shown) => ({ ...shown, w, h, savedH: h, collapsed: false }));
    },
  };
}

export interface PanelControlsProps {
  collapsed: boolean;
  onCollapse: () => void;
  /** The id of the content the collapse toggle shows and hides. */
  contentId: string;
  glyphColor: string;
  setPanel: Dispatch<SetStateAction<PanelState>>;
  gap: number;
  initial: { w: number; h: number };
}

export function PanelControls({
  collapsed,
  onCollapse,
  contentId,
  glyphColor,
  setPanel,
  gap,
  initial,
}: PanelControlsProps) {
  const steps = usePanelSteps(setPanel, gap, initial);
  const control: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: CONTROL_SIZE,
    height: CONTROL_SIZE,
    padding: 0,
    background: "none",
    border: "none",
    borderRadius: 4,
    color: glyphColor,
    fontSize: 12,
    lineHeight: 1,
    flexShrink: 0,
  };
  return (
    <>
      <button
        type="button"
        aria-label="Move panel"
        title={MOVE_HINT}
        onClick={steps.onMoveClick}
        onKeyDown={steps.onMoveKey}
        style={{ ...control, cursor: "move" }}
      >
        ✥
      </button>
      <button
        type="button"
        aria-label="Resize panel"
        title={RESIZE_HINT}
        onClick={steps.onResizeClick}
        onKeyDown={steps.onResizeKey}
        style={{ ...control, cursor: "nwse-resize" }}
      >
        ⤡
      </button>
      {/* One name, and the state in aria-expanded, as APG's disclosure does. */}
      <button
        type="button"
        aria-label="Panel contents"
        aria-expanded={!collapsed}
        aria-controls={contentId}
        onClick={onCollapse}
        style={{ ...control, cursor: "pointer", fontSize: 10 }}
      >
        {collapsed ? "▲" : "▼"}
      </button>
    </>
  );
}
