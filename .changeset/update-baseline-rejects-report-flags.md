---
"@real-a11y-dev/cli": minor
---

`snapshot --update-baseline` no longer ignores `--format`, `--md` and `--only` without a word.

The command writes the baseline and no report, so those flags had nothing to shape. They were accepted and then ignored. Now each one exits `2` before the browser opens, naming the flag: `--update-baseline writes the baseline, not a report — --format json has nothing to shape`. This is the same rule `-o` already follows. A config's `defaults.format` is not applied to an `--update-baseline` run, so a config that sets it keeps working.

**Breaking change.** `snapshot --update-baseline` with `--format`, `--md` or `--only` used to exit `0` and now exits `2`. Drop the flag: the baseline file is the same either way.
