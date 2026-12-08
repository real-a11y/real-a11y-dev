---
---

Internal refactor, no behaviour change: the tree panel's filtered list and tab-sequence view work out where ArrowDown, ArrowUp, Home and End move the selection in one shared helper, instead of a copy of the same four cases each. Every key moves the selection exactly as it did, clamped at both ends. It releases nowhere.
