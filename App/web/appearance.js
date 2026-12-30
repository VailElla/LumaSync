// SPDX-License-Identifier: Apache-2.0
// Run before first paint. This preference belongs to the display, outside
// scenes, CLI transactions and the lifetime of the connected studio.
(() => {
  "use strict";
  const key = "lumasync.appearance";
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const android = window.AndroidBridge;
  const apple = window.webkit?.messageHandlers?.appearance;
  const favicon = document.querySelector('link[rel="icon"]');
  const desktop = location.origin === "http://127.0.0.1:43167";
  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  if (desktop) document.head.append(manifest);

  function updateBrand() {
    document.querySelector(".brand img").src = favicon.href;
  }
  document.addEventListener("DOMContentLoaded", updateBrand, { once: true });

  function apply(mode) {
    if (mode !== "dark" && mode !== "light") mode = "auto";
    const dark = android?.systemDark?.() ?? system.matches;
    const scheme = mode === "auto" ? (dark ? "dark" : "light") : mode;
    root.dataset.appearance = mode;
    root.dataset.scheme = scheme;
    document.querySelector('meta[name="color-scheme"]').content = scheme;
    document.querySelector('meta[name="theme-color"]').content =
      scheme === "dark" ? "#0d1320" : "#f4f7fb";
    favicon.href = scheme === "dark" ? "lumasync-dark.svg" : "lumasync.svg";
    if (document.readyState !== "loading") updateBrand();
    if (desktop) {
      manifest.href = scheme === "dark" ? "dark.webmanifest" : "light.webmanifest";
      if (navigator.platform.startsWith("Win"))
        fetch("/appearance", {
          method: "POST",
          headers: { "X-LumaSync": "1" },
          body: mode,
        }).catch(() => {});
    }
    document.dispatchEvent(new Event("appearancechange"));
  }

  let saved;
  try {
    saved = android?.appearance?.() ?? window.lumaAppearance ?? localStorage.getItem(key);
  } catch {}
  apply(saved);
  window.applyAppearance = apply;
  window.setAppearance = (mode) => {
    apply(mode);
    if (android?.setAppearance) android.setAppearance(root.dataset.appearance);
    else if (apple) apple.postMessage(root.dataset.appearance);
    else localStorage.setItem(key, root.dataset.appearance);
  };
  // Android retains one WebView across configuration changes. Its media
  // query can still reflect the theme of the original creation context.
  window.refreshAppearance = () => apply(root.dataset.appearance);
  system.addEventListener("change", window.refreshAppearance);
  window.addEventListener("storage", (event) => {
    if (!apple && !android && (event.key === key || event.key === null))
      apply(event.newValue);
  });
})();
