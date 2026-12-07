---
---

Internal refactor, no behaviour change: `real-a11y interact`'s `--step` parser skips a pasted line's states block and `[focused]` marker, and checks a step's `= value` against its verb, in two helpers of their own. Every parsed step, and every error and hint a malformed one gets, is unchanged. It releases nowhere.
