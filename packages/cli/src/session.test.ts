import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CHROME_MANIFEST_VERSION,
  type BrowserSession,
} from "@real-a11y-dev/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CliError } from "./exit.js";
import {
  cliPackageRoot,
  installCommand,
  readPlaywrightVersion,
} from "./playwright-resolve.js";
import {
  browserLine,
  createSession,
  nativeTree,
  openPage,
  proxyFromEnv,
  snapshotPage,
} from "./session.js";

function fakeSessionThatThrows(message: string): BrowserSession {
  return {
    open: async () => {
      throw new Error(message);
    },
  } as unknown as BrowserSession;
}

describe("openPage — error catalog", () => {
  it("maps a missing browser to a real-a11y install hint", async () => {
    const session = fakeSessionThatThrows(
      "browserType.launch: Executable doesn't exist at /some/path",
    );
    const err = await openPage(session, "https://example.com", {}, false).then(
      () => {
        // `.catch` alone types this `ResolvedValue | CliError`, so the old
        // `const err: CliError` annotation was false on the success path — and
        // reported it as "expected {…} to be an instance of CliError", which
        // names the wrong problem. Rejecting here says what actually went
        // wrong and leaves the variable genuinely a CliError.
        throw new Error("expected the call to reject, but it resolved");
      },
      (e: unknown) => e as CliError,
    );
    expect(err).toBeInstanceOf(CliError);
    expect(err.message).toBe("No browser is downloaded yet.");
    // The install command for this layout, never the unscoped
    // `npx real-a11y` outside a project, nor `npx playwright install
    // chromium`, which fetches some other Playwright's revision.
    expect(err.hint).toBe(
      `${installCommand()}  (CI on Linux may also need: npx playwright install-deps chromium)`,
    );
  });

  it("maps a shared-library load failure to an install-deps hint", async () => {
    const session = fakeSessionThatThrows(
      "error while loading shared libraries: libnss3.so: cannot open shared object file",
    );
    const err = await openPage(session, "https://example.com", {}, false).then(
      () => {
        // `.catch` alone types this `ResolvedValue | CliError`, so the old
        // `const err: CliError` annotation was false on the success path — and
        // reported it as "expected {…} to be an instance of CliError", which
        // names the wrong problem. Rejecting here says what actually went
        // wrong and leaves the variable genuinely a CliError.
        throw new Error("expected the call to reject, but it resolved");
      },
      (e: unknown) => e as CliError,
    );
    expect(err).toBeInstanceOf(CliError);
    expect(err.hint).toMatch(/install-deps/);
  });

  it("maps a broken configured binary to a --force reinstall hint", async () => {
    const session = fakeSessionThatThrows("Failed to launch chrome!");
    const err = await openPage(session, "https://example.com", {}, false).then(
      () => {
        // `.catch` alone types this `ResolvedValue | CliError`, so the old
        // `const err: CliError` annotation was false on the success path — and
        // reported it as "expected {…} to be an instance of CliError", which
        // names the wrong problem. Rejecting here says what actually went
        // wrong and leaves the variable genuinely a CliError.
        throw new Error("expected the call to reject, but it resolved");
      },
      (e: unknown) => e as CliError,
    );
    expect(err).toBeInstanceOf(CliError);
    expect(err.hint).toContain(`re-run: ${installCommand()} --force`);
  });

  it("names this layout's install command for a --chrome-path that isn't there", async () => {
    const err = await createSession({
      chromePath: "/definitely/not/a/chrome",
    }).then(
      () => {
        throw new Error("expected the call to reject, but it resolved");
      },
      (e: unknown) => e as CliError,
    );
    expect(err).toBeInstanceOf(CliError);
    expect(err.hint).toBe(
      `re-run: ${installCommand()} — or fix/unset --chrome-path / REAL_A11Y_CHROME_PATH.`,
    );
  });

  it("leaves the binary alone in CDP mode: a missing one is not read", async () => {
    vi.stubEnv("REAL_A11Y_CHROME_PATH", "/definitely/not/a/chrome/either");
    try {
      const session = await createSession({
        cdp: "http://127.0.0.1:9",
        chromePath: "/definitely/not/a/chrome",
      });
      await expect(session.close()).resolves.toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // `--verbose` names the browser on every path, the fallback included: the
  // fallback is where a Playwright revision mismatch bites, and it used to
  // print nothing at all.
  describe("--verbose names the browser", () => {
    function captureBrowserLines(): {
      lines: () => unknown[];
      restore: () => void;
    } {
      const write = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      return {
        // Only this line: a runtime warning on stderr is not what is pinned.
        lines: () =>
          write.mock.calls
            .map(([chunk]) => chunk)
            .filter((chunk) => String(chunk).startsWith("browser: ")),
        restore: () => write.mockRestore(),
      };
    }

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("prints nothing without --verbose", async () => {
      const stderr = captureBrowserLines();
      try {
        // Any file that exists: nothing launches until a page is opened.
        const quiet = await createSession({ chromePath: process.execPath });
        await quiet.close();
        expect(stderr.lines()).toEqual([]);
      } finally {
        stderr.restore();
      }
    });

    it("names --chrome-path as the source, not Chrome for Testing", async () => {
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({
          chromePath: process.execPath,
          verbose: true,
        });
        await session.close();
        expect(stderr.lines()).toEqual([
          `browser: ${process.execPath} (from --chrome-path)\n`,
        ]);
      } finally {
        stderr.restore();
      }
    });

    it("names REAL_A11Y_CHROME_PATH as the source", async () => {
      vi.stubEnv("REAL_A11Y_CHROME_PATH", process.execPath);
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({ verbose: true });
        await session.close();
        expect(stderr.lines()).toEqual([
          `browser: ${process.execPath} (from REAL_A11Y_CHROME_PATH)\n`,
        ]);
      } finally {
        stderr.restore();
      }
    });

    it("names Chrome for Testing when real-a11y install put it there", async () => {
      const cache = mkdtempSync(join(tmpdir(), "real-a11y-cache-"));
      writeFileSync(
        join(cache, "chrome-manifest.json"),
        JSON.stringify({
          manifestVersion: CHROME_MANIFEST_VERSION,
          buildId: "151.0.7922.47",
          channel: "stable",
          platform: "linux",
          // Any file that exists stands in for the downloaded binary.
          executablePath: process.execPath,
          installedAt: "2026-12-26T00:00:00.000Z",
        }),
      );
      vi.stubEnv("REAL_A11Y_CHROME_PATH", "");
      vi.stubEnv("REAL_A11Y_BROWSERS_DIR", cache);
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({ verbose: true });
        await session.close();
        expect(stderr.lines()).toEqual([
          `browser: ${process.execPath} (Chrome for Testing, from real-a11y install)\n`,
        ]);
      } finally {
        stderr.restore();
        rmSync(cache, { recursive: true, force: true });
      }
    });

    it("names Playwright's headless shell and the empty cache when nothing is installed", async () => {
      const cache = mkdtempSync(join(tmpdir(), "real-a11y-empty-cache-"));
      vi.stubEnv("REAL_A11Y_CHROME_PATH", "");
      vi.stubEnv("REAL_A11Y_BROWSERS_DIR", cache);
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({ verbose: true });
        await session.close();
        // Headless launches Playwright's headless shell, whose path Playwright
        // doesn't expose; its version pins the shell's revision instead.
        expect(stderr.lines()).toEqual([
          `browser: Playwright ${readPlaywrightVersion()}'s own Chromium headless shell (no real-a11y install in ${cache})\n`,
        ]);
      } finally {
        stderr.restore();
        rmSync(cache, { recursive: true, force: true });
      }
    });

    it("names the Chromium Playwright will launch headful, downloaded or not", async () => {
      const cache = mkdtempSync(join(tmpdir(), "real-a11y-empty-cache-"));
      vi.stubEnv("REAL_A11Y_CHROME_PATH", "");
      vi.stubEnv("REAL_A11Y_BROWSERS_DIR", cache);
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({ verbose: true, headful: true });
        await session.close();
        // A missing one is the mismatch this line exists to show.
        const { chromium } = await import("playwright");
        expect(stderr.lines()).toEqual([
          `browser: ${chromium.executablePath()} (Playwright ${readPlaywrightVersion()}'s own Chromium; no real-a11y install in ${cache})\n`,
        ]);
      } finally {
        stderr.restore();
        rmSync(cache, { recursive: true, force: true });
      }
    });

    it("says the path is unknown, rather than failing, when Playwright can't name one", () => {
      expect(
        browserLine({
          kind: "playwright",
          headless: false,
          playwrightVersion: "1.63.0",
          cacheDir: "/cache",
        }),
      ).toBe(
        "browser: Playwright 1.63.0's own Chromium, path unknown (no real-a11y install in /cache)\n",
      );
    });

    it("says the browser is attached over --cdp, and never prints the endpoint", async () => {
      const stderr = captureBrowserLines();
      try {
        const session = await createSession({
          cdp: "http://user:secret@127.0.0.1:9",
          verbose: true,
        });
        await session.close();
        expect(stderr.lines()).toEqual([
          "browser: the one already running, attached over --cdp (no binary chosen)\n",
        ]);
      } finally {
        stderr.restore();
      }
    });
  });

  it("reads that layout from the session's cwd, not the process's", async () => {
    // A project whose node_modules links to the running CLI, as an install
    // there would, so `npx real-a11y` reaches it from the project.
    const project = mkdtempSync(join(tmpdir(), "real-a11y-session-cwd-"));
    const link = join(project, "node_modules", "@real-a11y-dev", "cli");
    mkdirSync(join(link, ".."), { recursive: true });
    // A junction needs no privilege on Windows; elsewhere the type is ignored.
    symlinkSync(cliPackageRoot(), link, "junction");
    try {
      const err = await createSession({
        chromePath: "/definitely/not/a/chrome",
        cwd: project,
      }).then(
        () => {
          throw new Error("expected the call to reject, but it resolved");
        },
        (e: unknown) => e as CliError,
      );
      expect(err).toBeInstanceOf(CliError);
      expect(err.hint).toBe(
        "re-run: npx real-a11y install — or fix/unset --chrome-path / REAL_A11Y_CHROME_PATH.",
      );
    } finally {
      // The link first, so removing the project can't reach into the CLI.
      unlinkSync(link);
      rmSync(project, { recursive: true, force: true });
    }
  });
});

