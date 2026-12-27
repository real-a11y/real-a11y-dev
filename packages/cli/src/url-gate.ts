/**
 * URL admission for CLI targets. The rule splits on who authored the string:
 * a positional shell argument (path or file: URL) is allowed without ceremony
 * — the human typing it is the authority and already has read access — while
 * config-supplied file: URLs (phase 2) require an explicit `--allow-file`,
 * because a PR can edit the config to point at `.git/config` and exfiltrate
 * it into a public comment.
 *
 * Not imported from mcp: `assertOpenableUrl` isn't in its export map, and the
 * arg-vs-config split is a genuinely different policy. `BrowserSession.open()`
 * still runs its own env-gated check internally, so after this gate approves a
 * file: target the command layer sets `REAL_A11Y_MCP_ALLOW_FILE=1` in-process
 * (index.ts deletes any ambient value at startup — an inherited shell var must
 * not widen the policy silently).
 */

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { redactUrl } from "@real-a11y-dev/snapshot";

import { CliError } from "./exit.js";

export type UrlSource = "arg" | "config";

const WEB_SCHEMES = new Set(["http", "https", "data"]);

function schemeOf(input: string): string | null {
  try {
    return new URL(input).protocol.replace(/:$/, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Bare-domain heuristic for the "did you mean https://…" hint. */
const DOMAINISH_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i;

const KNOWN_SCHEMES = new Set(["http", "https", "data", "file"]);

/**
 * host:port shorthand parses as a valid URL "scheme" (`localhost:3000` →
 * scheme "localhost", `example.com:8080` → scheme "example.com") — catch it
 * before trusting the parse, or the most common dev invocation dies with a
 * baffling "refusing to open a localhost: URL".
 */
const HOST_PORT_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*:\d+([/?#]|$)/i;

function suggestHttps(input: string): never {
  throw new CliError(
    `"${input}" is not a URL or an existing file.`,
    `did you mean https://${input} ?`,
  );
}

/**
 * Turn a CLI target into an absolute URL. Known-scheme URLs pass through;
 * everything else is treated as a local path or a typo'd URL. Single-letter
 * schemes are Windows drive paths (`new URL("C:\\site\\a.html")` parses as
 * scheme "c"), which must win over URL interpretation — the primary dev
 * machine is Windows.
 */
export function normalizeTarget(
  input: string,
  baseUrl?: string,
  /** The user typed this target (a positional), rather than a page list. */
  typed = false,
): string {
  const scheme = schemeOf(input);
  if (scheme && KNOWN_SCHEMES.has(scheme)) return input;
  if (baseUrl !== undefined) {
    return resolveAgainstBase(input, scheme, baseUrl, typed);
  }
  if (existsSync(input)) return pathToFileURL(resolve(input)).href;
  if (HOST_PORT_RE.test(input)) suggestHttps(input);
  // A real foreign scheme (ftp:, chrome:) — let the gate name it in its error.
  if (scheme && scheme.length > 1) return input;
  if (!scheme && DOMAINISH_RE.test(input)) suggestHttps(input);
  throw new CliError(`no such file: ${resolve(input)}`);
}

/**
 * A target with no scheme of its own, under `--base-url`: resolved against
 * the base by the URL Standard (`new URL(input, base)`), as Playwright's
 * `baseURL` does — so `/orders` drops a base path and `orders` keeps it.
 *
 * What a target means never depends on what is in the working directory: a
 * local file under a base URL is a `file:` URL. Three kinds of input are refused
 * rather than read as a path on the base, because each would open a page
 * nobody meant and could exit 0 on it:
 *
 * - a Windows drive path (`C:\site\a.html`) or anything with a backslash,
 *   which an http base reads as a slash (`\\nas\site` → `http://nas/site`);
 * - a bare domain (`www.example.com/pricing`), which would become a path on
 *   the base origin; write a relative path as `./…` or `/…`;
 * - a target the user typed (`localFile`) that names an existing file, which
 *   a config's `defaults.baseUrl` would otherwise turn into a web request.
 */
function resolveAgainstBase(
  input: string,
  scheme: string | null,
  baseUrl: string,
  localFile: boolean,
): string {
  if (HOST_PORT_RE.test(input)) suggestHttps(input);
  if (scheme && scheme.length > 1) return input;
  const shownBase = redactUrl(baseUrl);
  const shown = redactTarget(input);
  // Nothing to resolve: an empty target (an unset "$URL") or a scheme that
  // didn't parse (`https:`) would otherwise read as the base page itself.
  if (input.trim() === "" || (!scheme && /^[a-z][a-z0-9+.-]+:/i.test(input))) {
    throw new CliError(
      `"${shown}" is not a URL or a path to resolve against ${shownBase}`,
      "pass a path such as /orders, or a full URL",
    );
  }
  if (scheme || input.includes("\\")) {
    throw new CliError(
      `"${shown}" is a local path, and --base-url resolves every target without a scheme against ${shownBase}`,
      "pass it as a file: URL (file:///C:/…) to open the file",
    );
  }
  if (localFile && isFile(input)) {
    throw new CliError(
      `"${shown}" is a local file, and --base-url would read it as ${redactUrl(new URL(input, baseUrl).href)}`,
      `pass ${pathToFileURL(resolve(input)).href} to open the file, or the page's full URL`,
    );
  }
  if (DOMAINISH_RE.test(input.split(/[?#]/, 1)[0] ?? "")) {
    throw new CliError(
      `"${shown}" reads as a site, not a path on ${shownBase}`,
      `write https://${shown} for the site, or ./${shown} for a path under the base URL`,
    );
  }
  return new URL(input, baseUrl).href;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * `--base-url` (or `defaults.baseUrl`), checked: an absolute http(s) URL,
 * which may carry a path. Undefined when none is set. Checked whether or not
 * any target needs it, so a typo fails before a browser launches.
 */
export function baseUrlOf(flags: {
  readonly [flag: string]: unknown;
}): string | undefined {
  const raw = flags["base-url"];
  if (raw === undefined) return undefined;
  const value = typeof raw === "string" ? raw : "";
  let parsed: URL | undefined;
  try {
    parsed = new URL(value);
  } catch {
    parsed = undefined;
  }
  if (
    parsed === undefined ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:")
  ) {
    throw new CliError(
      `--base-url expects an http(s) URL like http://localhost:3000 — got "${redactTarget(value)}"`,
    );
  }
  return parsed.href;
}

const PLACEHOLDER_ORIGIN = "http://relative.invalid";

/**
 * Userinfo in the authority a target starts with (`//user:pw@`), also where
 * no parser reads it as one: after a scheme that didn't parse
 * (`ftp//user:pw@host`) or behind extra slashes (`foo:///user:pw@host`).
 * Anchored before the first `?` or `#`, so a URL inside a query parameter
 * (`?next=https://x&email=a@b`) is never mistaken for one.
 */
const LEADING_USERINFO_RE = /^([^?#\s]*?\/{2,})[^/?#@\s]*@/;

/**
 * A target as written, redacted as the URL it is or resolves to: userinfo
 * dropped, secret-looking query and fragment parameters masked, and a
 * credentialed URL inside a query parameter (`?next=https://u:pw@host`)
 * redacted too. `redactUrl` redacts only a string it can parse, so a
 * relative target (`/reset?token=…`, `//user:pw@host/x`) or one that doesn't
 * parse (`ftp//user:pw@host`) would keep its secret. A path stays as written,
 * so the label is the same on every origin.
 */
export function redactTarget(raw: string): string {
  // Stripped first, whatever follows: a leading `//user:pw@` is a secret
  // whether or not the rest of the target parses.
  const target = raw.replace(LEADING_USERINFO_RE, "$1");
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
    try {
      return redactUrl(new URL(target).href);
    } catch {
      return redactUrl(target);
    }
  }
  if (target.startsWith("//")) {
    let resolved: URL;
    try {
      resolved = new URL(target, `${PLACEHOLDER_ORIGIN}/`);
    } catch {
      return redactUrl(target);
    }
    return redactUrl(resolved.href).replace(/^http:/, "");
  }
  const cut = target.search(/[?#]/);
  if (cut < 0) return redactUrl(target);
  const tail = new URL(
    redactUrl(new URL(target.slice(cut), `${PLACEHOLDER_ORIGIN}/`).href),
  );
  redactNestedUrls(tail.searchParams);
  const kept = target.slice(cut).startsWith("?") ? tail.search || "?" : "";
  return redactUrl(target.slice(0, cut)) + kept + tail.hash;
}

/** A query parameter whose value is itself a URL with credentials keeps
 *  everything but them. */
function redactNestedUrls(params: URLSearchParams): void {
  for (const [key, value] of [...params]) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) continue;
    let nested: URL;
    try {
      nested = new URL(value);
    } catch {
      continue;
    }
    if (nested.username === "" && nested.password === "") continue;
    params.set(key, redactUrl(nested.href));
  }
}

export interface GateOptions {
  source: UrlSource;
  /** `--allow-file`: unlocks config-supplied file: targets (phase 2). */
  allowFile?: boolean;
}

/**
 * Admit or reject a normalized URL. Returns true when the target is a file:
 * URL the caller approved — the command layer uses that to unlock the
 * engine's internal gate for exactly this run.
 */
export function assertAllowedUrl(url: string, options: GateOptions): boolean {
  const scheme = schemeOf(url);
  if (scheme && WEB_SCHEMES.has(scheme)) return false;
  if (scheme === "file") {
    if (options.source === "arg" || options.allowFile) return true;
    throw new CliError(
      "file:// targets from a config file are disabled by default.",
      "pass --allow-file, or serve the build: npx serve ./dist",
    );
  }
  throw new CliError(
    `refusing to open a ${scheme ?? "invalid"}: URL — only http(s), data:, and file: targets are supported.`,
  );
}

/**
 * Belt-and-braces after navigation: Chromium natively refuses web→file:
 * redirects, but re-assert the scheme of wherever we actually landed before
 * extracting anything from it.
 */
export function assertFinalUrl(finalUrl: string, fileApproved: boolean): void {
  const scheme = schemeOf(finalUrl);
  if (scheme && WEB_SCHEMES.has(scheme)) return;
  if (scheme === "file" && fileApproved) return;
  throw new CliError(
    `navigation landed on a ${scheme ?? "invalid"}: URL — refusing to extract from it.`,
  );
}
