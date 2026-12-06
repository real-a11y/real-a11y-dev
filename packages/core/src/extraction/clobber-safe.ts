/**
 * Clobber-immune DOM reads.
 *
 * `<form>` is the one HTML element with `[LegacyOverrideBuiltIns]`: a listed
 * control whose `name`/`id` matches a DOM property name shadows that property,
 * so reading it returns the child ELEMENT instead of the real value. On a form
 * with `<input name="id">` (ubiquitous — hidden record-id fields) `form.id` is
 * the input; `<input name="children">` (e.g. a "number of children" field)
 * makes `form.children` the input; and `<input name="hidden">` /
 * `<input id="hidden">` makes `form.hidden` the input — a truthy value that
 * would silently drop the whole `<form>` subtree from the tree.
 *
 * The extraction walk has no per-element error boundary in older code paths, so
 * a string/iteration method called on such a value throws and the ENTIRE
 * extraction aborts (the panel hangs on "Connecting to page…"). These helpers
 * read the affected props through the native prototype accessors, captured once
 * at module load. A per-element named getter cannot override a reference we
 * already hold, so `getter.call(element)` always yields the real value.
 *
 * `id` is intentionally NOT wrapped here — callers read it via
 * `element.getAttribute("id")`, which a control named `id` cannot reach and
 * which reads more naturally at the use site. A control named `getAttribute`
 * can reach it, as a control named after any method can: see "Methods" below.
 */

const elementProto = typeof Element !== "undefined" ? Element.prototype : null;
const nodeProto = typeof Node !== "undefined" ? Node.prototype : null;
const htmlElementProto =
  typeof HTMLElement !== "undefined" ? HTMLElement.prototype : null;

const childrenGetter = elementProto
  ? Object.getOwnPropertyDescriptor(elementProto, "children")?.get
  : undefined;
const childNodesGetter = nodeProto
  ? Object.getOwnPropertyDescriptor(nodeProto, "childNodes")?.get
  : undefined;
const textContentGetter = nodeProto
  ? Object.getOwnPropertyDescriptor(nodeProto, "textContent")?.get
  : undefined;
const shadowRootGetter = elementProto
  ? Object.getOwnPropertyDescriptor(elementProto, "shadowRoot")?.get
  : undefined;
const hiddenGetter = htmlElementProto
  ? Object.getOwnPropertyDescriptor(htmlElementProto, "hidden")?.get
  : undefined;
const parentElementGetter = nodeProto
  ? Object.getOwnPropertyDescriptor(nodeProto, "parentElement")?.get
  : undefined;
const parentNodeGetter = nodeProto
  ? Object.getOwnPropertyDescriptor(nodeProto, "parentNode")?.get
  : undefined;
const assignedSlotGetter = elementProto
  ? Object.getOwnPropertyDescriptor(elementProto, "assignedSlot")?.get
  : undefined;
const tagNameGetter = elementProto
  ? Object.getOwnPropertyDescriptor(elementProto, "tagName")?.get
  : undefined;
const getRootNodeMethod = nodeProto?.getRootNode;

/** Clobber-immune `element.children` (always an array of the real children). */
export function safeChildren(element: Element): Element[] {
  const kids = childrenGetter
    ? (childrenGetter.call(element) as HTMLCollection)
    : element.children;
  return Array.from(kids);
}

/** Clobber-immune `node.childNodes`. */
export function safeChildNodes(node: Node): ChildNode[] {
  const kids = childNodesGetter
    ? (childNodesGetter.call(node) as NodeListOf<ChildNode>)
    : node.childNodes;
  return Array.from(kids);
}

/**
 * Clobber-immune `element.shadowRoot` — the OPEN shadow root, or null (a
 * closed root is unreachable by design). `<input name="shadowRoot">` in a
 * `<form>` would otherwise hand back the input.
 */