// A failed navigation used to get one hint for every cause: "is the server
// running? Try --wait-until …". That is timeout advice, and it sent people to
// tune timeouts when the real answer was a typo'd hostname or a port Chrome
// refuses (both hit during CLI dogfooding).
describe("openPage — navigation hints name the failure", () => {
  async function hintFor(message: string): Promise<string | undefined> {
    const session = fakeSessionThatThrows(message);
    const err = await openPage(session, "https://example.com", {}, false).then(
      () => {
        throw new Error("expected the call to reject, but it resolved");
      },
      (e: unknown) => e as CliError,
    );
    expect(err).toBeInstanceOf(CliError);
    return err.hint;
  }

  it.each([
    [
      "DNS",
      "page.goto: net::ERR_NAME_NOT_RESOLVED at https://no-such-host.invalid/",
      /hostname does not resolve/,
    ],
    [
      "unsafe port",
      "page.goto: net::ERR_UNSAFE_PORT at http://127.0.0.1:1/",
      /refuses to connect on this port/,
    ],
    [
      "connection refused",
      "page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:4000/",
      /nothing is listening there/,
    ],
    [
      "offline",
      "page.goto: net::ERR_INTERNET_DISCONNECTED at https://example.com/",
      /network is unreachable/,
    ],
    [
      "TLS",
      "page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://self-signed.example/",
      /TLS certificate was rejected/,
    ],
    [
      "redirect loop",
      "page.goto: net::ERR_TOO_MANY_REDIRECTS at https://example.com/app",
      /redirects in a loop/,
    ],
    [
      "reset",
      "page.goto: net::ERR_EMPTY_RESPONSE at http://localhost:8443/",
      /closed the connection without answering/,
    ],
  ])(
    "names a %s failure instead of talking about timeouts",
    async (_label, message, expected) => {
      const hint = await hintFor(message);
      expect(hint).toMatch(expected);
      expect(hint).not.toMatch(/--wait-until/);
    },
  );

  it("names the proxy's env vars for a proxy failure, not a --proxy flag", async () => {
    // There is no --proxy flag: the proxy comes from HTTPS_PROXY and NO_PROXY.
    const hint = await hintFor(
      "page.goto: net::ERR_PROXY_CONNECTION_FAILED at http://localhost:8712/",
    );
    expect(hint).toMatch(/HTTPS_PROXY/);
    expect(hint).toMatch(/NO_PROXY/);
    expect(hint).not.toMatch(/--proxy/);
  });

  it("keeps the wait-until hint for a genuine timeout", async () => {
    expect(
      await hintFor(
        'page.goto: Timeout 30000ms exceeded.\n=========================== logs ===========================\nnavigating to "http://localhost:3000/", waiting until "load"',
      ),
    ).toMatch(/--wait-until domcontentloaded or --timeout 60000/);
  });

  it("keeps the wait-until hint for an unrecognised failure", async () => {
    expect(await hintFor("page.goto: something new went wrong")).toMatch(
      /is the server running\?/,
    );
  });
});

