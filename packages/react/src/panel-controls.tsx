// The floating panel's title-bar buttons: Move, Resize and the collapse
// toggle. WCAG 2.1.1 wants a keyboard path and 2.5.7 a single-pointer one, so
// Move and Resize take arrow keys, and step through corners and sizes on a
// click. Each is 24 x 24 px, WCAG 2.5.8's minimum target.

import {
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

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

/**
 * Follows a drag that starts with this pointerdown: `onMove` for each move of
 * that pointer, `onEnd` once it lifts or is cancelled. Only the primary
 * button starts one, and only while no other drag is under way, so a second
 * finger neither joins nor ends it. Returns whether the drag started.
 */
export function followPointer(
  e: React.PointerEvent,
  active: MutableRefObject<number | null>,
  onMove: (ev: PointerEvent) => void,
  onEnd: () => void,
): boolean {
  if (e.button !== 0 || active.current !== null) return false;
  const id = e.pointerId;
  active.current = id;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId === id) onMove(ev);
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    active.current = null;
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", end);
    document.removeEventListener("pointercancel", end);
    onEnd();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  return true;
}

/**
 * A press on a drag area leaves focus where it was, as the mousedown handlers
 * that started drags used to: a pointerdown's `preventDefault()` doesn't. A
 * press on one of the title bar's buttons still focuses it.
 */
export function keepFocus(e: React.MouseEvent) {
  if (!(e.target as Element).closest("button")) e.preventDefault();
}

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
  // presses React batches into one render still take two steps. It keeps
  // what the user chose otherwise: moving changes only where the panel is,
  // and resizing only the size along the arrow's axis.
  const step = (to: Step, keep: (keyof PanelState)[]) =>
    setPanel((prev) => {
      const next = to(fitPanel(prev, readViewport(), gap), readViewport());
      const kept = Object.fromEntries(keep.map((k) => [k, prev[k]]));
      return { ...next, ...kept };
    });
  const size: (keyof PanelState)[] = ["w", "h", "savedH", "collapsed"];
  const place: (keyof PanelState)[] = ["right", "bottom"];

  const preset = useRef(0);

  return {
    onMoveKey(e: React.KeyboardEvent) {
      const key = readKey(e);
      if (!key) return;
      e.preventDefault();
      step(
        (shown, vp) =>
          "home" in key
            ? { ...shown, right: gap, bottom: gap }
            : movePanelBy(shown, vp, key.dx, key.dy),
        size,
      );
    },
    onResizeKey(e: React.KeyboardEvent) {
      const key = readKey(e);
      if (!key) return;
      e.preventDefault();
      if ("home" in key) {
        // The starting size, slid back on screen when drawn if it must be.
        setPanel((prev) => ({
          ...prev,
          w: initial.w,
          h: prev.collapsed ? prev.h : initial.h,
          savedH: initial.h,
        }));
        return;
      }
      // The top-left corner follows the arrow: left and up grow the panel.
      step(
        (shown, vp) =>
          resizePanelBy(shown, vp, gap, { w: -key.dx, h: -key.dy }),
        [
          ...place,
          ...(key.dx ? [] : ["w" as const]),
          ...(key.dy ? [] : ["h" as const, "savedH" as const]),
        ],
      );
    },
    onMoveClick() {
      step((shown, vp) => nextCorner(shown, vp, gap), size);
    },
    onResizeClick() {
      // The next preset that looks different from the panel as drawn.
      const viewport = readViewport();
      const presets = panelSizePresets(initial, viewport, gap);
      setPanel((prev) => {
        const drawn = fitPanel(prev, viewport, gap);
        for (let i = 1; i <= presets.length; i++) {
          const index = (preset.current + i) % presets.length;
          const { w, h } = presets[index] ?? initial;
          const next = { ...prev, w, h, savedH: h, collapsed: false };
          const fitted = fitPanel(next, viewport, gap);
          if (fitted.w !== drawn.w || fitted.h !== drawn.h) {
            preset.current = index;
            return next;
          }
        }
        return prev;
      });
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
        style={{ ...control, cursor: "pointer" }}
      >
        ✥
      </button>
      <button
        type="button"
        aria-label="Resize panel"
        title={RESIZE_HINT}
        onClick={steps.onResizeClick}
        onKeyDown={steps.onResizeKey}
        style={{ ...control, cursor: "pointer" }}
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
