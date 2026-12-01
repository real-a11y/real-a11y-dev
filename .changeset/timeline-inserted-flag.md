---
"@real-a11y-dev/testing": minor
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": patch
---

`recordTimeline` and `real-a11y timeline stop` flag a live region that arrived holding its text. When a region, or a container around it, is inserted already holding its message, its announce line ends in `{inserted}`, sharing the block with `{live=…}`:

```
announce  status "Saved." {inserted}
announce  generic "3 results" {live=polite, inserted}
```

Most screen readers don't announce such a region, so the line used to show a message nobody may hear; write the message into a region already on the page instead. A region inserted empty and written in a later step prints no flag, nor does an `alert`, which is announced on arrival with what it holds, nor a region inside one, nor a region added to a live container already on the page (a toast container, a `log`), which announces it, nor a region revealed holding its text. **A committed timeline with an inserted region changes**: its announce line gains `{inserted}`. Update the snapshot once you have checked the message is heard, or move the message into a region that is already there.

In `cli`, `timeline stop` prints the same flag, and with `--format json` a flagged announce event carries `inserted: true`, and so does an `alert` that arrived on its own: the event states the fact, and only the line leaves it off for an alert. Under `--redact-input` an inserted region's text is still withheld (`announce  generic "[redacted]" {live=polite, inserted}`). `mcp` bundles the same recorder but has no timeline tool, so its output doesn't change.
