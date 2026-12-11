---
---

Internal refactor, no behaviour change: the element picker builds its click, hover, Escape and pointer-suppression handlers in one helper and holds them as a single set, instead of four separately tracked listeners. Pick mode installs, removes and resolves picks exactly as before. It releases nowhere.
