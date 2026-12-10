---
"@real-a11y-dev/mcp": patch
---

`focus_element`'s tool description no longer promises a click, key or typing line it never prints. Its timeline lists focus moves and live-region announcements only, since the tool sends no click, key or typing, and the description now says so. `click_element` and `type_text` keep theirs. The tool's behaviour and output are unchanged.
