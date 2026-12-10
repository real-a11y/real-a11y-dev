---
"@real-a11y-dev/cli": minor
---

`snapshot --update-baseline` no longer drops `-o` without a word.

The command writes the baseline and no report, so `-o` had nothing to write. It was accepted and then ignored, and the baseline went to the default path instead. Now `--update-baseline -o <file>` exits `2` before the browser opens, with a pointer to `--baseline <file>`, the flag that chooses where the baseline goes. That is also the path the gating run reads it back from. `A11Y_SNAPSHOT_OUT` only gets a warning on stderr, since a CI job often sets it once for every step.

The baseline write now prints one line, `baseline <absolute path>: +N new, -N stale`. The old line gave the path as typed, and a second `report written to …` line misnamed the baseline as a report. Where the baseline goes is unchanged: `--baseline`, else the config's `defaults.baseline` (relative to the config file), else `.a11y-baseline.json` in the working directory.

**Breaking change.** `snapshot --update-baseline -o <file>` used to exit `0` and now exits `2`. Drop `-o`, and pass `--baseline <file>` if the baseline should go somewhere other than the default. A script that parses the stderr line now gets an absolute path.
