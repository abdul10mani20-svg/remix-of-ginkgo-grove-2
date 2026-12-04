"""Run with python3 foxgen-extension/tests/invite-flow.py (Playwright required).

Exercises the actual release function without loading unrelated token/network hooks.
These local layouts are regression fixtures, not proof of live Lovable behavior.
"""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = (ROOT / "scripts/content/zokys-pool-fetch-patch.js").read_text()
START = SCRIPT.index("  async function autoAddCollaboratorViaDOM")
END = SCRIPT.index("  window.autoAddCollaboratorViaDOM =", START)
FUNCTION = SCRIPT[START:END]

FIXTURE = """<!doctype html><html><body>
<header><button aria-haspopup="menu" style="position:absolute;left:40%;top:12px">Project</button></header>
<div id="foreign-controls"><button>Share unrelated document</button></div>
<script>
window.events = []; window.invites = []; window.clicks = [];
window.addEventListener('message', e => {
  if (e.data.type === 'FOXGEN_INVITE_SENT') events.push(e.data);
});
document.querySelector('#foreign-controls button').onclick = () => { throw Error('Wrong Share'); };
function dialog() {
  document.querySelectorAll('.layer').forEach(el => el.remove());
  const el = document.createElement('section'); el.className = 'layer';
  el.setAttribute('role','dialog');
  if (window.mode === 'two-step') {
    el.innerHTML = '<button id="add-people">Add people</button>';
    el.querySelector('button').onclick = () => { window.clicks.push('add people'); emailForm(el); };
  } else emailForm(el);
  document.body.append(el);
}
function emailForm(el) {
  el.innerHTML = '<form><label for="pool-input">Email address</label><input id="pool-input" placeholder="name@example.com"><button type="submit" disabled>Invite</button><button type="button" aria-label="Close">×</button></form>';
  const input = el.querySelector('input'), submit = el.querySelector('[type=submit]');
  if (window.mode === 'two-step') input.removeAttribute('placeholder');
  input.addEventListener('input', () => {
    submit.disabled = input.value !== 'pool@example.com';
    if (window.mode === 'reject-input') input.value = '';
  });
  el.querySelector('form').onsubmit = e => {
    e.preventDefault(); window.invites.push(input.value);
  };
  el.querySelector('[aria-label=Close]').onclick = () => el.remove();
}
document.querySelector('header button').onclick = () => {
  const el = document.createElement('section'); el.className = 'layer';
  if (window.mode === 'desktop') el.setAttribute('role','menu');
  else if (window.mode === 'drawer' || window.mode === 'two-step') el.setAttribute('data-vaul-drawer','');
  else el.style.cssText = 'position:fixed;top:100px;left:100px';
  if (window.mode === 'missing-share') el.innerHTML = '<button>Settings</button>';
  else if (window.mode === 'aria-share') el.innerHTML = '<a href="#" aria-label="Share project">↗</a>';
  else el.innerHTML = '<button><span>Share</span><small>Manage access to this project</small></button>';
  el.querySelector('button,a').onclick = e => {
    e.preventDefault(); window.clicks.push('share');
    if (window.mode === 'submenu' && !window.submenu) {
      window.submenu = true; const menu = document.createElement('div');
      menu.setAttribute('role','menu'); menu.innerHTML = '<button>Invite collaborators</button>';
      menu.querySelector('button').onclick = dialog; document.body.append(menu);
    } else dialog();
  };
  if (window.mode === 'submenu') el.querySelector('button').setAttribute('aria-haspopup','menu');
  setTimeout(() => document.body.append(el), window.mode === 'drawer' ? 1100 : 0);
};
</script></body></html>"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        for mode in ["desktop", "drawer", "two-step", "positioned", "aria-share", "submenu", "reject-input", "missing-share"]:
            page = await browser.new_page(viewport={"width": 390 if mode == "drawer" else 1280, "height": 1800})
            await page.set_content(FIXTURE)
            await page.evaluate("mode => window.mode = mode", mode)
            await page.add_script_tag(content="""
              function extractProjectIdFromUrl() { return '2a9bb4a3-9c04-417d-9083-03ad487bd1d7'; }
              function showToast() {}
            """ + FUNCTION + ";window.autoAddCollaboratorViaDOM = autoAddCollaboratorViaDOM;")
            if mode == "missing-share":
                await page.evaluate("""() => {
                  const original = window.setTimeout.bind(window);
                  window.setTimeout = (fn, ms) => original(fn, Math.min(ms, 1));
                }""")
            success = await page.evaluate("autoAddCollaboratorViaDOM('pool@example.com')")
            await page.wait_for_timeout(100)
            state = await page.evaluate("({invites, events, clicks, diag: window.__foxgen_last_diag, running:window.__foxgen_inviting})")
            expected = mode not in ["reject-input", "missing-share"]
            assert success == expected, (mode, state)
            assert state["running"] is False, (mode, state)
            if expected:
                assert state["invites"] == ["pool@example.com"], (mode, state)
                assert state["events"] == [{"type": "FOXGEN_INVITE_SENT", "projectId": "2a9bb4a3-9c04-417d-9083-03ad487bd1d7", "poolEmail": "pool@example.com"}], (mode, state)
                assert await page.get_by_role("dialog").count() == 0
                if mode == "two-step":
                    assert "add people" in state["clicks"]
            else:
                assert state["invites"] == [] and state["events"] == [], (mode, state)
                assert state["diag"] and len(state["diag"]["items"]) <= 25
            print("PASS", mode)
            if mode in ["drawer", "two-step"]:
                output = Path('/tmp/browser/foxgen-invite-15')
                output.mkdir(parents=True, exist_ok=True)
                await page.screenshot(path=str(output / (mode + '.png')))
            await page.close()
        await browser.close()


asyncio.run(main())