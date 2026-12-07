---
"@real-a11y-dev/storybook-addon": minor
---

Add a **Semantic Timeline** panel: what a keyboard or screen-reader user met while a story's play function ran — focus moves, live-region announcements, and the play function's own clicks, keys and typing — in the order the page made them, beside the steps the Interactions panel lists. The lines are the timeline view's, the format `@real-a11y-dev/testing`'s `recordTimeline` snapshots, from the same in-page recorder. Each shows as a row on a rail, as in the Chrome extension's TIMELINE view: a circle for a focus move, a diamond for an announcement (red when assertive), a square for the play function's own step, with focus on nothing, a node assistive tech can't reach and a region that arrived holding its text marked, and a key under the rows saying what each mark means.

The preview records every play function, whether the panel is open or not, and sends the timeline only while it is. Each run starts a fresh timeline, a rerun from the Interactions panel included; one that throws keeps the lines up to the error. Nothing is recorded under a test runner (Vitest browser mode, the Storybook test runner). No line holds a field's value, and no `press`, `click` or `type` line holds a typed character.

New exports for custom tooling: `TIMELINE_PANEL_ID`, the `TimelinePayload` and `TimelineStatus` types, and the `TIMELINE_UPDATED`, `REQUEST_TIMELINE` and `STOP_TIMELINE` channel events. A `TimelinePayload` carries the lines and, in `readings`, each line read back into the parts and marks its row is styled from: nothing a line doesn't print.
