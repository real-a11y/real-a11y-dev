---
---

Internal refactor, no behaviour change: the CLI session daemon's start-up and stop waits read their 15-second limit from two named constants, one for starting a daemon (its socket, then its pidfile) and one for stopping one (its socket's release, then its process's exit), instead of six bare `15_000` literals. Every wait lasts as long and fails with the same message as before. It releases nowhere.
