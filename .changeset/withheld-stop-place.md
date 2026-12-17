---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

A tab stop whose name is withheld no longer says where it stands in its list. A stop in a sensitive field's popup, such as a card's expiry month, reads `option "[redacted]"`, but it kept its other ARIA properties: its `aria-posinset`, or its column in a date grid, in the timeline's JSON, and its `aria-roledescription` in the text of both the tab order and the timeline. Now `properties` is empty on such a stop.

```diff
-focus     option "[redacted]" {roledescription="spring month"}
+focus     option "[redacted]"
```

A committed tab-order snapshot of such a page loses the `roledescription`; nothing else changes. The tree still has every option with all its properties.
