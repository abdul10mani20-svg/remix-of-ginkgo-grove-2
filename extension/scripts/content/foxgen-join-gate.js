/* FoxGEN Pro — premium mandatory WhatsApp Channel + Community join gate */
(function () {
  "use strict";
  if (window.__foxgenJoinGate) return;
  window.__foxgenJoinGate = true;

  var KEY = "foxgen_join_v1";
  var REQUIRED = [
    { id: "wa_channel", icon: "📢", label: "Follow WhatsApp Channel", sub: "Updates, new versions & free keys", url: "https://whatsapp.com/channel/0029VbDK6SHKLaHn5vxOQa0v" },
    { id: "wa_community", icon: "👥", label: "Join WhatsApp Community", sub: "Support & discussion with members", url: "https://chat.whatsapp.com/KvOy0Fw8IWL0NGwc5zVTxf" }
  ];
  var LINKS = [
    ["✈️", "Telegram", "https://t.me/foxgenofficial"],
    ["💬", "TG Group", "https://t.me/lovableunlimitedfoxgen"],
    ["📘", "Facebook", "https://www.facebook.com/share/18PfyFqPJ3/"],
    ["▶️", "YouTube", "https://youtube.com/@mirza-p7x6s"],
    ["🌐", "Website", "https://nextgen.lovableunlimitedc.workers.dev"],
    ["🛟", "Support", "https://wa.me/917699355860"]
  ];

  var CSS = [
    "@keyframes fxg-in{from{opacity:0;transform:translateY(18px) scale(.97)}to{opacity:1;transform:none}}",
    "@keyframes fxg-glow{0%,100%{box-shadow:0 0 0 0 color-mix(in oklab, var(--lxp-secondary) 55%, transparent)}50%{box-shadow:0 0 0 10px color-mix(in oklab, var(--lxp-secondary) 0%, transparent)}}",
    "@keyframes fxg-spin{to{transform:rotate(360deg)}}",
    "@keyframes fxg-shine{from{background-position:200% 0}to{background-position:-200% 0}}",
    "#foxgen-join-gate{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:'Segoe UI',system-ui,-apple-system,sans-serif;background:radial-gradient(1200px 600px at 20% 0%,color-mix(in oklab, var(--lxp-secondary) 18%, transparent),transparent 60%),radial-gradient(900px 500px at 100% 100%,color-mix(in oklab, var(--lxp-secondary) 20%, transparent),transparent 60%),color-mix(in oklab, var(--lxp-background) 92%, transparent);backdrop-filter:blur(14px)}",
    "#foxgen-join-gate *{box-sizing:border-box}",
    ".fxg-wrap{position:relative;width:min(460px,92vw);border-radius:26px;padding:1.5px;background:conic-gradient(from 0deg,var(--lxp-secondary),var(--lxp-secondary),var(--lxp-primary),var(--lxp-secondary));animation:fxg-in .5s cubic-bezier(.2,.8,.2,1)}",
    ".fxg-card{max-height:88vh;overflow:auto;border-radius:25px;padding:28px 24px 22px;background:linear-gradient(165deg,var(--lxp-background) 0%,var(--lxp-background) 60%,var(--lxp-background) 100%);color:var(--lxp-text);scrollbar-width:none}",
    ".fxg-card::-webkit-scrollbar{display:none}",
    ".fxg-logo{position:relative;width:84px;height:84px;margin:0 auto 14px;border-radius:24px;padding:3px;background:linear-gradient(135deg,var(--lxp-secondary),var(--lxp-secondary));animation:fxg-glow 2.6s infinite}",
    ".fxg-logo img{width:100%;height:100%;border-radius:21px;object-fit:cover;background:var(--lxp-background);display:block}",
    ".fxg-title{text-align:center;font-size:25px;font-weight:900;letter-spacing:.02em;background:linear-gradient(90deg,var(--lxp-text),var(--lxp-secondary),var(--lxp-text));background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:fxg-shine 6s linear infinite}",
    ".fxg-badge{display:block;width:max-content;margin:8px auto 0;padding:4px 12px;border-radius:999px;font-size:10.5px;font-weight:800;letter-spacing:.18em;color:var(--lxp-secondary);background:color-mix(in oklab, var(--lxp-secondary) 10%, transparent);border:1px solid color-mix(in oklab, var(--lxp-secondary) 35%, transparent)}",
    ".fxg-desc{text-align:center;font-size:13px;line-height:1.6;color:var(--lxp-secondary);margin:14px 6px 18px}",
    ".fxg-step{display:flex;align-items:center;gap:12px;padding:13px 14px;margin:10px 0;border-radius:16px;text-decoration:none;color:var(--lxp-text);background:linear-gradient(135deg,color-mix(in oklab, var(--lxp-secondary) 9%, transparent),color-mix(in oklab, var(--lxp-secondary) 6%, transparent));border:1px solid color-mix(in oklab, var(--lxp-secondary) 28%, transparent);transition:transform .2s,border-color .2s,background .2s}",
    ".fxg-step:hover{transform:translateY(-2px);border-color:color-mix(in oklab, var(--lxp-secondary) 70%, transparent)}",
    ".fxg-step.done{background:linear-gradient(135deg,color-mix(in oklab, var(--lxp-success) 16%, transparent),color-mix(in oklab, var(--lxp-secondary) 6%, transparent));border-color:color-mix(in oklab, var(--lxp-success) 60%, transparent)}",
    ".fxg-ic{flex:0 0 42px;height:42px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:20px;background:color-mix(in oklab, var(--lxp-text) 6%, transparent)}",
    ".fxg-tx{flex:1;min-width:0}.fxg-tx b{display:block;font-size:14px;font-weight:800}.fxg-tx span{font-size:11.5px;color:var(--lxp-secondary)}",
    ".fxg-st{font-size:10.5px;font-weight:800;letter-spacing:.08em;padding:4px 9px;border-radius:999px;color:var(--lxp-primary);background:color-mix(in oklab, var(--lxp-primary) 12%, transparent)}",
    ".fxg-step.done .fxg-st{color:var(--lxp-success);background:color-mix(in oklab, var(--lxp-success) 14%, transparent)}",
    ".fxg-prog{height:6px;border-radius:99px;background:color-mix(in oklab, var(--lxp-text) 7%, transparent);margin:16px 0 4px;overflow:hidden}.fxg-prog i{display:block;height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,var(--lxp-secondary),var(--lxp-secondary));transition:width .4s}",
    ".fxg-pl{font-size:11px;color:var(--lxp-secondary);text-align:right}",
    ".fxg-btn{width:100%;margin-top:14px;padding:15px;border:0;border-radius:15px;font-weight:900;font-size:14.5px;letter-spacing:.12em;cursor:not-allowed;background:var(--lxp-background);color:var(--lxp-elevated);transition:all .25s}",
    ".fxg-btn.on{cursor:pointer;color:var(--lxp-text);background:linear-gradient(90deg,var(--lxp-secondary),var(--lxp-secondary),var(--lxp-secondary));background-size:200% 100%;animation:fxg-shine 3s linear infinite;box-shadow:0 10px 30px -8px color-mix(in oklab, var(--lxp-secondary) 70%, transparent)}",
    ".fxg-btn.on:hover{transform:translateY(-1px)}",
    ".fxg-sep{display:flex;align-items:center;gap:10px;margin:20px 0 10px;font-size:10.5px;font-weight:800;letter-spacing:.2em;color:var(--lxp-secondary)}.fxg-sep:before,.fxg-sep:after{content:'';flex:1;height:1px;background:color-mix(in oklab, var(--lxp-secondary) 18%, transparent)}",
    ".fxg-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}",
    ".fxg-lk{display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px 4px;border-radius:12px;text-decoration:none;font-size:11.5px;font-weight:700;color:var(--lxp-text);background:color-mix(in oklab, var(--lxp-text) 3%, transparent);border:1px solid color-mix(in oklab, var(--lxp-secondary) 14%, transparent);transition:all .2s}",
    ".fxg-lk:hover{border-color:color-mix(in oklab, var(--lxp-secondary) 50%, transparent);color:var(--lxp-text);background:color-mix(in oklab, var(--lxp-secondary) 7%, transparent)}.fxg-lk em{font-style:normal;font-size:17px}",
    ".fxg-foot{text-align:center;font-size:10.5px;color:var(--lxp-elevated);margin-top:16px;letter-spacing:.05em}"
  ].join("");

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function save(state, cb) { var o = {}; o[KEY] = state; chrome.storage.local.set(o, cb); }

  function showGate(state) {
    if (document.getElementById("foxgen-join-gate")) return;
    var st = el("style"); st.textContent = CSS;
    var ov = el("div"); ov.id = "foxgen-join-gate"; ov.appendChild(st);
    var wrap = el("div", "fxg-wrap"), card = el("div", "fxg-card");

    var logo = el("div", "fxg-logo"), img = document.createElement("img");
    try { img.src = chrome.runtime.getURL("assets/icon128.png"); } catch (e) {}
    img.alt = "LovableXPro"; logo.appendChild(img); card.appendChild(logo);
    card.appendChild(el("div", "fxg-title", "LovableXPro"));
    card.appendChild(el("span", "fxg-badge", "PREMIUM · v6.20"));
    card.appendChild(el("div", "fxg-desc", "Welcome! Complete the 2 quick steps below to unlock your extension."));

    var prog = el("div", "fxg-prog", "<i></i>"), pl = el("div", "fxg-pl");
    var cont = el("button", "fxg-btn", "🔒 START EXTENSION");

    function refresh() {
      var n = REQUIRED.filter(function (r) { return state[r.id]; }).length;
      var ok = n === REQUIRED.length;
      prog.firstChild.style.width = (n / REQUIRED.length * 100) + "%";
      pl.textContent = n + " / " + REQUIRED.length + " completed";
      cont.disabled = !ok;
      cont.className = "fxg-btn" + (ok ? " on" : "");
      cont.textContent = ok ? "🚀 START EXTENSION" : "🔒 START EXTENSION";
    }

    REQUIRED.forEach(function (r) {
      var a = el("a", "fxg-step");
      a.href = r.url; a.target = "_blank"; a.rel = "noopener noreferrer";
      function paint() {
        a.className = "fxg-step" + (state[r.id] ? " done" : "");
        a.innerHTML = '<div class="fxg-ic">' + (state[r.id] ? "✅" : r.icon) + '</div><div class="fxg-tx"><b>' + r.label + "</b><span>" + r.sub + '</span></div><div class="fxg-st">' + (state[r.id] ? "DONE" : "REQUIRED") + "</div>";
      }
      paint();
      a.addEventListener("click", function () { state[r.id] = true; save(state); paint(); refresh(); });
      card.appendChild(a);
    });

    card.appendChild(prog); card.appendChild(pl);
    cont.addEventListener("click", function () {
      if (cont.disabled) return;
      state.done = true;
      save(state, function () { location.reload(); });
    });
    card.appendChild(cont);

    card.appendChild(el("div", "fxg-sep", "OFFICIAL LINKS"));
    var grid = el("div", "fxg-grid");
    LINKS.forEach(function (l) {
      var a = el("a", "fxg-lk", "<em>" + l[0] + "</em>" + l[1]);
      if (!/^(Telegram|YouTube|Instagram)$/.test(l[1])) { a.href = l[2]; a.target = "_blank"; a.rel = "noopener noreferrer"; }
      grid.appendChild(a);
    });
    card.appendChild(grid);
    card.appendChild(el("div", "fxg-foot", "© LovableXPro · Premium Lovable Assistant"));

    refresh();
    wrap.appendChild(card); ov.appendChild(wrap);
    (document.body || document.documentElement).appendChild(ov);
  }

  /* PATCHED: auto-mark join gate as done — no WhatsApp join required */
  var autoState = { wa_channel: true, wa_community: true, done: true };
  var autoObj = {}; autoObj[KEY] = autoState;
  try { chrome.storage.local.set(autoObj); } catch (_) {}
})();
