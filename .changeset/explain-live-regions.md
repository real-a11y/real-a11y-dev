---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

The structural summary (`diff --explain` in `cli`, the structural summary of `diff_findings` and `diff_checkpoints` in `mcp`) now names a live region that appears, goes away or changes its text, instead of counting it in `Other content changed`:

```
· Status message added: "Order placed."
· Alert removed: "Payment failed."
· Status message changed: (no text on its line) → "Order placed."
```

- **Which regions:** the roles that are live regions by default in WAI-ARIA 1.2: `alert`, `status` (which `<output>` maps to), `log`, `timer` and `marquee`. An element made live only by `aria-live` stays in the rollup, since a tree line carries no live property.
- **The text** is the quoted string on the region's own line. In JSON it is `text` on `live-region-added` and `live-region-removed`, and `from` / `to` on `live-region-changed` (`""` when the line has none). It isn't always an accessible name: Chromium leaves these roles unnamed unless the author names them, and the line shows the text beneath. A region whose text sits on child lines reads `(no text on its line)`, and a line added inside a region (a `log` gaining an entry) is still counted in the rollup.
- **Changed, not added and removed,** only when one region of that role changed on each side. With several, each side is listed rather than guessing which became which.
- **Values:** on a snapshot or checkpoint captured with values, a value printed on the line is not part of the text, and a region whose value alone changed stays in the rollup. On one captured without, the whole quoted string is the text.
- **States:** a region whose `{…}` states changed along with its text (`{busy}` cleared as the message arrived) gets a `state-changed` statement too.
- **What it claims:** a change between the two captures, not an announcement. Whether one was made is what the timeline records.

New `kind` values `live-region-removed`, `live-region-added` and `live-region-changed`, sorted after `focus-stop-added`, and a new optional `text` field on a statement. Not breaking: `kind` is a union a consumer keys on, and a statement that was the rollup's is now its own. A saved `--format json` or `md` report of a page whose live regions changed reads differently.
