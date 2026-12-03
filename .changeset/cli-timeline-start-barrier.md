---
"@real-a11y-dev/cli": patch
---

`timeline start` now returns only once where focus starts has left the page. The recorder sends that from a promise job after it says it started, and nothing made Node wait for it. `timeline stop` prints the same lines as before: it reads the page's own list, which always held that line. This comes from the in-page recorder the CLI shares with the MCP server's new timeline tools.

Fixed: when the page navigated more than once before `timeline stop`, the navigation note named where the page had ended up, not where the navigation that ended the recording went. It now names the first document the page committed after `start`.
