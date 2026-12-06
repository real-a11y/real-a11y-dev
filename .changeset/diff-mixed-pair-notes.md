---
"@real-a11y-dev/cli": patch
---

`real-a11y diff` now puts the mixed-pair explanation in the report. When only one snapshot carries field values (`--values`) or `{…}` states blocks, the markdown report ends with a note saying why tree lines churn, the JSON report lists it in a new `notes` array (empty on a like-for-like pair), and the pretty report prints it. The stderr warning stays.
