---
"@real-a11y-dev/react": patch
---

The floating panel can now be moved and resized from the keyboard, by touch, and with a click instead of a drag, and its own controls say what they are.

- **Keyboard.** Two new title-bar buttons. On **Move panel**, the arrow keys move the panel 10px (50px with Shift) and Home puts it back in the bottom-right corner. On **Resize panel**, the arrows move its top-left corner the same way, so left and up grow it, and Home restores the starting size. Before, only a mouse could do either (WCAG 2.1.1).
- **A click instead of a drag.** A click on **Move panel** sends the panel to the next corner of the viewport, and a click on **Resize panel** steps through the starting size, the largest that fits and a compact one (WCAG 2.5.7).
- **Touch and pen.** Dragging the title bar and the resize edges uses pointer events, with `touch-action: none` on those areas only, so a finger moves the panel and still scrolls the tree inside it. Before, a touch drag did nothing.
- **The collapse button** keeps one name, **Panel contents**, and reports `aria-expanded`, with `aria-controls` pointing at the content. It was named **Collapse panel** or **Expand panel**, with no state.
- **Target size.** The three title-bar buttons are 24 × 24 px. The collapse button was about 22 × 18 (WCAG 2.5.8).
- **The landmark's name** comes from the title bar, through `aria-labelledby`, so it follows `panelTitle`. It was always `Semantic Navigator panel`; with the default title it is now `Semantic Navigator`.

A test that finds the panel by `getByRole("complementary", { name: "Semantic Navigator panel" })`, or its toggle by **Collapse panel** / **Expand panel**, needs the new names. The panel's chrome stays out of the tree it shows, as before.