it("ignores a full net::ERR_ token echoed back from the URL itself", async () => {
  const session = fakeSessionThatThrows(
    "page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/search?q=net::ERR_NAME_NOT_RESOLVED",
  );
  const err = await openPage(session, "http://localhost:3000/", {}, false).then(
    () => {
      throw new Error("expected the call to reject, but it resolved");
    },
    (e: unknown) => e as CliError,
  );
  expect(err.hint).toMatch(/nothing is listening there/);
});

it("ignores an ERR_ token echoed back from the URL itself", async () => {
  const session = fakeSessionThatThrows(
    "page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/search?q=ERR_NAME_NOT_RESOLVED",
  );
  const err = await openPage(session, "http://localhost:3000/", {}, false).then(
    () => {
      throw new Error("expected the call to reject, but it resolved");
    },
    (e: unknown) => e as CliError,
  );
  expect(err.hint).toMatch(/nothing is listening there/);
});

describe("proxyFromEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Every proxy variable unset, then the given ones set. Unset rather than
  // empty, since an empty value is not nullish and would hide the lowercase
  // spelling behind it; and all unset first, since Windows treats the two
  // spellings as one variable, so unsetting `https_proxy` after setting
  // `HTTPS_PROXY` would undo it.
  function stubProxyEnv(env: Record<string, string>): void {
    for (const name of [
      "HTTPS_PROXY",
      "https_proxy",
      "HTTP_PROXY",
      "http_proxy",
      "NO_PROXY",
      "no_proxy",
    ]) {
      vi.stubEnv(name, undefined);
    }
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  }

  it("reads the proxy, its credentials and NO_PROXY from the environment", () => {
    stubProxyEnv({
      HTTPS_PROXY: "http://user:p%40ss@proxy.corp.example:3128",
      NO_PROXY: "localhost,.corp.example",
    });
    // NO_PROXY goes on as it is: BrowserSession is what keeps the loopback
    // hosts it names off the proxy, for every caller.
    expect(proxyFromEnv()).toEqual({
      server: "http://proxy.corp.example:3128",
      username: "user",
      password: "p@ss",
      bypass: "localhost,.corp.example",
    });
  });

  it("falls back to the lowercase no_proxy", () => {
    stubProxyEnv({
      HTTPS_PROXY: "http://proxy.corp.example:3128",
      no_proxy: ".corp.example",
    });
    expect(proxyFromEnv()).toEqual({
      server: "http://proxy.corp.example:3128",
      bypass: ".corp.example",
    });
  });

  it("returns nothing without a proxy in the environment", () => {
    stubProxyEnv({ NO_PROXY: "localhost" });
    expect(proxyFromEnv()).toBeUndefined();
  });
});

