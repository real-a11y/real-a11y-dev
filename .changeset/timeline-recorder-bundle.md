---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
---

Internal, nothing calls it yet: the timeline view's recorder (ADR-0002) is packaged to be injected into a page only while a timeline records, as a second bundle beside the page bundle, so the default page bundle is unchanged. Each run of events leaves the page as it settles, so a navigation keeps what came before. The CLI's `timeline` command and the MCP tools will use it. The CLI and the MCP server carry the new bundle (26.4 kB gzipped) in their own builds.

`recordTimeline` in `testing` runs the same recorder. It gains a strict-mode option (`redactInput`) that nothing in `testing` passes yet, and two fixes that do reach `recordTimeline`: a block that removes more children than the engine's argument limit (clearing a container of about 125 000 nodes) no longer throws out of the recorder and loses that block's announcement, and a page element named `activeElement` (`<img name="activeElement">`) no longer stands in for every focus move.
