import { useEffect, useState, type RefObject } from "react";

/**
 * Whether the box `ref` holds has an area: true while its panel can be seen.
 *
 * Storybook hides an addon panel without unmounting it. From 10.1 every panel
 * stays mounted with `active: true`, the unselected ones `display: none`; and
 * on every version a collapsed addon panel keeps its tab mounted at zero
 * width or height. So a panel asks the preview for anything only while this
 * is true, and a hidden one keeps what it shows for when it comes back.
 */
export function useShown(ref: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      // One observed element, so one entry each time; never none.
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setShown(width > 0 && height > 0);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [ref]);
  return shown;
}
