---
"@real-a11y-dev/cli": patch
"@real-a11y-dev/mcp": patch
---

`--verbose` now names the browser on every path, in one `browser:` line printed before the launch, so it is still there when the launch fails:

- `browser: <path> (from --chrome-path)` and `browser: <path> (from REAL_A11Y_CHROME_PATH)`. These used to say "Chrome for Testing", which an override need not be.
- `browser: <path> (Chrome for Testing, from real-a11y install)`.
- `browser: Playwright <version>'s own Chromium headless shell (no real-a11y install in <cache>)`, new, and with `--headful`, `browser: <path> (Playwright <version>'s own Chromium; no real-a11y install in <cache>)`. With no installed browser the CLI used to print nothing, and that is the case where a Playwright revision mismatch ("Executable doesn't exist") turns up. Headless, Playwright doesn't expose its headless shell's path, so the line names the Playwright version, which pins the revision. Headful, the path is the one Playwright expects, whether or not it is downloaded.
- `browser: the one already running, attached over --cdp (no binary chosen)`, new. It names no endpoint.

`login --verbose` now prints the line too: `login` never passed `--verbose` to the browser it opens.

The old `using Chrome for Testing at <path> (source: <source>)` line is gone. If a script greps stderr for it, match `browser: ` instead.

The docs (`real-a11y install --help`, the CLI README, and the MCP page and server header) now give the browser cache directory for each platform. They used to give only the Linux one: `~/Library/Caches/real-a11y` on macOS, `%LOCALAPPDATA%\real-a11y` on Windows, `$XDG_CACHE_HOME/real-a11y` (else `~/.cache/real-a11y`) on Linux, and `REAL_A11Y_BROWSERS_DIR` overrides all three.

`@real-a11y-dev/mcp` bundles the shared browser code that changed and its header comment now gives the same per-platform paths. Its own output does not change.
