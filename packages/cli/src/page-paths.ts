/**
 * The path-valued keys a page entry carries of its own — in a11y.config.json's
 * `urls`, and in `A11Y_PAGES` — each a path resolved against a directory, or
 * `null` to leave the run's default out of that page.
 */

import { resolve } from "node:path";

import { CliError } from "./exit.js";

/**
 * A page entry's own `storageState`: a non-empty path, resolved against `dir`
 * (the config's directory, as `defaults.storageState` is), or `null` for
 * "signed out". Shared by the config and `A11Y_PAGES`.
 */
export function parsePageStorageState(
  v: unknown,
  where: string,
  dir: string,
): string | null {
  if (v === null) return null;
  if (typeof v !== "string" || v.length === 0) {
    throw new CliError(
      `${where} must be a path to a saved session, or null to read the page signed out`,
      "create one with: real-a11y login <url> --save <file>",
    );
  }
  return resolve(dir, v);
}

/**
 * A page entry's own `initScript`: a non-empty path, resolved against `dir`
 * (the config's directory, as `defaults.initScript` is), or `null` to leave
 * `defaults.initScript` out of the page. Shared by the config and
 * `A11Y_PAGES`.
 */
export function parsePageInitScript(
  v: unknown,
  where: string,
  dir: string,
): string | null {
  if (v === null) return null;
  if (typeof v !== "string" || v.length === 0) {
    throw new CliError(
      `${where} must be a path to a script, or null to leave defaults.initScript out of the page`,
    );
  }
  return resolve(dir, v);
}
