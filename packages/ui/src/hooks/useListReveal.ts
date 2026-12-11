import { useEffect, useRef, type MutableRef } from "preact/hooks";

/**
 * A row the panel asks a flat list (the TAB view, the role-filter list) to
 * select and scroll to: a pick that landed on one of its rows. `nonce` changes
 * on every request, so a repeated pick of the row already selected scrolls to
 * it again.
 */
export interface ListReveal {
  id: string;
  nonce: number;
}

/**
 * Apply a {@link ListReveal} to a list that keeps its own selected index.
 *
 * Declare it after the list's own reset-on-query effect: when a reveal clears
 * the search, both run in one commit, and the reveal has to win.
 */
export function useListReveal(
  reveal: ListReveal | null | undefined,
  items: readonly { id: string }[],
  setSelectedIndex: (index: number) => void,
  /** The list, and the attribute its rows carry their index in. */
  list: { ref: MutableRef<HTMLDivElement | null>; indexAttribute: string },
): void {
  // A reveal made before this list mounted was for another view's list: a
  // switch back to the view mustn't replay an old pick.
  const applied = useRef(reveal?.nonce);
  useEffect(() => {
    if (!reveal || reveal.nonce === applied.current) return;
    applied.current = reveal.nonce;
    const index = items.findIndex((item) => item.id === reveal.id);
    if (index === -1) return;
    setSelectedIndex(index);
    // Scrolled here as well as by the list's selection effect, which doesn't
    // re-run when the revealed row is the one already selected.
    const el = list.ref.current;
    const row = el?.querySelector(`[${list.indexAttribute}="${index}"]`);
    if (el && row) scrollRowIntoList(el, row);
    // Only a new request re-runs it: `items` changing under a search must
    // not drag the selection back to an old pick.
  }, [reveal?.nonce]);
}

/**
 * Scroll just enough to show `row`, inside the panel and nowhere else:
 * `scrollIntoView` would scroll the page too, which a pick made with the
 * panel off screen must not do. The element that scrolls is the row's
 * nearest scrolling ancestor, from `list` up (the list itself, or the panel's
 * tree container when the list grows to its rows), and never the document.
 */
export function scrollRowIntoList(list: Element, row: Element): void {
  const doc = list.ownerDocument;
  let scroller: Element | null = list;
  while (
    scroller &&
    scroller !== doc.documentElement &&
    scroller !== doc.body &&
    !(
      scroller.scrollHeight > scroller.clientHeight &&
      /auto|scroll/.test(getComputedStyle(scroller).overflowY)
    )
  ) {
    scroller = scroller.parentElement;
  }
  if (!scroller || scroller === doc.documentElement || scroller === doc.body) {
    return;
  }
  const box = scroller.getBoundingClientRect();
  const { top, bottom } = row.getBoundingClientRect();
  if (top < box.top) scroller.scrollTop -= box.top - top;
  else if (bottom > box.bottom) scroller.scrollTop += bottom - box.bottom;
}
