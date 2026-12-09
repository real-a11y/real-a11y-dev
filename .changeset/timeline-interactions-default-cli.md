---
"@real-a11y-dev/cli": minor
---

`real-a11y timeline stop` now prints what was done on the page between `start` and `stop`, beside where focus went and what was announced: a `click` line for a click the page received (`real-a11y click` sends one), a `press` line for a key that types no text, and a `type` line naming the field typed into (`real-a11y type` sends one), never the characters. `--format json` carries the same events. The config's `redact` patterns apply to a click or type line's target as they do to a focus line's. A script that compares `timeline stop` output to a fixed string gains these lines.
