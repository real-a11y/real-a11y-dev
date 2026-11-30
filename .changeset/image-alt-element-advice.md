---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
---

The `image-alt` message now gives advice the element can follow. An unnamed `<svg>` is told to add a `<title>` or `aria-label`, or `aria-hidden="true"` if it is decorative, and an unnamed `role="img"` on another element is told to add `aria-label` or `aria-labelledby`. Only `<img>` keeps the `alt` advice, since `svg` and `span` have no `alt` attribute. Which nodes are reported does not change. The message shows in cli `audit`, `inspect` and `snapshot`, mcp `audit_page` and `inspect_page`, and testing's `collectFindings` and `assertRules`; saved snapshots that record the message for an `svg` or `role="img"` finding will churn.
