---
---

Internal refactor, no behaviour change: the live tree seeds the referrers of a changed element's id into its dirty set through one helper, shared by the child-list path and the dependency expansion. Which elements are re-extracted, and when, is unchanged. It releases nowhere.
