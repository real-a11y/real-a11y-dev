// Where the floating panel is drawn. Pure arithmetic over the viewport, kept
// apart from the component so it can be read, and tested, on its own.

export const TITLE_H = 40; // px — title bar height
export const MIN_W = 260; // px — narrowest the panel goes while the viewport allows
export const FRAME_BORDER = 1; // px — the frame's border, inside its size
export const COLLAPSED_H = TITLE_H + 2 * FRAME_BORDER; // px — the title bar alone

export interface PanelState {
  w: number;
  h: number;
  bottom: number;
  right: number;
  collapsed: boolean;
  savedH: number;
}

export interface Viewport {
  vw: number;
  vh: number;
}

/**
 * The box a `position: fixed` panel is laid out in: the viewport without its
 * scroll bars, which `innerWidth` / `innerHeight` include. That's the root
 * element's client size, or the body's in quirks mode (CSSOM View). jsdom
 * lays nothing out and reports 0, hence the fallback.
 */
export function readViewport(): Viewport {
  const root =
    document.compatMode === "BackCompat"
      ? document.body
      : document.documentElement;
  return {
    vw: root?.clientWidth || window.innerWidth,
    vh: root?.clientHeight || window.innerHeight,
  };
}

/**
 * The largest the panel may be drawn: the viewport less `gap` on each side.
 * Where that leaves less than the panel's minimum, the gap gives way first,
 * down to 0, and only then the minimum, so the panel always fits.
 */
export function maxPanelSize(
  { vw, vh }: Viewport,
  gap: number,
): { maxW: number; maxH: number } {
  const room = (size: number, min: number) =>
    Math.max(0, size - 2 * Math.min(gap, Math.max(0, (size - min) / 2)));
  return { maxW: room(vw, MIN_W), maxH: room(vh, COLLAPSED_H) };
}

/**
 * Where the panel is drawn: the size and offsets the user chose (or the props
 * gave), fitted to the viewport. It is never larger than
 * {@link maxPanelSize}, never narrower than {@link MIN_W} or shorter than its
 * title bar unless the viewport is, and never partly off screen, so its title
 * bar, Collapse button and resize edges stay in reach. The chosen values are
 * left as they are, so the panel grows back to them when the window does.
 */
export function fitPanel(
  panel: PanelState,
  viewport: Viewport,
  gap: number,
): PanelState {
  const { maxW, maxH } = maxPanelSize(viewport, gap);
  const w = Math.min(Math.max(panel.w, MIN_W), maxW);
  const h = Math.min(
    panel.collapsed ? COLLAPSED_H : Math.max(panel.h, COLLAPSED_H),
    maxH,
  );
  const onScreen = (offset: number, room: number) =>
    Math.min(Math.max(offset, 0), Math.max(0, room));
  return {
    ...panel,
    w,
    h,
    right: onScreen(panel.right, viewport.vw - w),
    bottom: onScreen(panel.bottom, viewport.vh - h),
  };
}

/** px per arrow press on the Move and Resize buttons, and with Shift held. */
export const KEY_STEP = 10;
/** px — the shortest an open panel goes by key or preset, room for some tree. */
export const MIN_OPEN_H = COLLAPSED_H + 80;
export const KEY_STEP_LARGE = 50;

const clampTo = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The panel moved by `dx` / `dy` px from where it is drawn (`shown`), kept
 * wholly on screen. Positive `dx` moves it right and positive `dy` down; the
 * panel is anchored by its bottom-right corner, so those shrink its offsets.
 */
export function movePanelBy(
  shown: PanelState,
  { vw, vh }: Viewport,
  dx: number,
  dy: number,
): PanelState {
  return {
    ...shown,
    right: clampTo(shown.right - dx, 0, vw - shown.w),
    bottom: clampTo(shown.bottom - dy, 0, vh - shown.h),
  };
}

/**
 * The panel resized by `by.w` / `by.h` px from its drawn size, the way dragging
 * its top-left corner resizes it: the bottom-right corner stays put, and the
 * panel grows no further than the viewport's edge or {@link maxPanelSize}. A
 * collapsed panel keeps its height: its title bar is all there is to resize.
 */
export function resizePanelBy(
  shown: PanelState,
  viewport: Viewport,
  gap: number,
  by: { w: number; h: number },
): PanelState {
  const { maxW, maxH } = maxPanelSize(viewport, gap);
  const w = clampTo(
    shown.w + by.w,
    Math.min(MIN_W, maxW),
    Math.min(maxW, viewport.vw - shown.right),
  );
  if (shown.collapsed) return { ...shown, w };
  const h = clampTo(
    shown.h + by.h,
    Math.min(MIN_OPEN_H, shown.h),
    Math.min(maxH, viewport.vh - shown.bottom),
  );
  return { ...shown, w, h, savedH: h };
}

/**
 * The panel sent to the next corner of the viewport, `gap` from its edges:
 * bottom right, bottom left, top left, top right, and round again. "Next" is
 * counted from the corner nearest where the panel is drawn now. This is the
 * Move button's click, the way to move the panel without dragging it.
 */
export function nextCorner(
  shown: PanelState,
  { vw, vh }: Viewport,
  gap: number,
): PanelState {
  const far = { right: vw - shown.w - gap, bottom: vh - shown.h - gap };
  // Each corner as it would be drawn. Where the panel spans the viewport one
  // way, two corners land on one spot, and each spot is visited once.
  const spots: { right: number; bottom: number }[] = [];
  for (const [right, bottom] of [
    [gap, gap],
    [far.right, gap],
    [far.right, far.bottom],
    [gap, far.bottom],
  ] as const) {
    const spot = {
      right: clampTo(right, 0, vw - shown.w),
      bottom: clampTo(bottom, 0, vh - shown.h),
    };
    if (!spots.some((s) => s.right === spot.right && s.bottom === spot.bottom))
      spots.push(spot);
  }
  const distance = (c: { right: number; bottom: number }) =>
    Math.abs(c.right - shown.right) + Math.abs(c.bottom - shown.bottom);
  let nearest = 0;
  spots.forEach((c, i) => {
    if (distance(c) < distance(spots[nearest]!)) nearest = i;
  });
  return { ...shown, ...spots[(nearest + 1) % spots.length]! };
}

/**
 * The sizes the Resize button's click steps through, the way to resize the
 * panel without dragging it: the size the props gave, the largest that fits,
 * and a compact one.
 */
export function panelSizePresets(
  initial: { w: number; h: number },
  viewport: Viewport,
  gap: number,
): { w: number; h: number }[] {
  const { maxW, maxH } = maxPanelSize(viewport, gap);
  return [
    initial,
    { w: maxW, h: maxH },
    { w: MIN_W, h: Math.max(MIN_OPEN_H, Math.round(initial.h / 2)) },
  ];
}