export function safeShadowRoot(element: Element): ShadowRoot | null {
  const root = shadowRootGetter
    ? shadowRootGetter.call(element)
    : element.shadowRoot;
  return root && root.nodeType === 11 ? (root as ShadowRoot) : null;
}

/**
 * Clobber-immune `node.parentElement`. A climb that reads it plainly never
 * ends on a `<form>` holding `<input name="parentElement">`: the form's parent
 * is the input, whose parent is the form again.
 *
 * The getter's answer is a real element or null, so it is not checked again.
 * That parent is often the very form: `<input name="nodeType">` shadows its
 * `nodeType` too, and a plain `parent.nodeType === 1` then took the form for
 * no element at all and ended every climb from inside it below the form. Only
 * the plain read, which a clobbering control can answer, is checked.
 */
export function safeParentElement(node: Node): Element | null {
  if (parentElementGetter) {
    return parentElementGetter.call(node) as Element | null;
  }
  const parent = node.parentElement;
  return parent && parent.nodeType === 1 ? parent : null;
}

/**
 * Clobber-immune `node.parentNode`, for a climb that has to reach the
 * document. It needs no form to cycle: the document shadows its own
 * properties too, so a named `<img>`, `<form>`, `<embed>` or `<object>`
 * called `parentNode` hands that element back as the document's parent.
 */
export function safeParentNode(node: Node): ParentNode | null {
  return parentNodeGetter
    ? (parentNodeGetter.call(node) as ParentNode | null)
    : node.parentNode;
}

/** Clobber-immune `element.assignedSlot` (`<input name="assignedSlot">`). */
export function safeAssignedSlot(element: Element): HTMLSlotElement | null {
  const slot = assignedSlotGetter
    ? assignedSlotGetter.call(element)
    : element.assignedSlot;
  return slot && slot.nodeType === 1 ? (slot as HTMLSlotElement) : null;
}

/** Clobber-immune `node.getRootNode()` (`<input name="getRootNode">`). */
export function safeRootNode(node: Node): Node {
  return getRootNodeMethod ? getRootNodeMethod.call(node) : node.getRootNode();
}

/**
 * Clobber-immune `element.tagName`, lower-cased — `element.tagName
 * .toLowerCase()`, the form every caller compares against.
 *
 * `<input name="tagName">` makes a form's `tagName` that input, so the plain
 * read throws on `.toLowerCase()`. Read through the `tagName` getter rather
 * than `localName` (also an `Element.prototype` accessor, and just as
 * shadowable): it is the same value the plain reads return, so the two agree
 * on a camel-cased SVG name like `foreignObject` and on a prefixed one.
 *
 * The walk reads the tag of the element it builds through this too, so a form
 * whose control shadows `tagName` keeps its subtree. Every other read needs it
 * as much: an ancestor a climb passes, a descendant a name walk
 * enters, a sibling a locator counts — and everything `LiveTreeExtractor
 * .refresh` reads, which has no boundary. A throw there costs an element that
 * did nothing wrong, or the whole refresh.
 */
export function safeTagName(element: Element): string {
  const tag = tagNameGetter ? tagNameGetter.call(element) : element.tagName;
  return typeof tag === "string" ? tag.toLowerCase() : "";
}

/** Clobber-immune `node.textContent`, coerced to a string. */
export function safeTextContent(node: Node): string {
  const text = textContentGetter
    ? textContentGetter.call(node)
    : node.textContent;
  return typeof text === "string" ? text : "";
}

