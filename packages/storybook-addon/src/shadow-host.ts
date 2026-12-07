/**
 * Where both panels render their Preact UI: a shadow root on the panel's own
 * element, holding the stylesheet the build inlines (the tree's, and the
 * timeline's rows) and a host element filling it.
 *
 * The manager bundle's one reference to `__SN_STYLES__`: esbuild inlines a
 * `define` at every place it is used, so a second would ship the stylesheet
 * twice.
 */

declare const __SN_STYLES__: string;

/** `container`'s shadow root, set up once, and the element to render into. */
export function shadowHost(container: HTMLElement): HTMLElement {
  // Re-use existing shadow root when StrictMode double-mounts.
  const shadow =
    container.shadowRoot ?? container.attachShadow({ mode: "open" });

  if (!shadow.querySelector("style")) {
    const style = document.createElement("style");
    style.textContent = __SN_STYLES__;
    shadow.appendChild(style);
  }

  let host = shadow.querySelector<HTMLElement>(".sn-sb-host");
  if (!host) {
    host = document.createElement("div");
    host.className = "sn-sb-host";
    // Absolutely fill the shadow host element so height resolves correctly.
    host.style.cssText =
      "position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;";
    shadow.appendChild(host);
  }
  return host;
}
