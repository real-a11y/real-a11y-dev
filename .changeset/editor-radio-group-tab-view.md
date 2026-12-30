---
"@real-a11y-dev/testing": patch
---

Keep a recorded tab snapshot on its Tab view when a radio group spans an editor boundary. The checked radio inside an editor is kept as a standalone nameless stop, and the group's radios outside it are marked out of the recorded sequence, so the record lists the stop the snapshot text printed instead of falling back to the tree view. No checkedness is kept.
