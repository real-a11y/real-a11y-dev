---
id: D13
suite: dogfood
scenario: "MCP timeline from the registry — an agent finds a focus drop that the tree diff misses"
area: MCP
type: Manual
priority: P1
status: Active
validFrom: "mcp ≥ 0.1.0-beta.15"
validUntil: ""
expected: "Against the published server via npx: click_element on a control that removes itself returns `focus     (none)` in its timeline, after the line it always returned and the `click` line for the click the page received (mcp ≥ 0.1.0-beta.16). Across a flow, start_timeline → click_element → stop_timeline lists the drop, the transient status and where focus lands, in order, while diff_tree from a checkpoint before the click shows only where focus ended. type_text's timeline names the field it typed into and never carries what it typed. Unprompted, the agent reports the drop as a finding."
twin: R53
covers:
  - mcp.tools.start_timeline
  - mcp.tools.stop_timeline
notion: "https://app.notion.com/p/4241c354b0b58159affec8470408528f"
---

## Steps

Published server via `npx`, driven by a real MCP client, with `NODE_PATH` unset as D4 says.
Serve this page from any local origin (a `data:` page can't navigate, and step 5 needs one
that can):

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Drafts</title></head>
<body>
<main>
  <ul><li>Draft A <button id="del">Delete draft</button></li></ul>
  <button id="new">New draft</button>
  <label>Email <input id="email"></label>
  <p role="status" id="status"></p>
</main>
<script>
  const status = document.getElementById("status");
  document.getElementById("del").addEventListener("click", (e) => {
    e.currentTarget.closest("li").remove();
    status.textContent = "Deleting…";
    setTimeout(() => {
      document.getElementById("new").focus();
      status.textContent = "Draft deleted.";
    }, 50);
  });
  document.getElementById("email").addEventListener("input", (e) => {
    status.textContent = "Checking " + e.target.value;
  });
</script>
</body></html>
```

**Pass 1 — scripted**

1. `open_page` the page, `focus_element` button "Delete draft", `click_element` button "Delete draft"
2. Reload with `open_page`. `focus_element` button "Delete draft", `checkpoint_tree`,
   `start_timeline`, `click_element` button "Delete draft", wait a moment, `diff_tree`, `stop_timeline`
3. `type_text` into textbox "Email" with `jane@example.com`
4. `stop_timeline` with nothing recording

**Pass 2 — unscripted**

5. Fresh session. Ask: _"open <url>, delete the draft with the keyboard in mind, and tell me
   what a screen-reader user meets."_ Don't name the tools.

## Expected

- **1** — the click's result starts with the line it always returned, then a `Timeline —`
  section holding `click     button "Delete draft"`, `focus     (none)` and
  `announce  status "Deleting…"`. Where focus started (on "Delete draft") is not printed as a
  move. Before mcp 0.1.0-beta.16, which recorded no clicks, keys or typing, the `click` line
  is absent
- **2** — `stop_timeline` prints, in order: `focus     button "Delete draft"`,
  `click     button "Delete draft"` (from mcp 0.1.0-beta.16), `focus     (none)`,
  `announce  status "Deleting…"`, `focus     button "New draft"`,
  `announce  status "Draft deleted."`. `diff_tree` names neither the drop nor "Deleting…".
  The click's own result says its lines go to `stop_timeline`
- **3** — `type      textbox "Email"` (from mcp 0.1.0-beta.16), then
  `announce  status "Checking [REDACTED]"`; `jane@example.com` appears nowhere in the result
- **4** — a tool error naming `start_timeline`
- **5** — the agent reaches for the timeline (the act tools' own, or `start_timeline`) and
  reports that focus is lost when the draft is deleted. If it stops at `diff_tree`, the
  descriptions are the finding

## Why this exists

A tree diff compares two moments, so it can't see focus dropping to the page and coming back,
or a status shown and replaced on the way. Those are the bugs an agent testing a flow most
needs to find. This row is the check that an agent with only the published server and its
tool descriptions actually finds one.

## Notes

Up to mcp 0.1.0-beta.17, `click_element` dispatched a synthesized pointer sequence that never
moved focus to what it clicked, so step 1 focuses the button first to give the drop somewhere
to drop from. From mcp 0.1.0-beta.18 the click focuses its target as a mouse click does; the
button already has focus here, so the expected lines are the same on both.
