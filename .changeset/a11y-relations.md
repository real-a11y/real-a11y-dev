---
"@real-a11y-dev/testing": patch
"@real-a11y-dev/inspector": patch
"@real-a11y-dev/react": patch
"@real-a11y-dev/storybook-addon": patch
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

Resolve `aria-controls`, `aria-details`, `aria-errormessage`, `aria-flowto` and `aria-activedescendant` to the ids of the nodes they name, in both producers, as a new optional `a11y.relations` field. Neither producer carried them: the DOM producer kept a raw `aria-controls` string, and Chromium's tree sent them as `relatedNodes` that the native reader dropped, so a test could not ask what a disclosure button controls, and the one trace of an arrow key in a combobox (`aria-activedescendant` moving, with DOM focus staying put) was invisible to a tree diff.

```ts
const combo = findByRole(tree, "combobox", { name: "Country" });
combo.a11y.relations;
// { controls: ["sn-12"], activedescendant: ["sn-14"] }
```

Each key holds a list of node ids of the same tree, in author order with duplicates kept (`aria-controls="a nope b a"` gives `[a, b, a]`); `activedescendant` holds at most one. A key is absent when no target resolves, and `relations` is absent when no key is set. A target that is hidden (`display:none`, `hidden`, `aria-hidden`, `visibility:hidden`, `inert`), missing, outside the tree's root or in another id scope (a shadow root's ids are its own) is dropped. `errormessage` is set only while the source is invalid. A link to one item of a withheld choice is dropped under any key (`aria-activedescendant`, and `aria-controls` naming the chosen option), in strict mode too; a link to the popup around the items stays. ARIA element reflection (`el.ariaControlsElements = [...]`) is followed by Chromium and not by the DOM producer, as for every other reference it resolves.

What this changes for you:

- **Tree diffs:** `a11yDiff`, `diffTrees` and `flow().expectChanges` report a change to a relation, with its targets named by role and name, never by id: `~ combobox "Country": a11y.relations.activedescendant option "Spain" → option "France"`, and `(none)` for a key that appears or goes. A committed diff snapshot that covers an arrow key in a combobox, listbox or grid now has this line, and needs re-recording.
- **New `generic` rows:** a `generic` that is the source or a target of a relation it resolves is no longer folded away in either producer, since a reference needs an accessible object to point at and Chromium exposes it. A disclosure button's panel (`<div id="p">` with `aria-controls="p"` on its trigger) now shows as a `generic` row. Saved tree snapshots of pages with such markup gain those rows, and need re-recording. Printed text carries no relation itself.
- **Controls links:** the panels' controls links and `buildControlsIndex` read the resolved `controls`, so two shadow roots that both use `id="x"` no longer collide.
- **`cli` / `mcp`:** `a11y.relations` is in the tree they read from Chromium; the new generic rows show in their output.

Breaking change judgement (`docs/STABILITY.md`): none. `A11yInfo.relations` is a new optional field, so no existing read breaks, and the tree text, the snapshot grammar and every existing key are unchanged. The new `generic` rows and diff lines are output churn for committed snapshots, which a patch release may carry as the previous slices of this work did.
