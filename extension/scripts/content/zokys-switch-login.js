/**
 * Account switch — exact Lovable UI flow (mobile + desktop):
 * 1) "Create your account" → click "Already have an account? Log in"
 * 2) Log in → fill pool email → Continue
 * 3) Password page → lovaXX127Hub → Log in
 * 4) Accept project invite
 */
(function () {
  "use strict";
  if (window.__zokysSwitchLogin11__) return;
  window.__zokysSwitchLogin11__ = true;
  if (!/lovable\.dev/i.test(location.hostname || "")) return;

  var POOL_PASS = "Abdulmani15";
  var tick = null;
  var finished = false;
  var phase = "boot"; /* boot | signup_to_login | email | password | invite | done */
  var emailTries = 0;
  var passTries = 0;
  var loginClicks = 0;
  var startedAt = Date.now();

  function log(m) {
    try {
      console.log("[FoxGEN Pro Switch]", phase, m);
    } catch (_) {}
  }

  function ensureShield(text) {
    var sh = document.getElementById("zokys-switch-shield");
    if (!sh) {
      sh = document.createElement("div");
      sh.id = "zokys-switch-shield";
      sh.innerHTML =
        '<style>#zokys-switch-shield{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;background:rgba(5,3,12,.88);font-family:Inter,system-ui,sans-serif;color:#f5f3ff;pointer-events:none}' +
        '#zokys-switch-shield .zk-st{font-size:14px;font-weight:800;text-align:center;padding:0 20px}' +
        '#zokys-switch-shield .zk-ss{font-size:11px;opacity:.55;text-align:center;max-width:280px}</style>' +
        '<div class="zk-st">Switching…</div><div class="zk-ss"></div>';
      document.documentElement.appendChild(sh);
    }
    var t = sh.querySelector(".zk-st");
    if (t && text) t.textContent = "Switching…";
    /* shield must NOT block clicks — pointer-events none */
  }

  function hideShield() {
    var sh = document.getElementById("zokys-switch-shield");
    if (sh) sh.remove();
    try {
      var rk = document.getElementById("zokys-rocket-overlay");
      if (rk) rk.remove();
      if (typeof window.__zokysSendAnimHide === "function") window.__zokysSendAnimHide();
    } catch (_) {}
  }

  function harvestPoolSession() {
    /* Grab supabase session from localStorage after pool account logs in.
       Lovable stores it as sb-<projectref>-auth-token or supabase.auth.token */
    try {
      var token = null;
      var expiry = 0;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        /* match sb-*-auth-token or supabase.auth.token */
        if (/sb-.+-auth-token/i.test(k) || k === "supabase.auth.token") {
          try {
            var raw = localStorage.getItem(k);
            if (!raw) continue;
            var parsed = JSON.parse(raw);
            /* supabase stores {access_token, refresh_token, expires_at, user:{email}} */
            var at = (parsed && (parsed.access_token || (parsed.currentSession && parsed.currentSession.access_token))) || "";
            var rt = (parsed && (parsed.refresh_token || (parsed.currentSession && parsed.currentSession.refresh_token))) || "";
            var ex = (parsed && (parsed.expires_at || (parsed.currentSession && parsed.currentSession.expires_at))) || 0;
            var email = (parsed && parsed.user && parsed.user.email) ||
                        (parsed && parsed.currentSession && parsed.currentSession.user && parsed.currentSession.user.email) || "";
            if (at && (!token || ex > expiry)) {
              token = at;
              expiry = ex;
              log("harvested pool session for: " + email + " expires: " + ex);
              try {
                chrome.storage.local.set({
                  zokys_pool_access_token: at,
                  zokys_pool_refresh_token: rt,
                  zokys_pool_token_expiry: ex,
                  zokys_pool_token_email: email,
                  zokys_pool_token_at: Date.now(),
                  /* signal main tabs to trigger collaborator invite */
                  zokys_pool_harvested_at: Date.now()
                });
              } catch (_) {}
            }
          } catch (_) {}
        }
      }
      if (!token) log("harvest: no supabase session found in localStorage");
    } catch (e) {
      log("harvest error: " + String(e && e.message || e));
    }
  }

  function isBgTabMode() {
    /* Background tab mode: URL has zokys_bg=1 OR chrome.storage flag set */
    try {
      if (/zokys_bg=1/.test(location.search || "")) return true;
    } catch (_) {}
    /* Also true if storage says we're in bg tab mode — persists across navigations */
    try {
      if (typeof __zokys_bg_tab_mode !== "undefined" && __zokys_bg_tab_mode) return true;
    } catch (_) {}
    return false;
  }

  /* Cache bg tab mode flag at script start — survives URL changes */
  var __zokys_bg_tab_mode = false;
  try {
    if (/zokys_bg=1/.test(location.search || "")) {
      __zokys_bg_tab_mode = true;
      /* Persist flag to storage so re-injected instances also know they're in bg tab */
      try { chrome.storage.local.set({ zokys_bg_tab_active: true }); } catch (_) {}
    } else {
      /* Check storage — may have been set by a previous injection on login page */
      chrome.storage.local.get(["zokys_bg_tab_active", "zokys_bg_tab_mode"], function(s) {
        if (s && (s.zokys_bg_tab_active || s.zokys_bg_tab_mode)) {
          __zokys_bg_tab_mode = true;
        }
      });
    }
  } catch (_) {}

  function closeBgTab() {
    /* Ask service worker to close the bg tab by its stored ID.
       SW only closes zokys_bg_tab_id — safe to call from any tab. */
    try {
      chrome.runtime.sendMessage({ type: "ZOKYS_CLOSE_BG_TAB" }, function() {});
    } catch (_) {}
    /* Never navigate the current page — SW handles the close */
  }

  function clearState(reason) {
    log("clear: " + reason);
    /* Harvest pool session BEFORE clearing state */
    try { harvestPoolSession(); } catch (_) {}
    finished = true;
    phase = "done";
    if (tick) {
      clearInterval(tick);
      tick = null;
    }

    /* Immediately clear pending flag so main tab shield poll unblocks.
       SW ZOKYS_CLOSE_BG_TAB will also do this, but storage write is faster and more reliable. */
    try {
      chrome.storage.local.set({
        zokys_switch_pending: false,
        zokys_switch_shield: false,
        zokys_switch_step: "done",
        zokys_switch_password: "",
        zokys_bg_tab_active: false
      });
    } catch (_) {}
    /* Also close bg tab via SW */
    setTimeout(closeBgTab, 600);

    /* Also do the normal UI cleanup in case this is NOT the bg tab */
    if (isBgTabMode()) {
      return; /* closeBgTab already sent — don't show shield/UI on hidden tab */
    }

    hideShield();
    try {
      var ids = ["zokys-switch-shield", "zokys-orbit-ov", "zokys-re-confirm"];
      for (var i = 0; i < ids.length; i++) {
        var n = document.getElementById(ids[i]);
        if (n) n.remove();
      }
      document.querySelectorAll("[id*='zokys-switch'],[class*='zokys-switch-shield']").forEach(function (el) {
        try {
          el.remove();
        } catch (_) {}
      });
    } catch (_) {}
    try {
      chrome.storage.local.set({
        zokys_switch_pending: false,
        zokys_switch_shield: false,
        zokys_switch_step: "done",
        zokys_switch_password: ""
      });
    } catch (_) {}
  }

  function pageText() {
    try {
      return (document.body && document.body.innerText) || "";
    } catch (_) {
      return "";
    }
  }

  function isCreateAccountPage() {
    var t = pageText();
    return /Create your account/i.test(t) && /Already have an account/i.test(t);
  }

  function isLoginPage() {
    var t = pageText();
    if (/Create your account/i.test(t) && !/Log in/i.test(document.title || "")) {
      /* signup unless we only see Log in heading */
    }
    return (
      /\/login|\/signin/i.test(location.pathname || "") ||
      (/^\s*Log in\s*$/m.test(t) || /Log in/i.test(t)) && /Continue/i.test(t)
    );
  }

  function isPasswordStep() {
    return !!document.querySelector('input[type="password"]');
  }

  function setReact(el, value) {
    if (!el) return;
    try {
      el.removeAttribute("readonly");
      el.removeAttribute("disabled");
      el.autocomplete = "off";
    } catch (_) {}
    try {
      el.focus();
    } catch (_) {}
    try {
      var desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
      if (desc && desc.set) {
        desc.set.call(el, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        desc.set.call(el, value);
      } else {
        el.value = value;
      }
    } catch (_) {
      try {
        el.value = value;
      } catch (__) {}
    }
    try {
      if (el._valueTracker) el._valueTracker.setValue("");
    } catch (_) {}
    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    } catch (_) {}
  }

  function click(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    } catch (_) {}
    try {
      el.click();
      return true;
    } catch (_) {
      try {
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  /** Find clickable by visible text (links + buttons) */
  function findByText(re) {
    var nodes = document.querySelectorAll("a,button,[role='button'],span,div");
    var best = null;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 80) continue;
      if (!re.test(t)) continue;
      /* prefer smaller / exact matches */
      if (!best || t.length < (best.textContent || "").length) best = el;
    }
    return best;
  }

  function emailInput() {
    return (
      document.querySelector('input[type="email"]') ||
      document.querySelector('input[name="email"]') ||
      document.querySelector('input[autocomplete="email"]') ||
      document.querySelector('input[placeholder*="mail" i]') ||
      document.querySelector('input[placeholder="Email"]')
    );
  }

  function passInput() {
    return document.querySelector('input[type="password"]');
  }

  function btnContinue() {
    var t = document.querySelector('button[data-testid="auth-submit-button"]');
    if (t) return t;
    var nodes = document.querySelectorAll("button");
    for (var i = 0; i < nodes.length; i++) {
      var x = (nodes[i].textContent || "").replace(/\s+/g, " ").trim();
      if (/^Continue$/i.test(x)) return nodes[i];
    }
    return findByText(/^Continue$/i);
  }

  function btnLogin() {
    var t = document.querySelector('button[data-testid="auth-submit-button"]');
    if (t) return t;
    var nodes = document.querySelectorAll("button");
    for (var i = 0; i < nodes.length; i++) {
      var x = (nodes[i].textContent || "").replace(/\s+/g, " ").trim();
      if (/^Log in$/i.test(x) || /^Sign in$/i.test(x)) return nodes[i];
    }
    return findByText(/^Log in$/i);
  }

  /** Step 1: Create account page → "Already have an account? Log in" */
  function stepSignupToLogin() {
    ensureShield("Open Log in…");
    phase = "signup_to_login";
    /* Exact UI: "Already have an account? Log in" — click the Log in part */
    var link =
      findByText(/^Log in$/i) ||
      findByText(/Already have an account\??\s*Log in/i) ||
      document.querySelector('a[href*="login"]');
    if (link) {
      log("click Log in link");
      click(link);
      return true;
    }
    /* fallback navigate */
    if (!sessionStorage.getItem("zokys_sw_goto_login")) {
      sessionStorage.setItem("zokys_sw_goto_login", "1");
      try {
        location.replace("https://lovable.dev/login?zokys_pool=" + Date.now());
      } catch (_) {}
    }
    return false;
  }

  /** Step 2: email + Continue */
  function stepEmail(email) {
    ensureShield("Enter pool email…");
    phase = "email";
    var em = emailInput();
    if (!em) {
      /* maybe still on create account */
      if (isCreateAccountPage()) stepSignupToLogin();
      return;
    }
    try {
      em.setAttribute("autocomplete", "off");
    } catch (_) {}
    setReact(em, email);
    emailTries++;
    if (emailTries >= 2) {
      var c = btnContinue();
      if (c && !c.disabled) {
        setReact(em, email);
        log("click Continue");
        click(c);
        emailTries = 0; /* reset for retries if stay on email */
      }
    }
  }

  /** Step 3: password + Log in */
  function stepPassword(email, password) {
    ensureShield("Enter password…");
    phase = "password";
    var pw = passInput();
    if (!pw) return;
    try {
      pw.setAttribute("autocomplete", "new-password");
    } catch (_) {}
    /* email may be shown as chip — still try input if present */
    var em = emailInput();
    if (em) setReact(em, email);

    setReact(pw, "");
    setReact(pw, password || POOL_PASS);
    passTries++;
    if (passTries >= 2 && loginClicks < 6) {
      var lb = btnLogin();
      if (lb && !lb.disabled) {
        setReact(pw, password || POOL_PASS);
        log("click Log in");
        click(lb);
        loginClicks++;
        passTries = 0;
      }
    }
  }

  function stepInvite(invite) {
    phase = "invite";
    /* In bg tab mode — no shield needed (tab is hidden) */
    if (!isBgTabMode()) ensureShield("Joining project…");

    try {
      chrome.storage.local.set({
        zokys_switch_step: "invite",
        zokys_switch_pending: true,
        zokys_switch_shield: true
      });
    } catch (_) {}

    /* Already on the project page — harvest token, click any join buttons, then close */
    if (/\/projects\/[a-zA-Z0-9_-]+/i.test(location.pathname || "")) {
      /* Pool account is on project page — harvest their session token FIRST */
      try { harvestPoolSession(); } catch (_) {}

      /* Try clicking accept/join buttons — may render async so retry a few times */
      var joinAttempts = 0;
      function tryJoin() {
        var joinClicked = false;
        try {
          document.querySelectorAll("button,a,[role='button']").forEach(function (b) {
            var txt = (b.textContent || "").replace(/\s+/g," ").trim().toLowerCase();
            /* broad match — covers all lovable invite accept button variants */
            if (/accept|join|open project|continue|get started|start building/.test(txt) && txt.length < 60) {
              click(b);
              joinClicked = true;
              log("clicked join btn: " + txt);
            }
          });
        } catch (_) {}

        joinAttempts++;
        if (joinClicked || joinAttempts >= 5) {
          /* Final harvest after UI settled */
          setTimeout(function () {
            try { harvestPoolSession(); } catch (_) {}
            clearState("on-project");
          }, joinClicked ? 3000 : 1200);
        } else {
          /* Retry — page might still be rendering */
          setTimeout(tryJoin, 600);
        }
      }
      /* Small initial delay so invite confirmation dialog can render */
      setTimeout(tryJoin, 800);
      return;
    }

    /* Navigate pool account to invite URL so they get project access */
    if (invite && invite.indexOf("http") === 0) {
      log("navigating to invite URL: " + invite.slice(0, 60));
      /* Store that we've navigated — service worker will re-inject when page loads */
      try {
        chrome.storage.local.set({ zokys_switch_step: "invite_navigating" });
      } catch (_) {}
      try {
        location.replace(invite);
      } catch (_) {
        location.href = invite;
      }
      /* Script dies here — service worker re-injects on new page load */
      return;
    }

    /* No invite URL — harvest whatever session we have and close */
    try { harvestPoolSession(); } catch (_) {}
    setTimeout(function () { clearState("no-invite"); }, 800);
  }

  function looksInApp() {
    var path = location.pathname || "";
    if (/\/projects\//i.test(path)) return true;
    if (/\/login|\/signin|\/signup|\/auth/i.test(path)) return false;
    var t = pageText();
    if (/Create your account|Already have an account\?/i.test(t) && emailInput()) return false;
    if (/\bChats\b|Work with what you've built|Send work to a project|My projects|All projects/i.test(t)) return true;
    try {
      if (document.querySelector('a[href*="/projects"]')) return true;
    } catch (_) {}
    return false;
  }

  function tickOnce(email, password, invite) {
    if (finished) return;
    if (Date.now() - startedAt > 90 * 1000) {
      /* hard stop stuck overlay */
      clearState("timeout-90s");
      return;
    }

    /* Already inside Lovable app — pool account is logged in HERE */
    if (looksInApp()) {
      /* If we're on the project page — check if we got here via an invite link */
      if (/\/projects\//i.test(location.pathname || "")) {
        /* Has ?invite= or ?token= param → pool must click accept/join first */
        var hasInviteParam = /[?&](invite|token|access_token|magic)=/i.test(location.search || "");
        if (hasInviteParam) {
          /* Delegate to stepInvite which handles clicking the accept button */
          stepInvite(invite || location.href);
          return;
        }
        /* On project page with no invite param — check step flag */
        /* If we were in invite_navigating step, we JUST arrived here via magic link
           but Lovable may have already processed it and stripped the params from URL.
           Give DOM a moment then call stepInvite to click any lingering accept buttons */
        try {
          chrome.storage.local.get(["zokys_switch_step"], function(st) {
            if (st && (st.zokys_switch_step === "invite_navigating" || st.zokys_switch_step === "invite")) {
              stepInvite(invite || location.href);
            } else {
              /* Already on project, no invite flow needed — just harvest + done */
              try { harvestPoolSession(); } catch (_) {}
              clearState("already-on-project");
            }
          });
        } catch (_) {
          try { harvestPoolSession(); } catch (_) {}
          clearState("already-on-project");
        }
        return;
      }
      /* Have an invite URL and not on it yet — navigate there so pool gets project access */
      if (invite && invite.indexOf("http") === 0) {
        var inviteBase = invite.split("?")[0];
        if (location.href.indexOf(inviteBase) === -1) {
          /* Harvest token now (from home page session) before navigating */
          try { harvestPoolSession(); } catch (_) {}
          stepInvite(invite);
          return;
        }
      }
      /* No invite URL — harvest and done */
      try { harvestPoolSession(); } catch (_) {}
      clearState("in-app");
      return;
    }

    /* After successful login clicks, leave auth pages */
    if (loginClicks > 0 && !passInput() && !/\/login|\/signin|\/signup/i.test(location.pathname || "")) {
      if (!/Create your account/i.test(pageText())) {
        stepInvite(invite);
        return;
      }
    }

    if (isPasswordStep()) {
      stepPassword(email, password);
      return;
    }

    if (isCreateAccountPage()) {
      stepSignupToLogin();
      return;
    }

    /* Login page with email field */
    if (emailInput() && !passInput()) {
      stepEmail(email);
      return;
    }

    /* Fallback: try Log in link if visible */
    if (/Already have an account/i.test(pageText())) {
      stepSignupToLogin();
      return;
    }

    /* Invite step already marked */
    chrome.storage.local.get(["zokys_switch_step"], function (s) {
      if (s && s.zokys_switch_step === "invite") stepInvite(invite);
    });
  }

  function boot() {
    if (finished) return;
    try {
      chrome.storage.local.get(
        [
          "zokys_switch_pending",
          "zokys_switch_email",
          "zokys_switch_password",
          "zokys_invite_url",
          "zokys_switch_step",
          "zokys_switch_at",
          "zokys_bg_tab_mode",
          "zokys_bg_tab_active"
        ],
        function (s) {
          /* Sync bg tab flag — resolves race between async storage read and isBgTabMode() */
          if (s && (s.zokys_bg_tab_active || s.zokys_bg_tab_mode)) {
            __zokys_bg_tab_mode = true;
          }

          if (!s || !s.zokys_switch_pending) {
            /* Only hide shield if NOT in background tab mode */
            if (!isBgTabMode()) hideShield();
            return;
          }

          /* ── Project page guard ─────────────────────────────────────────────
           * On /projects/* pages, only run if we have an explicit invite URL
           * pointing to an invite/join link.  Without one, the DOM login flow
           * would redirect to lovable.dev/ and lose the user's current project. */
          var invite = String(s.zokys_invite_url || "");
          if (location.pathname.startsWith("/projects/")) {
            if (!invite || (!/\/invite\//.test(invite) && !/\/join\?/.test(invite) && !/[?&]invitation=/.test(invite))) {
              log("project page guard: no explicit invite URL — suppressing redirect");
              if (!isBgTabMode()) hideShield();
              return;
            }
          }
          if (s.zokys_switch_at && Date.now() - s.zokys_switch_at > 6 * 60 * 1000) {
            clearState("timeout");
            return;
          }

          var email = String(s.zokys_switch_email || "").trim();
          var password = String(s.zokys_switch_password || "").trim() || POOL_PASS;
          var invite = String(s.zokys_invite_url || "");

          if (!email) {
            clearState("no-email");
            return;
          }

          if (s.zokys_switch_step === "invite") {
            /* Both bg tab mode AND normal — need to navigate to invite URL */
            stepInvite(invite);
            return;
          }

          /* In background tab don't show shield (tab is hidden) */
          if (!isBgTabMode()) ensureShield("Switching account…");

          if (!tick) {
            tick = setInterval(function () {
              tickOnce(email, password, invite);
            }, 550);
          }
          tickOnce(email, password, invite);
        }
      );
    } catch (_) {}
  }

  boot();
  setTimeout(boot, 500);
  setTimeout(boot, 1500);
  try {
    chrome.storage.onChanged.addListener(function (ch, area) {
      if (area !== "local") return;
      if (ch.zokys_switch_pending || ch.zokys_switch_step) {
        finished = false;
        startedAt = Date.now();
        setTimeout(boot, 200);
      }
    });
  } catch (_) {}
})();
