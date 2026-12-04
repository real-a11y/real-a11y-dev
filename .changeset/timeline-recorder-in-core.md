---
"@real-a11y-dev/testing": patch
---

Internal, no behaviour change: `recordTimeline`'s recorder lives in the internal `core` package and its line format in `serialize`, so every surface with the timeline view records it and prints it the same way (ADR-0002). The recorder records events, a focus stop or an announcement, and `serialize` writes them as lines.
