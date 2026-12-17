import type { Finding } from "@real-a11y-dev/audit";
import { describe, expect, it } from "vitest";

import { scopeId } from "./page-id.js";
import { redactUrl } from "./sanitize.js";
import { buildSnapshotPage } from "./snapshot-page.js";

const clean = {
  findings: [] as Finding[],
  tree: "button",
  outline: "(no headings)",
  tabOrder: "1. button",
};

const finding: Finding = {
  rule: "no-unlabeled-interactive",
  severity: "error",
  message: "Unlabeled interactive element: button <button>",
  role: "button",
  tagName: "BUTTON",
  locator: "#save",
};

describe("buildSnapshotPage", () => {
  it("renames tabOrder → tabs, defaults root to body, marks status ok", () => {
    const page = buildSnapshotPage("home", "https://example.com/", clean);
    expect(page.tabs).toBe("1. button");
    expect(page).not.toHaveProperty("tabOrder");
    expect(page.root).toBe("body");
    expect(page.status).toBe("ok");
  });

  it("records what the read left out, without making it another page", () => {
    const url = "https://example.com/orders";
    const whole = buildSnapshotPage("orders", url, clean);
    const left = buildSnapshotPage("orders", url, {
      ...clean,
      exclude: [{ selector: "#dev-overlay", elements: 1 }],
    });
    expect(left.exclude).toEqual([{ selector: "#dev-overlay", elements: 1 }]);
    expect(left.id).toBe(whole.id);
    expect(whole).not.toHaveProperty("exclude");
    expect(
      buildSnapshotPage("orders", url, { ...clean, exclude: [] }),
    ).not.toHaveProperty("exclude");
  });

  it("applies redactUrl to the url", () => {
    const raw = "https://example.com/dashboard";
    expect(buildSnapshotPage("home", raw, clean).url).toBe(redactUrl(raw));
  });

  it("fingerprints findings deterministically under the page name", () => {
    const a = buildSnapshotPage("home", "u", { ...clean, findings: [finding] });
    const b = buildSnapshotPage("home", "u", { ...clean, findings: [finding] });
    expect(a.findings[0].fingerprint).toMatch(/^v1:/);
    expect(a.findings[0].fingerprint).toBe(b.findings[0].fingerprint);

    // `page` is part of the v1 tuple, so a different name ⇒ different id.
    const other = buildSnapshotPage("about", "u", {
      ...clean,
      findings: [finding],
    });
    expect(other.findings[0].fingerprint).not.toBe(a.findings[0].fingerprint);
  });

  it("qualifies a derived id by the root a page was scoped to", () => {
    const url = "https://example.com/pricing";
    const whole = buildSnapshotPage("pricing", url, clean);
    const scoped = buildSnapshotPage("pricing", url, clean, { root: "main" });
    expect(whole.id).toBe("/pricing");
    expect(scoped.root).toBe("main");
    expect(scoped.id).toBe(scopeId("/pricing", "main"));
    expect(scoped.id).not.toBe(whole.id);
    // The whole-document root adds nothing, typed or defaulted.
    expect(buildSnapshotPage("pricing", url, clean, { root: "body" }).id).toBe(
      "/pricing",
    );
    // A url with no route falls back to the label, scoped the same way.
    expect(buildSnapshotPage("home", "u", clean, { root: "main" }).id).toBe(
      scopeId("home", "main"),
    );
  });

  it("keeps an explicit id as given, whatever the root", () => {
    const page = buildSnapshotPage(
      "pricing",
      "https://example.com/pricing",
      clean,
      {
        id: "pricing-table",
        root: "main",
      },
    );
    expect(page.id).toBe("pricing-table");
  });

  it("fingerprints a scoped page's findings under its scoped id", () => {
    const url = "https://example.com/";
    const withFinding = { ...clean, findings: [finding] };
    const whole = buildSnapshotPage("home", url, withFinding);
    const scoped = buildSnapshotPage("home", url, withFinding, {
      root: "main",
    });
    expect(scoped.findings[0].fingerprint).not.toBe(
      whole.findings[0].fingerprint,
    );
  });

  it("passes sourcePath through only when provided", () => {
    expect(buildSnapshotPage("home", "u", clean)).not.toHaveProperty(
      "sourcePath",
    );
    expect(
      buildSnapshotPage("home", "u", clean, { sourcePath: "src/home.tsx" })
        .sourcePath,
    ).toBe("src/home.tsx");
  });
});
