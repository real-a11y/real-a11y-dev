---
"@real-a11y-dev/cli": minor
"@real-a11y-dev/mcp": minor
---

Open a page in its readers' language and time zone: `locale` and `timezoneId` on MCP's `open_page`, and `--locale` / `--timezone-id` (config `defaults.locale` / `defaults.timezoneId`) on every CLI command that opens a page.

A page that formats dates, numbers or prices in the browser rendered them in the language and time zone of the machine running the tool, so the tree showed what the operator would hear, not the page's users. Both are handed to the browser context: `navigator.language`, `Accept-Language` and every `Intl` formatter follow the locale, and the clock follows the time zone.

```
open_page {"url":"…/appointment","locale":"fr-FR","timezoneId":"Asia/Tokyo"}
Opened …/appointment
Title: Appointment
Locale: fr-FR
Time zone: Asia/Tokyo

paragraph "Starts 16 janvier 2026 à 02:30 (Asia/Tokyo, fr-FR)"
```

- Like `device`, changing either on an open session (an MCP `session`, or a CLI `--session`) rebuilds the browser context, which starts a fresh page and drops what the earlier one held besides the configured storage state. MCP's `open_page` now says so whenever an emulation change did that, `device` and `viewport` included: `Context: rebuilt for the new emulation — cookies, storage and page state from earlier calls in this session are gone`. Before, a changed `device` dropped them without a word.
- A value that isn't a BCP 47 language tag or an IANA time zone is refused before the page opens (MCP: an error result; CLI: exit `2`), with an example of what to pass, and the open page is kept.
- Both are refused over a CDP attach (`REAL_A11Y_MCP_CDP`, `--cdp`), where the attached browser keeps its own language and time zone. A config default is dropped beside `--cdp` with the same warning as `device`, now naming the browser's own language and time zone.
- Chromium's own control names (a date field's "Day", "Month", "Year") still follow the browser's UI language, not the page's locale.
- MCP's `open_page` reply gains a `Locale:` and a `Time zone:` line only when they were passed, and the `Context:` line only on a rebuild; otherwise its output is unchanged, and so is every CLI command's.
