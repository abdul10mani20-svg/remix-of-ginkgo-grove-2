"""Local browser regressions; fixtures do not prove signed-in Lovable behavior."""
import asyncio
import os
from pathlib import Path
from playwright.async_api import async_playwright, expect

ROOT = Path(os.environ.get("LXP_EXTENSION_DIR", Path(__file__).resolve().parents[1]))
PROJECT = "2a9bb4a3-9c04-417d-9083-03ad487bd1d7"
URL = "https://lovable.dev/projects/" + PROJECT
SCREENSHOTS = Path("/tmp/browser/extension-merge")
SCREENSHOTS.mkdir(parents=True, exist_ok=True)

MOCK = """
window.saved = {trivis_lic_ok:true,trivis_license_key:"fixture-license",trivis_lic_expires:"2099-01-01T00:00:00Z"}; window.listeners = []; window.runtimeListeners = [];
window.chrome = {
 storage: {local: {
  get(keys, callback) {const data={}; for(const key of keys)data[key]=saved[key]; if(callback)callback(data); else return Promise.resolve(data);},
  set(data, callback) {const changes={}; for(const key in data){changes[key]={oldValue:saved[key],newValue:data[key]};saved[key]=data[key];} for(const fn of listeners)fn(changes,'local'); if(callback)callback(); return Promise.resolve();},
  remove(key){delete saved[key];}
 },onChanged:{addListener(fn){listeners.push(fn);}}},
 runtime:{onMessage:{addListener(fn){runtimeListeners.push(fn);}},getManifest(){return {version:'6.38.32'};},sendMessage(msg,cb){if(cb)cb(msg.type === "LX_REFRESH_POOL" ? {ok:true,selected:false} : {ok:true});}}
};
window.calls=[]; window.sends=[]; window.micClicks=0; window.stopClicks=0;
window.fetch=async function(url,init){calls.push({url:String(url),method:init?.method,body:init?.body});return new Response(JSON.stringify({ok:true}),{status:200,headers:{'Content-Type':'application/json'}});};
"""

FIXTURE = """<!doctype html><html><head><style>
body{font-family:Arial;margin:20px}textarea{width:280px;height:100px}button{padding:12px}
#zokys-vx-panel{width:330px;margin-top:30px;--lxp-text:#eeeeee;--lxp-background:#161818;--lxp-surface:#262929;--lxp-primary:#8a80e0;--lxp-highlight:#a8a0ee;--lxp-secondary:#6bd2dd;--lxp-muted:#a0a0a0;--lxp-success:#54d499;--lxp-shadow:#000000}
</style></head><body><div id="messages"></div><form>
<textarea placeholder="Ask Lovable" aria-label="Project prompt"></textarea><input type="file">
<button type="button" data-testid="chat-input-mode-selector" aria-haspopup="menu">Build</button>
<button type="button" aria-label="Microphone" onclick="micClicks++">Mic</button>
<button type="button" aria-label="Send message">Send</button>
</form><div id="zokys-vx-root"><div id="zokys-vx-panel"><div id="zokys-vx-body"></div></div></div>
<script>
document.querySelector('[data-testid]').onclick=()=>{
 const menu=document.createElement('div');menu.setAttribute('role','menu');
 for(const mode of ['chat','build']){const b=document.createElement('button');b.dataset.testid='project-chat-mode-'+mode;b.setAttribute('role','menuitem');b.textContent=mode;b.onclick=()=>{document.querySelector('[data-testid=chat-input-mode-selector]').textContent=mode;menu.remove();};menu.append(b);}document.body.append(menu);
};
document.querySelector('[aria-label="Send message"]').onclick=()=>{
 sends.push({text:document.querySelector('textarea').value,mode:document.querySelector('[data-testid]').textContent,file:document.querySelector('input[type=file]').files[0]?.name});
};
</script></body></html>"""

async def script(page, name):
    await page.add_script_tag(content=(ROOT / name).read_text())

