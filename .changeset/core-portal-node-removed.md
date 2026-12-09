---
---

Internal refactor, no behaviour change: the DOM observer's portal watch handles a node leaving `<body>` in one private method instead of inline in its mutation callback. Portal teardown, the re-watch of a moved modal `<dialog>`, and the full re-extraction they ask for all happen exactly as before. It releases nowhere.