describe("what a read leaves out", () => {
  const refusal = (read: Promise<unknown>) =>
    read.then(
      () => {
        throw new Error("expected the read to reject, but it resolved");
      },
      (err: unknown) => err as CliError,
    );
  const views = { findings: [], tree: "", outline: "", tabOrder: "" };
  const reporting = (exclude: unknown) =>
    ({
      snapshot: async () => ({ ...views, exclude }),
    }) as unknown as BrowserSession;

  it("is named in an in-page read by our own selectors, never the page's", async () => {
    // The in-page walk reports from the page's own realm, which could put
    // anything there. Only the counts are read, against what was asked.
    const read = (reported: unknown, exclude?: string[]) =>
      snapshotPage(reporting(reported), "body", { exclude }).then(
        (snapshot) => snapshot.exclude,
      );
    expect(
      await read(
        [
          { selector: "#a", elements: 2 },
          { selector: "::error::forged", elements: 9 },
        ],
        ["#a", "#b"],
      ),
    ).toEqual([
      { selector: "#a", elements: 2 },
      { selector: "#b", elements: 0 },
    ]);
    const long = `#a${", #b".repeat(400)}`;
    expect(await read([{ selector: long, elements: 3 }], [long])).toEqual([
      { selector: long, elements: 3 },
    ]);
    expect(
      await read([null, { selector: "#a", elements: -1 }], ["#a"]),
    ).toEqual([{ selector: "#a", elements: 0 }]);
    expect(await read("nonsense", ["#a"])).toEqual([
      { selector: "#a", elements: 0 },
    ]);
    expect(await read([{ selector: "#a", elements: 2 }])).toBeUndefined();
  });

  it("is refused the same way by either producer when it is no selector", async () => {
    const native = Object.assign(new Error('Invalid exclude: "((".'), {
      name: "NativeExcludeError",
    });
    const inPage = new Error(
      'page.evaluate: Error: Invalid exclude: "((".\n    at <anonymous>:1:1',
    );
    const throwing = (err: Error) =>
      ({
        nativeTree: async () => Promise.reject(err),
        snapshot: async () => Promise.reject(err),
      }) as unknown as BrowserSession;
    for (const err of [
      await refusal(nativeTree(throwing(native), { exclude: ["(("] })),
      await refusal(snapshotPage(throwing(inPage), "body", {})),
    ]) {
      expect(err).toBeInstanceOf(CliError);
      expect(err.message).toBe('exclude "((" is not a valid CSS selector');
      expect(err.hint).toContain("--exclude");
    }
  });

  it("refuses a root inside it, by the name the root was given", async () => {
    const inside = Object.assign(new Error("refused"), {
      name: "NativeRootError",
      reason: "excluded",
    });
    const session = {
      nativeTree: async () => Promise.reject(inside),
    } as unknown as BrowserSession;
    const err = await refusal(
      nativeTree(session, {
        root: "#panel h2",
        rootFrom: "page",
        exclude: ["#panel"],
      }),
    );
    expect(err.message).toContain(
      'rootSelector "#panel h2" names an element inside what exclude leaves out',
    );
    expect(err.hint).toContain("typed --exclude replaces `defaults.exclude`");
  });
});
