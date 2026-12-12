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
