/* Keeps the saved mode synchronized with the page from document start. */
(function () {
  "use strict";

  if (window.__lxDualModeBridge__) return;
  window.__lxDualModeBridge__ = true;

  function normalizeMode(mode) {
    return mode === "build" ? "build" : "chat";
  }

  function syncModeToPage(mode) {
    const activeMode = normalizeMode(mode);
    window.__LX_ACTIVE_MODE__ = activeMode;
    try {
      window.postMessage({
        source: "LX_BRIDGE_TO_PAGE",
        type: "SET_ACTIVE_MODE",
        mode: activeMode
      }, "*");
    } catch (_) {}
  }

  try {
    chrome.storage.local.get(["lx_active_mode"], function (stored) {
      syncModeToPage(stored && stored.lx_active_mode);
    });

    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes.lx_active_mode) return;
      syncModeToPage(changes.lx_active_mode.newValue);
    });
  } catch (_) {
    syncModeToPage("chat");
  }
})();
