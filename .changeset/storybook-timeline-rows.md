---
"@real-a11y-dev/storybook-addon": minor
---

The **Semantic Timeline** panel shows each line as a row on a rail, as the Chrome extension's TIMELINE view does: a circle marks a focus move, a diamond an announcement (red when assertive), and a square the play function's own click, typing or key. Focus that went to nothing, a node assistive tech can't reach and a region that arrived holding its text stand out, and a key under the rows says what each of those means. A row's text is its line, unchanged. Before a play function has run, the panel shows each kind's mark and what a line of it says. Opened after the play function finished, the panel starts at its first step; watching one as it runs, it follows the newest line.

`TimelinePayload` gains an optional `readings`: each line read back into the parts and marks its row is styled from, nothing a line doesn't print. Its shape is the panel's own and may change between releases; tooling that reads the timeline reads `lines`.
