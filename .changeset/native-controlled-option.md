---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
---

Chromium's tree now withholds a sensitive field's choice when the field points at the chosen option itself rather than at the list around it. With `<input autocomplete="cc-exp-month" aria-controls="o3">` naming the chosen option, Chromium names `<button aria-labelledby="o3">` "03" and describes `<button aria-describedby="o3">` by "03". The native tree printed both. The name now reads `"[redacted]"` and the description is dropped, with or without `redactInput`, as the DOM-produced tree already does. This holds when the list is hidden (a collapsed combobox, which Chromium still reads from), when the reference names a part of the option (`<span id="o3t">` inside it), and when the page repeats the option's id. The DOM-produced tree now withholds a reference to a part of such an option as well; it already withheld one to the option itself. The option keeps its own name in both trees. This changes the CLI's `tree`, `snapshot` and other native output, the MCP server's tree tools, and `@real-a11y-dev/testing`'s Playwright adapter with `{ tree: "native" }`; saved snapshots churn only on such names and descriptions. `inspector`, `react` and `storybook-addon` read only the DOM-produced tree, where the one change is the reference to a part of such an option.