/**
 * Clobber-immune read of an element's `hidden` state as a boolean.
 *
 * The plain `element.hidden` property is a plausible clobbering target: a
 * `<form>` with `<input name="hidden">` (or `id="hidden"`) makes `form.hidden`
 * return that input — a truthy element — so a naive `if (element.hidden)` would
 * treat the form as hidden and drop its entire subtree. Reading through the
 * captured `HTMLElement.prototype` getter bypasses the shadowing own-property
 * and yields the element's real hidden state.
 *
 * Using the prototype getter (rather than `hasAttribute("hidden")`) preserves
 * the exact semantics of the property — including `hidden="until-found"` — and
 * is itself un-clobberable, whereas `element.hasAttribute` can be shadowed by a
 * control named `hasAttribute`.
 *
 * The getter brand-checks its receiver, so on a non-HTMLElement (SVG, MathML)
 * it throws; those elements have no `hidden` IDL attribute and read `undefined`
 * today, so we mirror that by reporting `false`.
 */
export function safeHidden(element: Element): boolean {
  if (hiddenGetter) {
    try {
      return !!hiddenGetter.call(element);
    } catch {
      // Non-HTMLElement receiver (SVG/MathML): no `hidden` IDL attribute.
      return false;
    }
  }
  // No HTMLElement.prototype getter available (non-DOM environment).
  return element.hasAttribute("hidden");
}

/*
 * Methods
 *
 * `[LegacyOverrideBuiltIns]` shadows methods as readily as accessors, and
 * `Document` has it as well as `<form>`: a named `<img>`, `<form>`, `<embed>`
 * or `<object>` shadows the document member of the same name. So
 * `<input name="getAttribute">` makes `form.getAttribute(…)` throw, and
 * `<img name="getElementById">` makes `document.getElementById(…)` throw.
 *
 * Every attribute read on an element the walk builds goes through these, so a
 * form whose control shadows `getAttribute` keeps its subtree. They matter most
 * for the reads that cost more than one element: the
 * document every id lookup runs against, the extraction root, and the
 * observer's per-mutation filter, where a throw drops every labelled control
 * on the page, aborts the whole extraction, or loses a whole batch of
 * mutations. And for the `hasAttribute`, `matches` and `contains` questions
 * asked of every element whatever its tag, which would otherwise cost every
 * form that names a control after one of them its whole subtree.
 */

/**
 * Run `read` once, at module load — the same capture as the accessors above,
 * but marked pure at each use, so a bundle that takes in this module without
 * calling the reader a capture serves (the Storybook manager does) drops it.
 */
const capture = <T>(read: () => T): T => read();

const nodeTypeGetter = /* @__PURE__ */ capture(() =>
  nodeProto
    ? Object.getOwnPropertyDescriptor(nodeProto, "nodeType")?.get
    : undefined,
);
const ownerDocumentGetter = /* @__PURE__ */ capture(() =>
  nodeProto
    ? Object.getOwnPropertyDescriptor(nodeProto, "ownerDocument")?.get
    : undefined,
);
const documentElementGetter = /* @__PURE__ */ capture(() =>
  typeof Document !== "undefined"
    ? Object.getOwnPropertyDescriptor(Document.prototype, "documentElement")
        ?.get
    : undefined,
);
const getAttributeMethod = /* @__PURE__ */ capture(
  () => elementProto?.getAttribute,
);
const getAttributeNamesMethod = /* @__PURE__ */ capture(
  () => elementProto?.getAttributeNames,
);
const containsMethod = /* @__PURE__ */ capture(() => nodeProto?.contains);
const matchesMethod = /* @__PURE__ */ capture(() => elementProto?.matches);

/**
 * `querySelector`, `querySelectorAll` and `getElementById` are defined once per
 * interface — `Element`, `Document`, and `DocumentFragment` (which `ShadowRoot`
 * inherits) — and each brand-checks its receiver, so the captured function has
 * to be the one for the kind of node it is called on. Keyed by `nodeType`.
 */
interface ScopeMethods {
  querySelector: ParentNode["querySelector"];
  querySelectorAll: ParentNode["querySelectorAll"];
  getElementById?: NonElementParentNode["getElementById"];
}
const scopeMethodsOf = (
  proto: (ParentNode & Partial<NonElementParentNode>) | null,
): ScopeMethods | undefined =>
  proto
    ? {
        querySelector: proto.querySelector,
        querySelectorAll: proto.querySelectorAll,
        getElementById: proto.getElementById,
      }
    : undefined;
