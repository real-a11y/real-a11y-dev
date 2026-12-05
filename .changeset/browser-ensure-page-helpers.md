---
---

Internal refactor, no behaviour change: the bundled `BrowserSession` opens a page with the CDP attach and the device/viewport context options each in a helper of their own. The emulation-over-CDP refusal, the unknown-device error and when a page is reused are unchanged. It releases nowhere.
