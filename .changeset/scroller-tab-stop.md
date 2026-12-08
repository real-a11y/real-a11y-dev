---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

List a keyboard-focusable scroll container in the tab sequence. Since Chromium 130 a scroller whose content overflows, with no `tabindex` and no stop inside it, takes Tab so a keyboard user can scroll it, but the DOM producer left it out, so `real-a11y tabs`, `get_tab_order`, `toHaveTabSequence`, `getTabSequence` and every TAB view showed fewer stops than a keyboard user presses. The walk now reads the scroller's layout (only for elements whose `overflow` is `auto` or `scroll`) and marks it a stop, as an unnamed `generic` with a `focus` action. Its role, states and `isFocusable()` are unchanged. In jsdom, which has no layout, nothing qualifies, so saved snapshots from there do not change. In a browser a page with such a scroller gains one tab stop and one `generic` node.
