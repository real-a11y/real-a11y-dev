---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

A keyboard-focusable scroll container inside a modal `<dialog>` is listed in the tab sequence even when the dialog sits in an `inert` wrapper. A modal is in the top layer and escapes that inertness, as Chromium's Tab does, but the scroller check walked past it and left the stop out.
