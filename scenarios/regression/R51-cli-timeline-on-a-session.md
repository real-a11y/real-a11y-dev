---
id: R51
suite: regression
scenario: "CLI `timeline start` / `stop` — focus moves and announcements between commands on a `--session`, kept across a navigation"
area: CLI
type: Automated
priority: P1
status: Active
validFrom: "cli ≥ 0.1.0-beta.15"
validUntil: ""
expected: "start prints nothing on stdout; a click between start and stop prints a click line, then its announcements and focus moves, in order, with no producer header (no click line before cli 0.1.0-beta.16); a link that navigates keeps the lines before it and ends with the navigation note (navigated: true in JSON); config redact patterns mask the lines and the JSON events, a click line's target included; a strict stop of a lax start prints nothing and exits 2; no --session exits 2; a status inserted holding its text prints {inserted}, one written into a status already there doesn't"
covers:
  - cli.commands.timeline
notion: "https://app.notion.com/p/4241c354b0b581ae8f5cec7446c08731"
---

## Steps

Build the CLI (`pnpm build`), then save as `drafts.html` beside a `next.html`
that holds `<main><h1>Next</h1></main>`:

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Drafts</title></head>
<body>
<main>
  <ul><li id="draft">Draft 1 <button id="del">Delete draft</button></li></ul>
  <button id="new">New draft</button>
  <a href="next.html">Next page</a>
  <p role="status" id="status"></p>
</main>
<button id="save">Save</button>
<script>
  document.getElementById("save").addEventListener("click", () => {
    document.querySelector("main").insertAdjacentHTML("beforeend", "<p role=status>Saved.</p>");
    document.getElementById("status").textContent = "Synced.";
  });
  document.getElementById("del").addEventListener("click", async () => {
    const status = document.getElementById("status");
    status.textContent = "Deleting…";
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById("draft").remove();
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById("new").focus();
    status.textContent = "Draft deleted.";
  });
</script>
</body></html>
```

With `U=file://$PWD/drafts.html` and `F="--session r50 --allow-file --no-config"`:

1. `real-a11y timeline start "$U" $F --root main`, then
   `real-a11y click "$U" $F --role button --name "Delete draft" -q`, then
   `real-a11y timeline stop $F`
2. `real-a11y timeline start "$U" $F --root main`,
   `real-a11y click "$U" $F --role link --name "Next page" -q`,
   `real-a11y timeline stop $F`
3. Step 2 again, with `--format json` on `stop`
4. Write `a11y.config.json` holding `{ "redact": ["Draft \\w+\\.", "Delete draft"] }` and run
   step 1 with `--config a11y.config.json` in place of `--no-config`, and
   `--format json` on `stop`
5. `real-a11y timeline start "$U" $F`, then `real-a11y timeline stop $F --redact-input`
6. `real-a11y timeline start "$U" --allow-file --no-config` (no `--session`)
7. `real-a11y session stop r50`, then `real-a11y timeline stop $F`
8. `real-a11y tree "$U" $F -q` (a fresh page), `real-a11y timeline start "$U" $F`,
   `real-a11y click "$U" $F --role button --name "Save" -q`,
   `real-a11y timeline stop $F`. Then `real-a11y session stop r50`, so the
   next `tree` opens a fresh page rather than reusing this one, and all of
   step 8 again, from `tree`, with `--format json` on `stop`

## Expected

- **1** — `start` exits `0` with an empty stdout (its progress line is on
  stderr). `stop` exits `0` and prints exactly:
  ```
  click     button "Delete draft"
  announce  status "Deleting…"
  focus     button "New draft"
  announce  status "Draft deleted."
  ```
  No producer header. There is no `focus button "Delete draft"` line: the
  CLI's `click` dispatches its events without moving focus to the button.
  Before cli 0.1.0-beta.16, which recorded no clicks, keys or typing, the
  `click` line is absent.
- **2** — the first line is `click     link "Next page"` (none before cli
  0.1.0-beta.16), and the last is
  `(a navigation ended the recording: the page moved to file://…/next.html, and the lines above came before it)`
- **3** — `pages[0].navigated` is `true`, `pages[0].end` is `"navigated"`,
  `pages[0].url` ends in `next.html`, and `pages[0].events` is an array
- **4** — neither the lines (`pages[0].timeline`) nor `pages[0].events` contain
  `Draft deleted.`; the announcement reads `[REDACTED]` in both. The click
  line reads `click     button "[REDACTED]"`, and its event's `target.name`
  `[REDACTED]` (cli ≥ 0.1.0-beta.16)
- **5** — exit `2`, empty stdout, stderr names `--redact-input was not set`;
  a `real-a11y timeline stop $F` after it still prints the recording
- **6** — exit `2`, stderr `timeline needs --session`
- **7** — the second command exits `2` with `no session "r50" is running`, and
  `real-a11y session list` shows no `r50`: nothing was launched to find that out
- **8** — `stop` prints the click, then both announcements, the inserted
  status flagged and the one written into a status already there not:
  ```
  click     button "Save"
  announce  status "Saved." {inserted}
  announce  status "Synced."
  ```
  In JSON, the first `announce` event in `pages[0].events` has
  `inserted: true` and the second has no `inserted` key. Before cli
  0.1.0-beta.16 the `click` line and its event are absent. A build before the flag prints the same two
  lines with no `{inserted}`

## Why this exists

Every other CLI view reads one moment. This is the only one that reads what
happened between two commands, so the order of its lines is its whole claim.
The recording lives in a page that outlives the command that started it, which
is new for the CLI: the lines leave the page as each block settles, so step 2
is the case that only works if they do. A recorder that handed its events over
only at `stop` would print nothing for it.

Step 4 guards the one path where text leaves without passing through a
serializer: the events carry page text from before the user's `redact`
patterns, so `--format json` must apply them itself.

Step 8 exists because the events cross from the page to Node through a
parser that rebuilds each one from the fields it knows: the first build of
the flag had the recorder set it and that parser drop it, so the CLI never
printed it, while every in-page suite passed.

## Notes

`timeline` is the second DOM holdout after `tabs` (ADR-0002): its names come
from this project's accessible-name computation, not Chromium's, so a focus
line can name an element differently from `tree`. Compare it to the `testing`
twin of the same flow, R49, not to `tree`.
