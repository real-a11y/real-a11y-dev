---
"@real-a11y-dev/react": patch
---

The floating panel (`<SemanticNavigator floating />`) now stays inside the viewport. It used to start at `panelWidth` × `panelHeight` whatever the window, so on a 375 px phone its left edge, resize handle and the start of every row were off screen, and nothing refitted it when the window shrank, so its title bar (the move handle and Collapse button) could leave the top edge too, past reach.

The panel is now drawn no wider or taller than the viewport less `panelGap` on each side, at mount, when the window resizes, when it expands from collapsed, and while it is resized by drag (which used to stop at 92% of the window instead). The 260 px minimum width gives way to a narrower viewport. Moving it by its title bar can close the gap but never takes the panel off screen. The size and place the user chose are kept, so the panel returns to them when the window grows again.

`panelWidth` and `panelHeight` now include the frame's 1 px border (`box-sizing: border-box`), so the default panel draws 380 × 420 rather than 382 × 422.
