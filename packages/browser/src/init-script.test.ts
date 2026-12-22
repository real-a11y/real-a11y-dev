import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { instrumentInitScript, readInitScript } from "./init-script.js";

const dir = mkdtempSync(join(tmpdir(), "init-script-"));
function file(name: string, source: string): string {
  const path = join(dir, name);
  writeFileSync(path, source);
  return path;
}

describe("readInitScript", () => {
  it("reads a script that parses, labelled as given", () => {
    const path = file("ok.js", `sessionStorage.setItem("k", "v");`);
    expect(readInitScript(path, "a11y/ok.js")).toEqual({
      label: "a11y/ok.js",
      source: `sessionStorage.setItem("k", "v");`,
    });
  });

  it("labels a script by its path when given no label", () => {
    const path = file("plain.js", `void 0;`);
    expect(readInitScript(path).label).toBe(path);
  });

  it("keeps a leading hashbang as a comment, which parses inside a function", () => {
    const path = file("bang.js", "#!/usr/bin/env node\nvoid 0;");
    const { source } = readInitScript(path, "bang.js");
    expect(source).toBe("///usr/bin/env node\nvoid 0;");
    expect(() => new Function(source)).not.toThrow();
  });

  it("refuses a missing file", () => {
    expect(() => readInitScript(join(dir, "nope.js"), "nope.js")).toThrow(
      "init script not found: nope.js",
    );
  });

  it("refuses a directory", () => {
    expect(() => readInitScript(dir, "a11y")).toThrow(
      "init script is a directory, not a file: a11y",
    );
  });

  it("refuses a script that doesn't parse, without quoting it", () => {
    const path = file("bad.js", `const token = "s3cret"; if (`);
    let message = "";
    try {
      readInitScript(path, "bad.js");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/^init script does not parse: bad\.js: /);
    expect(message).not.toContain("s3cret");
  });
});

describe("instrumentInitScript", () => {
  it("records the run after the script, past a trailing line comment", () => {
    const text = instrumentInitScript(
      { label: "a b.js", source: "x = 1 // done" },
      2,
    );
    expect(text).toBe(
      "x = 1 // done\n" +
        ';if (window === window.top) (globalThis[Symbol.for("@real-a11y-dev/browser.init-scripts-ran")] ||= []).push(2);\n' +
        "//# sourceURL=real-a11y-init-script:a%20b.js\n",
    );
  });
});
