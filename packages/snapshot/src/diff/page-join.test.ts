import type { Finding } from "@real-a11y-dev/audit";
import { describe, expect, it } from "vitest";

import { fingerprintFindings } from "../fingerprint.js";
import { scopeId } from "../page-id.js";
import {
  buildArtifact,
  type SnapshotArtifact,
  type SnapshotPage,
} from "../snapshot-artifact.js";

import { diffArtifacts, noPagesMatched } from "./page-diff.js";
import { belongsToUnreadPage, joinPages, unscopedId } from "./page-join.js";

const button: Finding = {
  rule: "no-unlabeled-interactive",
  severity: "error",
  message: "Unlabeled interactive element: button <button>",
  role: "button",
  tagName: "button",
  locator: "#save",
};

/** A page keyed as `snapshot` keys one with no explicit `id`: by its route,
 *  with the root it was read at. */
function read(
  route: string,
  root: string,
  findings: Finding[] = [],
): SnapshotPage {
  const id = scopeId(route, root);
  return {
    id,
    name: route,
    url: `http://x${route}`,
    root,
    status: "ok",
    findings: fingerprintFindings(id, findings),
    tree: "main",
    outline: "",
  };
}

/** The same page when the read failed: keyed on the root it was asked for. */
function failed(route: string, root: string): SnapshotPage {
  return {
    ...read(route, root),
    status: "error",
    error: `rootSelector "${root}" matched no element on the page`,
    tree: "",
  };
}

const artifact = (...pages: SnapshotPage[]): SnapshotArtifact =>
  buildArtifact(pages, { toolName: "cli", toolVersion: "0.0.1" });

describe("unscopedId", () => {
  it("drops the root a derived id carries", () => {
    expect(unscopedId(read("/shop", "main"))).toBe("/shop");
    expect(unscopedId(read("/shop", "body"))).toBe("/shop");
  });

  it("leaves an explicit id as it is", () => {
    expect(unscopedId({ ...read("/shop", "main"), id: "shop" })).toBe("shop");
  });

  it("reads a page with no root as the whole document", () => {
    const { root: _root, ...rootless } = read("/shop", "body");
    expect(unscopedId(rootless as SnapshotPage)).toBe("/shop");
  });
});

describe("joinPages", () => {
  it("joins pages that share an id", () => {
    const before = read("/shop", "main");
    const after = read("/shop", "main");
    expect(joinPages(artifact(before), artifact(after)).get(after)).toBe(
      before,
    );
  });

  it("joins a failed capture to the route's one capture on the other side", () => {
    // `body.app` named the document's own <body>, so the base was read
    // whole and keyed `/shop`. The PR's read matched nothing, and is keyed
    // on the selector it was asked for.
    const before = read("/shop", "body", [button]);
    const after = failed("/shop", "body.app");
    expect(after.id).not.toBe(before.id);
    expect(joinPages(artifact(before), artifact(after)).get(after)).toBe(
      before,
    );
  });

  it("joins the other way round, a failed base to the PR's capture", () => {
    const before = failed("/shop", "#gone");
    const after = read("/shop", "body");
    expect(joinPages(artifact(before), artifact(after)).get(after)).toBe(
      before,
    );
  });

  it("leaves two healthy captures at different roots as two pages", () => {
    const after = read("/shop", "main");
    expect(
      joinPages(artifact(read("/shop", "body")), artifact(after)).size,
    ).toBe(0);
  });

  it("does not guess between two captures of the route", () => {
    const base = artifact(read("/shop", "main"), read("/shop", "#cart"));
    const after = failed("/shop", "#gone");
    expect(joinPages(base, artifact(after)).size).toBe(0);
  });

  it("does not take a page that already joined by id", () => {
    const whole = read("/shop", "body");
    const base = artifact(whole);
    const stillWhole = read("/shop", "body");
    const broken = failed("/shop", "#gone");
    const partners = joinPages(base, artifact(stillWhole, broken));
    expect(partners.get(stillWhole)).toBe(whole);
    expect(partners.has(broken)).toBe(false);
  });

  it("does not join a failed capture to another route", () => {
    const after = failed("/cart", "#gone");
    expect(
      joinPages(artifact(read("/shop", "body")), artifact(after)).size,
    ).toBe(0);
  });
});

describe("belongsToUnreadPage", () => {
  it("is false when every page was read", () => {
    const pages = [read("/shop", "main")];
    expect(belongsToUnreadPage("/shop#⟨main⟩", pages)).toBe(false);
    expect(belongsToUnreadPage("/gone", pages)).toBe(false);
  });

  it("takes an entry keyed on the failed page's own id", () => {
    expect(
      belongsToUnreadPage("/shop#⟨#gone⟩", [failed("/shop", "#gone")]),
    ).toBe(true);
  });

  it("takes an entry keyed on another root of the failed page's route", () => {
    const pages = [failed("/shop", "#payment")];
    expect(belongsToUnreadPage("/shop#⟨main⟩", pages)).toBe(true);
    // The selector named the document's own body until it matched nothing.
    expect(belongsToUnreadPage("/shop", [failed("/shop", "body.app")])).toBe(
      true,
    );
  });

  it("leaves an entry of a page the run did read, on the same route", () => {
    const pages = [failed("/shop", "#payment"), read("/shop", "footer")];
    expect(belongsToUnreadPage("/shop#⟨footer⟩", pages)).toBe(false);
    expect(belongsToUnreadPage("/shop#⟨main⟩", pages)).toBe(true);
  });

  it("leaves an entry of another route", () => {
    const pages = [failed("/shop", "#payment")];
    expect(belongsToUnreadPage("/cart", pages)).toBe(false);
    expect(belongsToUnreadPage("/cart#⟨main⟩", pages)).toBe(false);
    expect(belongsToUnreadPage("/shop/list", pages)).toBe(false);
  });

  it("matches an explicit id by the id alone", () => {
    const page = { ...failed("/shop", "#payment"), id: "checkout" };
    expect(belongsToUnreadPage("checkout", [page])).toBe(true);
    expect(belongsToUnreadPage("/shop#⟨main⟩", [page])).toBe(false);
  });
});

describe("diffArtifacts, a capture that failed at another root", () => {
  it("reports the page as incomparable, with nothing fixed", () => {
    const base = artifact(read("/shop", "body", [button, button, button]));
    const pr = artifact(failed("/shop", "body.app"));
    const result = diffArtifacts(base, pr);
    expect(result.pages.map((p) => p.status)).toEqual(["incomparable"]);
    expect(result.pages[0]!.note).toContain(
      'rootSelector "body.app" matched no element',
    );
    expect(result.summary.removed).toBe(0);
    expect(result.summary.new).toBe(0);
    // The pair is the same route, so this is not "no pages matched".
    expect(noPagesMatched(base, pr)).toBe(false);
  });

  it("reports a failed base the same way, with nothing new", () => {
    const base = artifact(failed("/shop", "#gone"));
    const pr = artifact(read("/shop", "body", [button]));
    const result = diffArtifacts(base, pr);
    expect(result.pages.map((p) => p.status)).toEqual(["incomparable"]);
    expect(result.pages[0]!.note).toMatch(/^base snapshot failed: /);
    expect(result.summary.new).toBe(0);
  });

  it("still reads a root change between two healthy captures as two pages", () => {
    const base = artifact(read("/shop", "body", [button]));
    const pr = artifact(read("/shop", "main"));
    const result = diffArtifacts(base, pr);
    expect(result.pages.map((p) => p.status)).toEqual(["added", "removed"]);
    expect(result.summary.removed).toBe(1);
  });
});
