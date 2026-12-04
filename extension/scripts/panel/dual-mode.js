(function () {
  "use strict";

  function boot() {
    const core = globalThis.LXDualMode;
    const chatBtn = document.getElementById("popup-mode-chat");
    const buildBtn = document.getElementById("popup-mode-build");
    const specTextarea = document.getElementById("popup-master-spec");
    const saveSpecBtn = document.getElementById("popup-save-spec");
    const applyBtn = document.getElementById("popup-apply-instructions");
    const sendBuilditBtn = document.getElementById("popup-send-buildit");
    const statusEl = document.getElementById("popup-dual-status");

    if (!core || !chatBtn || !buildBtn || !specTextarea || !saveSpecBtn || !applyBtn || !sendBuilditBtn) return;

    let specDirty = false;

    function setStatus(message, isError) {
      if (!statusEl) return;
      statusEl.textContent = message || "";
      statusEl.classList.toggle("is-error", !!isError);
    }

    function updateModeUI(mode) {
      const activeMode = core.normalizeMode(mode);
      const chatActive = activeMode === "chat";
      chatBtn.classList.toggle("is-active", chatActive);
      buildBtn.classList.toggle("is-active", !chatActive);
      chatBtn.setAttribute("aria-pressed", String(chatActive));
      buildBtn.setAttribute("aria-pressed", String(!chatActive));
    }

    function saveMode(mode) {
      const activeMode = core.normalizeMode(mode);
      updateModeUI(activeMode);
      chrome.storage.local.set({ lx_active_mode: activeMode });
      return activeMode;
    }

    function saveMasterPrompt() {
      const text = specTextarea.value;
      if (!text.trim()) {
        setStatus("Enter a master prompt first.", true);
        specTextarea.focus();
        return null;
      }
      chrome.storage.local.set({ lx_master_prompt: text });
      specDirty = false;
      return text;
    }

    function countLabel(text) {
      return text.length.toLocaleString() + " / " + core.INSTRUCTIONS_MAX_CHARS.toLocaleString() + " characters";
    }

    function applyToInstructions(text) {
      const check = core.validateInstructionsText(text);
      if (!check.ok) {
        setStatus(check.reason === "too_long"
          ? "Too long for Instructions: " + countLabel(text) + "."
          : "Enter a master prompt first.", true);
        return;
      }
      setStatus("Opening your Instructions…");
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        const tab = tabs && tabs[0];
        chrome.runtime.sendMessage({
          type: "LX_APPLY_INSTRUCTIONS",
          text: text,
          returnTabId: tab && typeof tab.id === "number" ? tab.id : undefined
        }, function (response) {
          if (chrome.runtime.lastError || !response || !response.ok) {
            setStatus("Instructions couldn't be opened. Try again.", true);
            return;
          }
          setStatus("Saving to your Instructions…");
        });
      });
    }

    function sendToActiveTab(mode, text) {
      saveMode(mode);
      setStatus("Preparing prompt…");
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        const tab = tabs && tabs[0];
        if (!tab || typeof tab.id !== "number" || !/^https:\/\/([a-z0-9-]+\.)*lovable\.dev\//i.test(tab.url || "")) {
          setStatus("Open a Lovable project, then try again.", true);
          return;
        }
        chrome.tabs.sendMessage(tab.id, {
          action: "INJECT_PROMPT",
          mode: core.normalizeMode(mode),
          text: text
        }, function (response) {
          if (chrome.runtime.lastError) {
            setStatus("Refresh the Lovable project tab, then try again.", true);
            return;
          }
          if (!response || response.status !== "success") {
            setStatus("The project chat input was not found.", true);
            return;
          }
          setStatus(mode === "chat" ? "Prompt sent in Chat Mode." : "buildit sent in Build Mode.");
        });
      });
    }

    chrome.storage.local.get(["lx_active_mode", "lx_master_prompt"], function (stored) {
      updateModeUI(stored && stored.lx_active_mode);
      if (!specDirty) specTextarea.value = (stored && stored.lx_master_prompt) || core.DEFAULT_MASTER_PROMPT;
    });

    chatBtn.addEventListener("click", async function () {
      if (!globalThis.LXLicense || !await globalThis.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      saveMode("chat");
      setStatus("Chat Mode active — prompts use the full native chat text.");
    });

    buildBtn.addEventListener("click", async function () {
      if (!globalThis.LXLicense || !await globalThis.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      saveMode("build");
      setStatus("Build Mode active — short build commands use the existing pipeline.");
    });

    specTextarea.addEventListener("input", function () {
      specDirty = true;
      setStatus("Unsaved changes · " + countLabel(specTextarea.value), specTextarea.value.length > core.INSTRUCTIONS_MAX_CHARS);
    });

    saveSpecBtn.addEventListener("click", async function () {
      if (!globalThis.LXLicense || !await globalThis.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      if (saveMasterPrompt() === null) return;
      saveSpecBtn.textContent = "Saved!";
      setStatus("Master Prompt saved.");
      setTimeout(function () { saveSpecBtn.textContent = "Save Prompt"; }, 1500);
    });

    applyBtn.addEventListener("click", async function () {
      if (!globalThis.LXLicense || !await globalThis.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      const text = saveMasterPrompt();
      if (text !== null) applyToInstructions(text);
    });

    sendBuilditBtn.addEventListener("click", async function () {
      if (!globalThis.LXLicense || !await globalThis.LXLicense.requireActive()) { setStatus("Active license required.", true); return; }
      sendToActiveTab("build", core.BUILD_COMMAND);
    });

    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (changes.lx_active_mode) updateModeUI(changes.lx_active_mode.newValue);
      if (changes.lx_master_prompt && !specDirty) {
        specTextarea.value = changes.lx_master_prompt.newValue || core.DEFAULT_MASTER_PROMPT;
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
