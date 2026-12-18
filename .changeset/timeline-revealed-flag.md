---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": minor
"@real-a11y-dev/storybook-addon": minor
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
---

The timeline flags a live region that came into view already holding its text. A region out of the accessibility tree when last read, hidden by its own `hidden`, `display: none`, `visibility: hidden`, `inert` or `aria-hidden` or by a container's, and then shown holding its message, ends its announce line in `{revealed}`, sharing the block with `{live=…}`:

```
announce  status "Saved." {revealed}
announce  generic "3 results" {live=polite, revealed}
```

The common case is a status hidden while it is empty, with `.message:empty { display: none }` (Tailwind's `empty:hidden`) or a `hidden` attribute the script removes as it writes the message. Assistive tech meets such a region and its message at once, as it meets one inserted with its text, and most screen readers announce neither. Keep the empty region in the accessibility tree, visually hidden if it must take no space, and write the message into it. The CSS form shows in jsdom too, which applies a page's `<style>` rules, as well as in the Playwright adapter's `recordTimeline`, the CLI and MCP.

It follows `{inserted}`'s rules: an `alert`, and a region inside one, prints no flag, nor does a region shown inside a live container that was already showing, which announces it. A region inserted and shown in one step prints `{inserted}`. A region added to a container the same step revealed now prints `{inserted}`, where the container used to count as one already on the page. A region a sibling's change alone shows holding its text (`[aria-expanded="true"] + .message`) now prints a line, flagged, where it used to print nothing.

**Breaking change** for committed timelines: a line for a region revealed holding its text gains `{revealed}`, including a region shown from behind `inert` or `aria-hidden` content above it with text it gained meanwhile, and a line for a region added to a just-revealed container gains `{inserted}`. Check the message is heard before you re-record the snapshot, or keep the region in the tree and write into it.

In `cli`, `timeline stop` prints the same flag, and with `--format json` the announce event carries `revealed: true`, set for an `alert` too, whose line leaves it off. `mcp`'s timeline tools print it, and with `events: true` carry the field. In `storybook-addon`, the Semantic Timeline panel marks the token as it marks `{inserted}`, its key explains it, and a reading's marks can include `"revealed"`. `inspector` and `react` bundle the changed recorder but record no timeline: their output doesn't change.
