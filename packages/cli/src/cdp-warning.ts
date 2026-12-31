/** The stderr warning for the config defaults `--cdp` kept out of a run. */

import type { CdpDroppedDefault } from "./config.js";

/**
 * The stderr warning naming what `--cdp` dropped from `file` (the config's
 * name). Newline-ended; empty for an empty list.
 */
export function cdpDroppedDefaultsWarning(
  dropped: readonly CdpDroppedDefault[],
  file: string,
): string {
  const script = dropped.find((d) => d.reuses === "nothing");
  const scriptLine = script
    ? `real-a11y: warning: --cdp ignores \`${script.key}\` from ${file} — a config can't run a script in your own browser; pass --init-script to run one.\n`
    : "";
  const rest = dropped.filter((d) => d !== script);
  if (rest.length === 0) return scriptLine;
  return cdpReusedWarning(rest, file) + scriptLine;
}

/** {@link cdpDroppedDefaultsWarning}'s line for what the browser supplies. */
function cdpReusedWarning(
  dropped: readonly CdpDroppedDefault[],
  file: string,
): string {
  const list = listed(dropped.map((d) => `\`${d.key}\``));
  const session = dropped.some((d) => d.reuses === "session");
  // In this order whatever order the config sets them in, so one set of
  // dropped defaults always prints one line.
  const own = listed(
    (["window", "language", "time zone", "session"] as const).filter((kind) =>
      dropped.some((d) => d.reuses === kind),
    ),
  );
  let text = `real-a11y: warning: --cdp ignores ${list} from ${file} — it uses the attached browser's own ${own}.\n`;
  if (session) {
    text +=
      "  a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.\n";
  }
  return text;
}

/** `a`, `a and b`, `a, b and c`. */
function listed(items: readonly string[]): string {
  return items.length === 1
    ? items[0]!
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
