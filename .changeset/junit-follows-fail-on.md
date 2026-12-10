---
"@real-a11y-dev/cli": minor
---

`snapshot --format junit` now writes a `<failure>` only for a finding that fails the run, so the test report and the exit code agree.

Before, every unsuppressed finding was a `<failure>`. With `--fail-on error`, a page with only warnings exited `0` while a CI test report built from the same file (Jenkins, GitLab, Azure DevOps) showed failed tests. Now a finding below `--fail-on` is a `<skipped>` case, as a baselined finding already was, with a message that says why:

```xml
<testcase name="heading-order" classname="https://example.com/">
  <skipped message="below --fail-on error (warning): Missing &lt;h1&gt;: … [v1:…]"/>
</testcase>
```

It stays in the report and in the `skipped` counters. The cases that still fail keep their severity in `type`, and the `tests`, `failures` and `skipped` counts on each `<testsuite>` and on `<testsuites>` follow the change. With `--fail-on warning` every unsuppressed finding still fails. With no gate (`--fail-on never`, `snapshot`'s default) the report is the only verdict, so every unsuppressed finding still fails too. `sarif`, `json`, `jsonl` and `md` are unchanged.

**Breaking change.** Only `--format junit` with `--fail-on error` changes: warnings move from `failures` to `skipped`. If your CI relied on the JUnit report failing on warnings while the exit code didn't, pass `--fail-on warning`, which makes both fail on them.
