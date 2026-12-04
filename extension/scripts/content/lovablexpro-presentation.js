/**
 * LovableXPro presentation layer — palette tokens for the in-page UI.
 * Visual only: defines CSS custom properties; no listeners, storage, or network.
 */
(function () {
  "use strict";
  if (window.__lxpPresentation__) return;
  window.__lxpPresentation__ = true;

  var CSS =
    ":root{" +
    "--lxp-background:oklch(0.14 0.009 270);" +
    "--lxp-surface:oklch(0.19 0.013 270);" +
    "--lxp-elevated:oklch(0.25 0.018 270);" +
    "--lxp-primary:oklch(0.68 0.14 285);" +
    "--lxp-highlight:oklch(0.8 0.09 285);" +
    "--lxp-secondary:oklch(0.79 0.12 205);" +
    "--lxp-text:oklch(0.96 0.006 270);" +
    "--lxp-muted:oklch(0.72 0.022 270);" +
    "--lxp-success:oklch(0.77 0.14 160);" +
    "--lxp-danger:oklch(0.7 0.19 15);" +
    "--lxp-shadow:oklch(0.04 0 0);" +
    "}" +
    "#zokys-vx-root{--zk-accent:var(--lxp-primary);--zk-accent-light:var(--lxp-highlight);--zk-accent-glow:color-mix(in oklab,var(--lxp-primary) 30%,transparent);}" +
    "#zokys-vx-root *{letter-spacing:0 !important;}" +
    ".zk-st,.vx-toast{max-width:calc(100vw - 32px);overflow-wrap:anywhere;}" +
    "#zokys-pro-gate h2{letter-spacing:0 !important;overflow-wrap:anywhere;}" +
    ".zk-soc-card{cursor:default !important;}" +
    ".lxp-message-label{font-size:0 !important;letter-spacing:0;}" +
    ".lxp-message-label::before{content:\"\\26A1  LovableXPro\";font-size:14px;color:var(--lxp-secondary);font-weight:700;letter-spacing:0;}" +
    "@supports (background-clip:text){.lxp-message-label::before{background-image:linear-gradient(105deg,var(--lxp-secondary),var(--lxp-highlight));background-clip:text;-webkit-background-clip:text;color:transparent;}}";

  function inject() {
    if (document.getElementById("lxp-palette")) return;
    var st = document.createElement("style");
    st.id = "lxp-palette";
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  inject();
  if (!document.head) document.addEventListener("DOMContentLoaded", inject, { once: true });
})();
