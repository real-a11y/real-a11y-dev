---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/testing": patch
---

Fix the DOM tab sequence for a control slotted behind `aria-hidden`. Chromium tabs to a slotted button whether the `<slot>` itself or a wrapper around it in the shadow tree is `aria-hidden`. The sequence dropped the first and listed the second without the `[aria-hidden]` mark. Both now list the stop and mark it. The a11y view, names and descriptions are unchanged, since they still leave an `aria-hidden` slot's content out. A tab-sequence or DOM-view snapshot of a page with such a control gains the stop (or the mark), so saved snapshots of those pages will churn.