const SCOPE_METHODS: Record<number, ScopeMethods | undefined> =
  /* @__PURE__ */ capture(() => ({
    1: scopeMethodsOf(elementProto),
    9: scopeMethodsOf(
      typeof Document !== "undefined" ? Document.prototype : null,
    ),
    11: scopeMethodsOf(
      typeof DocumentFragment !== "undefined"
        ? DocumentFragment.prototype
        : null,
    ),
  }));

function scopeMethods(node: Node): ScopeMethods | undefined {
  return SCOPE_METHODS[safeNodeType(node)];
}

/**
 * Clobber-immune `node.nodeType`. `<input name="nodeType">` makes a form's
 * `nodeType` that input, not 1, so a walk that keeps a child by checking
 * `child.nodeType === 1` takes the form for no element at all and drops it
 * with everything inside it. A document's `<img name="nodeType">` shadows the
 * document's the same way.
 *
 * Only a test for an element (or a document) is exposed: a shadowed value is
 * an element, never a number, so a test for a text node already answers
 * "no" for a form, which is right. Read it through here anyway wherever one
 * node is asked both, rather than keeping track of which half is safe.
 */
export function safeNodeType(node: Node): number {
  return nodeTypeGetter ? (nodeTypeGetter.call(node) as number) : node.nodeType;
}

/** Clobber-immune `element.getAttribute(name)` (`<input name="getAttribute">`). */
export function safeGetAttribute(
  element: Element,
  name: string,
): string | null {
  return getAttributeMethod
    ? getAttributeMethod.call(element, name)
    : element.getAttribute(name);
}

/** Clobber-immune `element.getAttributeNames()` (`<input name="getAttributeNames">`). */
export function safeGetAttributeNames(element: Element): string[] {
  return getAttributeNamesMethod
    ? getAttributeNamesMethod.call(element)
    : element.getAttributeNames();
}

/** Clobber-immune `node.contains(other)` (`<img name="contains">`). */
export function safeContains(node: Node, other: Node | null): boolean {
  return containsMethod
    ? containsMethod.call(node, other)
    : node.contains(other);
}

/** Clobber-immune `element.matches(selectors)` (`<input name="matches">`). */
export function safeMatches(element: Element, selectors: string): boolean {
  return matchesMethod
    ? matchesMethod.call(element, selectors)
    : element.matches(selectors);
}

/**
 * Clobber-immune `element.ownerDocument` (`<input name="ownerDocument">`),
 * which is what an element in a detached subtree resolves its ids against.
 */
export function safeOwnerDocument(element: Element): Document {
  return ownerDocumentGetter
    ? (ownerDocumentGetter.call(element) as Document)
    : element.ownerDocument;
}

/**
 * Clobber-immune `document.documentElement`: a document's named elements
 * shadow its own properties, so `<img name="documentElement">` makes a plain
 * read return the image.
 */
export function safeDocumentElement(doc: Document): Element | null {
  return documentElementGetter
    ? (documentElementGetter.call(doc) as Element | null)
    : doc.documentElement;
}

const activeElementGetter = /* @__PURE__ */ capture(() =>
  typeof Document !== "undefined"
    ? Object.getOwnPropertyDescriptor(Document.prototype, "activeElement")?.get
    : undefined,
);
const isConnectedGetter = /* @__PURE__ */ capture(() =>
  typeof Node !== "undefined"
    ? Object.getOwnPropertyDescriptor(Node.prototype, "isConnected")?.get
    : undefined,
);

/** Clobber-immune `node.isConnected`: a form's control named `isConnected`
 *  shadows the form's own. */
export function safeIsConnected(node: Node): boolean {
  return isConnectedGetter
    ? isConnectedGetter.call(node) === true
    : node.isConnected;
}

