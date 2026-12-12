/**
 * Which base page each PR page is compared with.
 *
 * Pages join on `id`, and a derived id carries the root a capture was cut at
 * (`scopeId`), so one route captured at two roots is two pages. One pair
 * joins without a shared id: a capture that failed, and the only capture of
 * the same route the other side has left over.
 *
 * A failed capture has no tree to say what its root was cut at, so it is
 * keyed on the selector it was asked for (`/shop#⟨body.app⟩`). The capture
 * it replaces may be keyed on something else: a selector that named the
 * document's own `<body>` was read whole and keyed `/shop`, until the day it
 * matched nothing. Left unjoined, the route's last good capture reads as a
 * removed page with every finding fixed, and the failure as an added page
 * with none: a broken read reported as an accessibility fix.
 */

import { DEFAULT_ROOT, scopeId } from "../page-id.js";
import type { SnapshotArtifact, SnapshotPage } from "../snapshot-artifact.js";

/**
 * A page's id without the root a derived id carries (`scopeId`): what the
 * same route's whole-page capture is keyed on. An explicit id, which carries
 * no root, comes back as it is.
 */
export function unscopedId(page: SnapshotPage): string {
  const suffix = scopeId("", page.root || DEFAULT_ROOT);
  return suffix !== "" && page.id.endsWith(suffix)
    ? page.id.slice(0, -suffix.length)
    : page.id;
}

/** `unscopedId` for an id whose page is not at hand, as a baseline entry's. */
function routeOf(id: string): string {
  const at = id.lastIndexOf("#⟨");
  return at >= 0 && id.endsWith("⟩") ? id.slice(0, at) : id;
}

/**
 * Whether a baseline entry keyed on `pageId` belongs to a page this run
 * could not read, so that its matching no finding says nothing about the
 * page: nothing was read there to match.
 *
 * The entry is matched by route as well as by id, since a failed page is
 * keyed on the selector it was asked for (see the module comment), which
 * need not be the root its accepted findings were keyed on. An id a page of
 * this run was read under is that page's, whatever else failed on its route.
 */
export function belongsToUnreadPage(
  pageId: string,
  pages: readonly SnapshotPage[],
): boolean {
  if (pages.some((page) => page.status !== "error" && page.id === pageId)) {
    return false;
  }
  const route = routeOf(pageId);
  return pages.some(
    (page) =>
      page.status === "error" &&
      (page.id === pageId || unscopedId(page) === route),
  );
}

/**
 * The base page each PR page is compared with, keyed by the PR page. A page
 * of either side that is in no pair reads as added or removed.
 *
 * The pair that joins without a shared id (see the module comment) joins
 * only when it is the one reading there is: one unjoined page of that route
 * on each side, and one of the two a failed capture. Two healthy captures at
 * different roots stay two pages, since they hold different trees.
 */
export function joinPages(
  base: SnapshotArtifact,
  pr: SnapshotArtifact,
): Map<SnapshotPage, SnapshotPage> {
  const baseById = new Map(base.pages.map((page) => [page.id, page]));
  const prIds = new Set(pr.pages.map((page) => page.id));
  const joined = new Map<SnapshotPage, SnapshotPage>();
  for (const page of pr.pages) {
    const before = baseById.get(page.id);
    if (before) joined.set(page, before);
  }

  const looseBase = base.pages.filter((page) => !prIds.has(page.id));
  const loosePr = pr.pages.filter((page) => !baseById.has(page.id));
  for (const page of loosePr) {
    const route = unscopedId(page);
    const before = looseBase.filter((other) => unscopedId(other) === route);
    const after = loosePr.filter((other) => unscopedId(other) === route);
    if (before.length !== 1 || after.length !== 1) continue;
    if (page.status === "error" || before[0]!.status === "error") {
      joined.set(page, before[0]!);
    }
  }
  return joined;
}
