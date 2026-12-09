---
---

Internal refactor, no behaviour change: `real-a11y install` checks its `--channel` / `--version` flags and works out which Chrome build to install in two helpers, instead of inline in the command's body. Every refusal, hint, progress line and exit code is unchanged. It releases nowhere.
