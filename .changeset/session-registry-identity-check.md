---
---

Internal refactor, no behaviour change: the session registry that the `cli` daemon and the `mcp` server share checks a reused session's working directory, browser flags and origins in one helper, instead of in two copies (one for a live session, one for a session still being created). Every refusal message, hint and error class is unchanged. It releases nowhere.
