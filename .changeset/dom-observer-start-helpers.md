---
---

Internal refactor, no behaviour change: `core`'s `DomObserver.start()` moves its outside-`root` dialog watch and its `body` portal observer, unchanged, into two private methods called at the same points. Every carrier's live tree observes the same nodes and schedules the same refreshes in the same order, so this releases nowhere.
