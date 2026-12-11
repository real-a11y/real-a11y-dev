---
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": minor
"@real-a11y-dev/testing": patch
---

The CLI says so when a modal dialog made the audit skip the missing-`<h1>` and missing-`<main>` checks, in every format, and `diff` no longer reads a skipped check as a fixed finding.

While a modal dialog is open, Chromium's tree holds only the dialog, so those two checks can't run. The audit now skips them (the testing and MCP entry on skipped checks has the detail). In the CLI, each skip is shown in its format's own way:

- **`audit` and `inspect`:** a `Skipped: Not checked: Missing <h1> — …` line under the page. In `--format json` it is a `skipped` array on the page, and under GitHub Actions a `::notice` annotation and a line in the job summary.
- **`snapshot`:** the artifact records each page's skips as an optional `skipped` array of `{ rule, message }`; an artifact without it stays valid. `--md` prints a `- Skipped: …` line. `--format junit` writes a `<testcase>` with `<skipped/>`. `--format jsonl` writes one line per skip, flagged `"skipped": true`, with no severity or fingerprint. `--format sarif` writes a `level: "note"` entry in `invocations[0].toolExecutionNotifications`, tied to its rule, not a result.
- **The gate:** a skip is not a finding. It never counts in the totals and never trips `--fail-on`.
- **Baselines:** an entry for a check the capture skipped is neither reported stale nor pruned by `--update-baseline`. It is kept as it is, note included.
- **`diff`:** a check one side skipped is left out of both sides and listed as `not compared: Missing <h1> — the check was skipped on the PR (a modal dialog was open), so it reads as neither fixed nor new`. In `--format json` it is `notCompared` on the page. A base with a real `Missing <h1>` no longer reads as fixed by a PR captured with a dialog open, and the reverse no longer reads as new or fails the gate.

**`@real-a11y-dev/mcp`:** `export_checkpoint` writes a checkpoint's skips into the artifact and `import_checkpoint` restores them, so a checkpoint captured with a dialog open exports again instead of being refused. `diff_findings` and `diff_checkpoints` print the same `Not compared: …` lines as before, now from the shared diff.

**`@real-a11y-dev/testing`:** it bundles the audit engine, which gains an internal one-pass entry point used by the CLI and MCP. Its own output doesn't change.
