---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
---

The timeline view's recorder (ADR-0002) is injected into a page only while a timeline records, as a second bundle beside the page bundle, so the default page bundle is unchanged. Each run of events leaves the page as it settles, so a navigation keeps what came before. The CLI's `timeline` command, the MCP server's timeline tools and `testing`'s Playwright adapter inject it, and carry the bundle in their own builds.

`recordTimeline` in `testing` runs the same recorder in the page it tests, so they record the same events. A block that removes more children than the engine's argument limit (clearing a container of about 125 000 nodes) keeps its announcement rather than throwing out of the recorder, and a page element named `activeElement` (`<img name="activeElement">`) never stands in for a focus move.
