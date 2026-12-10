---
"@real-a11y-dev/storybook-addon": minor
---

The Semantic Timeline panel now also lists what you do to the story yourself. While the tab shows, Tab through the story, click and type: each focus move and live-region announcement lands beside what you did, in order, in the same line format as the play function's timeline.

```
focus     textbox "Display name"
click     textbox "Display name"
type      textbox "Display name"
press     Tab
focus     button "Save"
```

- **Where it shows.** In a section of its own, **What you did**, below the play function's, each under a heading; the play function's heading says how it ended. A story with no play function shows only what you did, and before you do anything, what to do and what each kind of line is.
- **When it records.** Only while the tab shows, once the story's render has finished (so its own autofocus, a region it mounts already holding text, or what an `afterEach` hook does is no line of yours) and while no play function plays. Its lines are kept while another tab shows, and start over on a new story or when a play function starts, a rerun from the Interactions panel included.
- **Clear**, in the status bar, empties what you did and keeps recording. The play function's lines stay.
- **What it holds.** The same as the play function's lines: no field's value and no typed character. Nothing is recorded under a test runner.

For tooling on the channel: the lines come as a new event, `EVENTS.TIMELINE_LIVE_UPDATED`, with a new exported type, `LiveTimelinePayload`, each holding only the lines since the last one (`start` says how many come before them). `EVENTS.CLEAR_TIMELINE` empties them. `TIMELINE_UPDATED` and `TimelinePayload` are unchanged and still carry the play function's timeline alone, so a listener written for them sees what it saw before. `REQUEST_TIMELINE` now also starts the recording of what you do, and `STOP_TIMELINE` stops it.