const bodyGetter = /* @__PURE__ */ capture(() =>
  typeof Document !== "undefined"
    ? Object.getOwnPropertyDescriptor(Document.prototype, "body")?.get
    : undefined,
);

/**
 * Clobber-immune `doc.activeElement`: `<img name="activeElement">` makes a
 * plain read return the image, and every focus read then names it.
 */
export function safeActiveElement(doc: Document): Element | null {
  return activeElementGetter
    ? (activeElementGetter.call(doc) as Element | null)
    : doc.activeElement;
}

/** Clobber-immune `doc.body`, as {@link safeActiveElement}. */
export function safeBody(doc: Document): HTMLElement | null {
  return bodyGetter ? (bodyGetter.call(doc) as HTMLElement | null) : doc.body;
}

const defaultViewGetter = /* @__PURE__ */ capture(() =>
  typeof Document !== "undefined"
    ? Object.getOwnPropertyDescriptor(Document.prototype, "defaultView")?.get
    : undefined,
);

/**
 * Clobber-immune `doc.defaultView`: a frame named `defaultView` shadows the
 * document's own, and a cross-origin one's window throws on use.
 */
export function safeDefaultView(doc: Document): Window | null {
  return defaultViewGetter
    ? (defaultViewGetter.call(doc) as Window | null)
    : doc.defaultView;
}

/** Clobber-immune `scope.querySelector(selectors)`, on an element, document or shadow root. */
export function safeQuerySelector(
  scope: ParentNode,
  selectors: string,
): Element | null {
  const own = scopeMethods(scope)?.querySelector;
  return own ? own.call(scope, selectors) : scope.querySelector(selectors);
}

/** Clobber-immune `scope.querySelectorAll(selectors)`. See `safeQuerySelector`. */
export function safeQuerySelectorAll(
  scope: ParentNode,
  selectors: string,
): NodeListOf<Element> {
  const own = scopeMethods(scope)?.querySelectorAll;
  return own ? own.call(scope, selectors) : scope.querySelectorAll(selectors);
}

/**
 * Where an id resolves: the root of a node tree. A document, a shadow root, or
 * for a tree in no document its top element (see `idScope`).
 */
export type IdScope = Document | ShadowRoot | Element;

/**
 * Clobber-immune `scope.getElementById(id)` — the lookup behind every
 * `aria-labelledby` and `aria-describedby` — on a document or shadow root,
 * and on the top element of a tree in no document, which has no
 * `getElementById`: the first element in tree order with that id, the top
 * itself included. Like `getElementById`, it does not enter shadow roots.
 */
export function safeGetElementById(
  scope: IdScope | DocumentFragment,
  id: string,
): Element | null {
  if (safeNodeType(scope) === 1 /* ELEMENT_NODE */) {
    if (!id) return null;
    const top = scope as Element;
    if (safeGetAttribute(top, "id") === id) return top;
    // A scan rather than an `[id="…"]` selector, which would need the id
    // escaped; a tree in no document is a test fixture, so it stays small.
    for (const el of safeQuerySelectorAll(top, "[id]")) {
      if (safeGetAttribute(el, "id") === id) return el;
    }
    return null;
  }
  const own = scopeMethods(scope)?.getElementById;
  const fragment = scope as Document | DocumentFragment;
  return own ? own.call(fragment, id) : fragment.getElementById(id);
}

/**
 * What `selectors` matches in id scope `scope`: `querySelectorAll`, and for
 * the top element of a tree in no document that top too, which
 * `querySelectorAll` never returns but the tree's ids include.
 */
export function idScopeQuerySelectorAll(
  scope: IdScope,
  selectors: string,
): Element[] {
  const found = [...safeQuerySelectorAll(scope, selectors)];
  return safeNodeType(scope) === 1 /* ELEMENT_NODE */ &&
    safeMatches(scope as Element, selectors)
    ? [scope as Element, ...found]
    : found;
}
