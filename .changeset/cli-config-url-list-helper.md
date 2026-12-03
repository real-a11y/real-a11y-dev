---
---

Internal refactor, no behaviour change: the CLI's `loadConfig` reads the config's `urls` (or legacy `pages`) list in a helper of its own. The error messages and the 100-entry cap are unchanged. It releases nowhere.
