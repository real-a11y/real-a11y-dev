---
---

Internal refactor, no behaviour change: the DOM observer handles a node leaving `<body>` (stop watching inside it, look again at any dialog it held, and report whether it was a portal) in one method instead of inline in its portal watch. The tree refreshes on the same portal mounts and unmounts as before. It releases nowhere.
