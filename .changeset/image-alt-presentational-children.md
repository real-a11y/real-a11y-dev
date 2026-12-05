---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
---

`image-alt` no longer reports an unnamed image inside a named element whose children are presentational in WAI-ARIA 1.2 (`button`, `checkbox`, `radio`, `switch`, `tab`, `option`, `menuitemcheckbox`, `menuitemradio`, `slider` and the other roles marked that way). An icon `<svg>` in `<button aria-label="Open settings">` or `<button>Save <svg>…</svg></button>` is met by the button's name, never by itself, so it is not a missing text alternative. The rule changes in cli `audit`, `inspect` and `snapshot`, mcp `audit_page` and `inspect_page`, and testing `collectFindings` and `assertRules`, on both the DOM and native trees. An image inside a link, or inside a button with no name, is still reported.
