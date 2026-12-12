---
---

Internal refactor, no behaviour change: the popup dismissal hook finds the roots it listens for presses on (the popup's own root, then each shadow root around it, out to the document) in one helper instead of inline in its effect. Popups close on the same presses, keys and focus moves as before. It releases nowhere.
