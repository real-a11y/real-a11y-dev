---
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/storybook-addon": patch
---

Carries the bundled action dispatcher whose `type` action now sends its `input` and `beforeinput` events composed. No change here: these panels never type into the page, so nothing they do sends those events.
