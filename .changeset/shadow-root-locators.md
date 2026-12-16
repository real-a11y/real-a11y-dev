---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

A finding inside a shadow root is now located from its host. Its locator was the path inside the shadow root alone, which reads as a path from the document, so it matched nothing or a different element: an unnamed link in `<site-logo id="logo">`'s shadow root printed `a`, which `document.querySelector` resolves to the page's own, named link. It now prints the host's locator, then `>>>`, then the path inside the root (`#logo >>> a`, `#logo >>> a > img`), the form a finding inside an `<iframe>` already takes. The prefixes chain through nested shadow roots and frames (`#frame >>> x-card >>> button`), and a `>>>` after an `<iframe>` steps into its document, after any other element into its shadow root. Both trees do this: the native tree behind `audit`, `inspect`, the MCP tools and the testing package's native mode, for open, closed and user-agent roots alike (a `<video controls>`'s media controls), and the in-page tree the testing package's matchers and `listByRole()` read, for open roots. Two elements of one tag at the top of a shadow root are told apart with `:nth-of-type()` in the in-page tree too, as the native tree already did. The internals a form control draws its value with are unchanged: they belong to the control.

`snapshot --diff` and `--baseline` still compare a finding located by an id as that id when it sits behind a host's or a frame's prefix: two different ids under one long host path no longer pair as one unchanged finding, which would have let a new violation pass the gate.

Saved baselines and SARIF that hold findings inside shadow roots will churn: each such finding's locator, and so its fingerprint, changes, so it reads as fixed and new once. Re-record them.

`inspector`, `react` and `storybook-addon` bundle the changed locator code but print no locators, so nothing they show changes.
