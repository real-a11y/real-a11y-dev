---
---

Internal refactor, no behaviour change: the CLI session daemon's start-up lock clears a stale lock, and releases a lock it still owns, in helpers of their own. It releases nowhere.
