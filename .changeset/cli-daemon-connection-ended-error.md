---
---

Internal refactor, no behaviour change: the CLI's session-daemon client picks the error for a connection that failed or closed before the answer in one helper, instead of once in its socket's `error` handler and again in its `close` handler. Every message, hint and exit code is the same as before, and so is which failures are retried. It releases nowhere.