async def fixture(browser, width=1280):
    page = await browser.new_page(viewport={"width": width, "height": 1800})
    await page.route("https://lovable.dev/**", lambda route: route.fulfill(body=FIXTURE, content_type="text/html"))
    await page.goto(URL)
    await page.add_script_tag(content=MOCK)
    await script(page, "scripts/shared/license-policy.js")
    await script(page, "scripts/content/zokys-pool-bridge.js")
    return page

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        for width in [1280, 390]:
            page = await fixture(browser, width)
            await script(page, "scripts/shared/dual-mode-core.js")
            await script(page, "scripts/content/foxgen_prompt_file.js")
            await script(page, "scripts/content/dual-mode-controls.js")
            await expect(page.get_by_test_id("chat-input-mode-selector")).to_have_text("Build")
            await page.get_by_role("button", name="Chat", exact=True).click()
            await expect(page.get_by_test_id("chat-input-mode-selector")).to_have_text("chat")
            await page.locator("#lx-btn-buildit").click()
            await page.wait_for_function("sends.length===1")
            sent = await page.evaluate("sends[0]")
            assert sent == {"text": ".", "mode": "build", "file": "prompt.txt"}, sent
            assert await page.locator('input[type=file]').evaluate("async el => (await el.files[0].text()).trim()") == "buildit"
            await page.wait_for_function("!window.__lxpSendInProgress")
            await page.get_by_role("button", name="Chat", exact=True).click()
            await expect(page.get_by_test_id("chat-input-mode-selector")).to_have_text("chat")
            await page.get_by_role("textbox", name="Project prompt").fill("Discuss the changes without building.")
            await page.get_by_role("button", name="Send message").click()
            assert await page.evaluate("sends[1].text") == "Discuss the changes without building."
            assert await page.evaluate("micClicks") == 0
            await page.screenshot(path=str(SCREENSHOTS / ("controls-" + str(width) + ".png")))
            print("PASS", width, "mode switching, buildit, dot attachment, native Chat")
            await page.close()

        page = await fixture(browser)
        await script(page, "scripts/content/lovablexpro-force-stop.js")
        await page.evaluate("""() => {
          const stop=document.createElement('button');stop.type='button';stop.setAttribute('aria-label','Stop generating');stop.textContent='Stop';stop.onclick=()=>{stopClicks++;stop.remove();};document.querySelector('form').append(stop);
        }""")
        assert await page.evaluate("__lovablexproForceStop.stopNow()") is True
        assert await page.evaluate("({stopClicks,micClicks})") == {"stopClicks": 1, "micClicks": 0}
        assert await page.evaluate("__lovablexproForceStop.stopNow()") is False
        print("PASS precision Stop: one correct click, microphone untouched")
        await page.close()

        page = await fixture(browser)
        await script(page, "scripts/content/zokys-chat-send.js")
        success = await page.evaluate("__zokysChatSendTxt('Preserve the stable engine.',{mode:'build',autoSend:false})")
        assert success is True
        assert await page.get_by_role("textbox", name="Project prompt").input_value() == "."
        assert "Preserve the stable engine." in await page.locator('input[type=file]').evaluate("el => el.files[0].text()")
        assert await page.evaluate("sends.length") == 0
        print("PASS panel Build sender creates the task file with a single dot")
        await page.close()

        page = await fixture(browser)
        await page.route("https://lovable.dev/settings/personal-instructions", lambda route: route.fulfill(body='<!doctype html><label for="instructions">Personal instructions</label><textarea id="instructions" aria-label="Personal instructions"></textarea><p role="status">Unsaved</p><script>document.querySelector("textarea").oninput=()=>{document.querySelector("[role=status]").textContent="Saved";};</script>', content_type="text/html"))
        await page.goto("https://lovable.dev/settings/personal-instructions")
        await page.add_script_tag(content=MOCK)
        await script(page, "scripts/shared/license-policy.js")
        await script(page, "scripts/content/zokys-pool-bridge.js")
        await script(page, "scripts/shared/dual-mode-core.js")
        await page.evaluate("saved.lx_pending_instructions=LXDualMode.createInstructionsRequest('Wait for buildit before implementing.',true)")
        await script(page, "scripts/content/dual-mode-instructions.js")
        await page.wait_for_function("!saved.lx_pending_instructions")
        assert await page.get_by_role("textbox", name="Personal instructions").input_value() == "Wait for buildit before implementing."
        assert await page.get_by_role("status").first.text_content() == "Saved"
        await page.screenshot(path=str(SCREENSHOTS / "instructions.png"))
        print("PASS Instructions applies the saved Master Prompt and reads back saved confirmation in a local fixture")
        await page.close()

        page = await fixture(browser)
        await script(page, "scripts/shared/dual-mode-core.js")
        await script(page, "scripts/content/zokys-pool-fetch-patch.js")
        await page.evaluate("window.__LX_ACTIVE_MODE__='chat'")
        await page.evaluate("""async () => {
         await fetch('/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',body:JSON.stringify({mode:'build',message:'Keep this exact prompt.'})});
        }""")
        calls = await page.evaluate("calls")
        assert len(calls) == 1 and "eklas" not in calls[0]["url"]
        import json
        assert json.loads(calls[0]["body"]) == {"mode": "chat", "message": "Keep this exact prompt."}
        print("PASS Chat fetch bypass leaves stable Build services untouched")
        await page.close()

        page = await fixture(browser)
        await script(page, "scripts/content/lovablexpro-stop-relay.js")
        await page.evaluate("""() => {
         localStorage.setItem('lxp_cancel_template_v1',JSON.stringify({url:'https://example.com/cancel',method:'POST',body:'',at:Date.now()}));
         window.postMessage({source:'LXP_STOP',type:'FORCE_CANCEL'},'*');
        }""")
        await page.wait_for_timeout(150)
        assert await page.evaluate("calls.length") == 0
        print("PASS forged cancellation URL rejected without a network request")
        await page.close()

        page = await fixture(browser)
        await page.evaluate("""() => {
         window.fetch=async (url,init)=>{calls.push({url,body:init?.body});return new Response('',{status:calls.length===1?503:200});};
        }""")
        await script(page, "scripts/content/lovablexpro-stop-relay.js")
        await page.evaluate("fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat/cancel',{method:'POST',body:'{}'})")
        await page.wait_for_function("calls.length===2")
        assert await page.evaluate("calls[0].url===calls[1].url")
        print("PASS failed cancel retries the same current-project cancellation")
        await page.close()
        await browser.close()

asyncio.run(main())