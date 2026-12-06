---
"@real-a11y-dev/testing": minor
---

New `stopAllTimelines()` export: stops every `recordTimeline` recorder still running and returns how many there were, so a suite can put it in an `afterEach` instead of keeping its own registry of handles. A test that throws before its own `stop()` no longer leaves a recorder listening to the document and reading the tree on every later focus move. A recorder it stops keeps what it recorded until then, and its own `stop()` still returns that box. It reaches recorders started through either build of the package (ESM or CJS) in the same realm. It's an explicit export, not a hook `registerA11yMatchers` installs, so suites that keep a recorder running across tests are unaffected. The Playwright adapter's `recordTimeline` lives in the page and isn't covered. No existing output changes.
