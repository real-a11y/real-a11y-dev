---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

Chromium's tree now withholds a sensitive popup's choice that Chromium folds into an option's name. A common pattern marks the chosen option with an icon labelled by a hidden "chosen" span: `<li role="option">03<span id="c" hidden>chosen</span><span role="img" aria-labelledby="c"></span></li>`. The native tree already withheld the icon's name, but Chromium names the option from its content, `"03 chosen"`, and the native tree printed that. Such a name now reads `"[redacted]"`, as the DOM-produced tree already does. The same goes for a name a sensitive field's withheld value was folded into: `<button>Pay <span aria-labelledby="card"></span></button>` beside a card input printed `button "Pay 4111…"`. So does a control whose `<label>` holds such a reference: `<label for="x">Pay <span aria-labelledby="card"></span></label><input id="x">` named the input "Pay 4111…". This applies in the CLI's `tree`, `snapshot` and other native output, the MCP server's tree tools, and `@real-a11y-dev/testing`'s Playwright adapter with `{ tree: "native" }`. Saved snapshots churn only on such names. `inspector`, `react` and `storybook-addon` read only the DOM tree, so their output doesn't change.
