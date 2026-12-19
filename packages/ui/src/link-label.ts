import type { SemanticNode } from "@real-a11y-dev/core";

/** What a cross-link chip displays: `<role> "<name>"`, or just the role. */
export function makeLinkLabel(node: SemanticNode): string {
  const role = node.a11y.role;
  const name = node.a11y.name;
  if (!name) return role;
  const truncated = name.length > 24 ? name.slice(0, 24) + "…" : name;
  return `${role} "${truncated}"`;
}
