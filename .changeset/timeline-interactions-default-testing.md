---
"@real-a11y-dev/testing": minor
---

`recordTimeline` now records what the user did by default: a `press` line for a key that types no text, a `click` line for a click the page received, and a `type` line naming the field typed into, never the characters. This holds in jsdom and on the Playwright handle. A timeline you already committed gains these lines where its test clicks, presses a key or types: `click     button "Delete draft"` after the focus line it lands on, for instance. Pass `{ interactions: false }` to keep the old output, a timeline of what the page did alone. With interactions on by default, `{ focus: false, announcements: false }` no longer throws; it records interactions alone. Turning all three off throws, as turning both off did. The Storybook addon's timeline panel already recorded them, so its lines don't change.
