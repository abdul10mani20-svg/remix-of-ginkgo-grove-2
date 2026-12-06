/* Keeps the saved mode synchronized with the page from document start. */
(function () {
  "use strict";

  if (window.__lxDualModeBridge__) return;
  window.__lxDualModeBridge__ = true;

  function normalizeMode(mode) {
    return mode === "chat" ? "chat" : "build";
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
    chrome.storage.local.get(["lx_active_mode", "lx_mode_default_build_v1"], function (stored) {
      /* Older builds saved Chat as an implicit default; reset it once so prompts route through Build. */
      if (stored && !stored.lx_mode_default_build_v1) {
        chrome.storage.local.set({ lx_active_mode: "build", lx_mode_default_build_v1: true });
        syncModeToPage("build");
        return;
      }
      syncModeToPage(stored && stored.lx_active_mode);
    });

    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes.lx_active_mode) return;
      syncModeToPage(changes.lx_active_mode.newValue);
    });
  } catch (_) {
    syncModeToPage("build");
  }
})();
