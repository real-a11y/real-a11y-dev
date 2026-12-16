---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

Picking a focusable control inside `aria-hidden="true"` on the page now selects its row in the panel's TAB view. The pick was looked up in the accessibility tree, which drops such a control, so it was discarded and the TAB list stayed where it was. The TAB view now looks the pick up in the same DOM read that lists the stop.
