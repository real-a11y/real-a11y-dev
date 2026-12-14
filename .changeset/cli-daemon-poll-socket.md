---
---

Internal refactor, no behaviour change: two of the CLI session daemon's socket waits (for a new session daemon's socket to appear, and for a stopped one's to be released) share one polling helper instead of two copies of the connect-and-retry loop. Both wait as long, retry as often and fail with the same messages as before. It releases nowhere.
