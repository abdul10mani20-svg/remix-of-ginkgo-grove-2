/** Presentation only: brand exact method labels in conversation messages.
 * Never change requests, composer contents, controls, or error banners.
 * This label is not a delivery-status indicator. */
(function () {
  "use strict";
  if (window.__lxpMessageLabel__) return;
  window.__lxpMessageLabel__ = true;
  var MATCH = /^(UsagiAutoX|Fix build error)$/i;
  var messages = '[data-message], [data-message-id], [data-testid="chat-message"], [data-testid="user-message"], [data-role="user"], [data-message-role="user"]';
  var excluded = 'button,a,[role="button"],input,textarea,[contenteditable="true"],pre,code,[role="alert"],#zokys-vx-root,#trivis-vx-root';
  function brandText(node) {
    var parent = node.parentElement;
    if (!parent || !parent.closest(messages) || parent.closest(excluded)) return;
    var value = (node.nodeValue || "").trim();
    // Only decorate a dedicated text leaf, never a message/attachment container.
    // Keep the host-owned text untouched: restoring it can race another renderer.
    if (parent.children.length) return;
    var whole = (parent.textContent || "").trim();
    if (MATCH.test(value) && MATCH.test(whole)) {
      if (!parent.classList.contains("lxp-message-label")) parent.classList.add("lxp-message-label");
    } else if (parent.classList.contains("lxp-message-label")) {
      parent.classList.remove("lxp-message-label");
    }
  }
  function scan(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) return brandText(root);
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) brandText(node);
  }
  function start() {
    scan(document.body);
    var pending = new Set();
    var scheduled = false;
    function flush() {
      scheduled = false;
      var roots = Array.from(pending);
      pending.clear();
      roots.forEach(function (root) {
        if (root.isConnected) scan(root);
      });
    }
    new MutationObserver(function (changes) {
      changes.forEach(function (change) {
        // Fast path: tag newly inserted or edited text before the next paint,
        // so the raw method name never shows, even for a frame.
        if (change.type === "characterData") brandText(change.target);
        else change.addedNodes.forEach(function (n) { scan(n); });
        pending.add(change.type === "characterData" ? change.target.parentElement : change.target);
      });
      pending.delete(null);
      if (!scheduled && pending.size) {
        scheduled = true;
        setTimeout(flush, 50);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
