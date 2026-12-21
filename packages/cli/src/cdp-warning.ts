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
  const named = dropped.map((d) => `\`${d.key}\``);
  const list =
    named.length === 1
      ? named[0]
      : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
  const window = dropped.some((d) => d.reuses === "window");
  const session = dropped.some((d) => d.reuses === "session");
  const own =
    window && session ? "window and session" : window ? "window" : "session";
  let text = `real-a11y: warning: --cdp ignores ${list} from ${file} — it uses the attached browser's own ${own}.\n`;
  if (session) {
    text +=
      "  a browser that isn't signed in (a fresh remote one, say) audits the logged-out page.\n";
  }
  return text;
}
