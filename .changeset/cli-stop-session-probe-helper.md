---
---

Internal refactor, no behaviour change: `real-a11y session stop` asks a session with no pidfile to quit over its socket in a helper of its own. What it reports — stopped, not running, or failed — and when it removes the session directory are unchanged. It releases nowhere.
