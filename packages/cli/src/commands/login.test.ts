import { afterEach, describe, expect, it, vi } from "vitest";

const createSession = vi.fn();
vi.mock("../session.js", () => ({
  createSession: (...args: unknown[]) => createSession(...args) as unknown,
  openPage: vi.fn(),
}));

const { loginCommand } = await import("./login.js");

// `login` builds its own session flags rather than going through
// `sessionFlags`, so a flag it accepts has to be forwarded by hand. `--verbose`
// once wasn't: the `browser:` line never printed for the one command that
// always launches a visible browser.
describe("login — session flags", () => {
  const isTTY = process.stdin.isTTY;
  afterEach(() => {
    process.stdin.isTTY = isTTY;
    createSession.mockReset();
  });

  async function flagsPassed(flags: Record<string, unknown>): Promise<unknown> {
    process.stdin.isTTY = true;
    // Stop at the launch: what was asked for is all this test reads.
    createSession.mockRejectedValue(new Error("stop here"));
    await expect(
      loginCommand(["https://example.com"], { save: "auth.json", ...flags }),
    ).rejects.toThrow("stop here");
    return createSession.mock.calls[0]?.[0];
  }

  it("forwards --verbose, so the browser: line prints", async () => {
    expect(await flagsPassed({ verbose: true })).toEqual({
      headful: true,
      verbose: true,
    });
  });

  it("stays quiet without it", async () => {
    expect(await flagsPassed({})).toEqual({ headful: true, verbose: false });
  });
});
