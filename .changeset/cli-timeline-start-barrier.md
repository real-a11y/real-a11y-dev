---
"@real-a11y-dev/cli": patch
---

`timeline start` returns only once the line for where focus starts has left the page, though the recorder sends it from a promise job after it says it started. The in-page recorder is the one the CLI shares with the MCP server's timeline tools.

When the page navigates more than once before `timeline stop`, the navigation note names where the navigation that ended the recording went: the first document the page committed after `start`, not where the page ended up.
