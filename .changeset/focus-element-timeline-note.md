---
"@real-a11y-dev/mcp": patch
---

`focus_element`'s tool description no longer promises a click, key or typing line of its own. The tool sends none, so its timeline lists focus moves and live-region announcements, and the description now says that a click, key or typing line there is the page's own, from a handler that ran when focus moved. The server instructions say the same. `click_element` and `type_text` keep theirs. The tool's behaviour and output are unchanged.
