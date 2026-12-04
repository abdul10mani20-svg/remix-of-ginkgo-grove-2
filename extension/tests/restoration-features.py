"""Installed MV3 regression checks against local service/account fixtures, not live accounts."""
import asyncio
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright

SOURCE = Path(os.environ.get("LXP_EXTENSION_DIR", Path(__file__).resolve().parents[1]))
OUT = Path("/tmp/browser/restoration")
OUT.mkdir(parents=True, exist_ok=True)
URL = "https://lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7"
HTML = """<!doctype html><html><body><h1>Project fixture</h1><form>
<textarea placeholder="Ask Lovable" aria-label="Project prompt"></textarea><input type="file">
<button type="button" data-testid="chat-input-mode-selector" aria-haspopup="menu">Chat</button>
<button type="button" aria-label="Send message">Send</button></form><script>
window.sends=[];
document.querySelector('[data-testid]').onclick=()=>{
 const trigger=document.querySelector('[data-testid]'); trigger.setAttribute('aria-expanded','true');
 setTimeout(()=>{if(document.querySelector('[role=menu]'))return; const menu=document.createElement('div');menu.setAttribute('role','menu');menu.setAttribute('data-vaul-drawer','');
 for(const mode of ['chat','build']){const b=document.createElement('button');b.dataset.testid='project-chat-mode-'+mode;b.setAttribute('role','menuitem');b.textContent=mode;b.onclick=()=>setTimeout(()=>{trigger.textContent=mode;trigger.setAttribute('aria-expanded','false');menu.remove()},1100);menu.append(b)}document.body.append(menu)},700)
};
document.querySelector('[aria-label="Send message"]').onclick=()=>sends.push({mode:document.querySelector('[data-testid]').textContent,text:document.querySelector('textarea').value});
</script></body></html>"""

async def main():
 async with async_playwright() as p:
  context = await p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="restore-", dir=OUT), headless=True, args=[f"--disable-extensions-except={SOURCE}", f"--load-extension={SOURCE}"])
  worker = context.service_workers[0] if context.service_workers else await context.wait_for_event("serviceworker")
  await worker.evaluate("""async()=>{
   globalThis.fixtureRevoked=false;globalThis.fixtureRefreshes=0;
   globalThis.fixtureResets=[Date.now()+5000,Date.now()+7200000];
   globalThis.fetch=async(url)=>{
    let data={ok:true,valid:!fixtureRevoked,status:fixtureRevoked?'revoked':'active',expiresAt:'2099-01-01T00:00:00Z'};
    if(String(url).endsWith('/refresh')){fixtureRefreshes++;data={ok:true,id_token:'renewed-fixture-token',refresh_token:'renewed-fixture-refresh'}};
    if(String(url).endsWith('/quota'))data={ok:true,limit:2,remaining:fixtureResets.filter(t=>t>Date.now()).length===2?0:1,resets:fixtureResets.filter(t=>t>Date.now())};
    return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}})
   };
   await chrome.storage.local.clear();
  }""")
  await context.route("https://lovable.dev/**", lambda route: route.fulfill(body=HTML, content_type="text/html"))
  page = await context.new_page()
  errors=[]
  page.on("pageerror", lambda e: errors.append(str(e)))
  await page.goto(URL, wait_until="domcontentloaded")
  await page.locator("#zokys-pro-gate").wait_for(state="visible")
  await page.locator("#zokys-pro-gate").screenshot(path=str(OUT/(SOURCE.name+"-fresh-gate.png")))
  assert await page.evaluate("document.documentElement.style.overflow") == "hidden"
  # Activate through the actual extension form and service worker.
  await page.locator("#zokys-gate-key").fill("LXC-FIXTR-FIXTR-FIXTR-FIXTR")
  await page.locator("#zokys-gate-btn").click()
  await page.locator("#zokys-pro-gate").wait_for(state="detached")
  assert await page.evaluate("LXLicense.requireActive()") is True
  print("PASS", SOURCE.name, "fresh-install lock and valid-key activation through installed extension")
  # Exact expiry, not a storage update, must trigger the screen lock.
  await worker.evaluate("chrome.storage.local.set({trivis_lic_expires:new Date(Date.now()+1500).toISOString()})")
  await page.locator("#zokys-pro-gate").wait_for(state="visible",timeout=5000)
  assert await page.evaluate("LXLicense.requireActive()") is False
  await worker.evaluate("chrome.storage.local.set({trivis_lic_ok:true,trivis_license_key:'LXC-FIXTR-FIXTR-FIXTR-FIXTR',trivis_lic_expires:'2099-01-01T00:00:00Z'})")
  await page.locator("#zokys-pro-gate").wait_for(state="detached")
  # Exercise the unchanged Happy Little revalidation path with a revoked fixture reply.
  await worker.evaluate("async()=>{fixtureRevoked=true;await revalidateFromServer()}")
  await page.locator("#zokys-pro-gate").wait_for(state="visible")
  assert await page.evaluate("LXLicense.requireActive()") is False
  await worker.evaluate("fixtureRevoked=false")
  await page.locator("#zokys-gate-key").fill("LXC-FIXTR-FIXTR-FIXTR-FIXTR")
  await page.locator("#zokys-gate-btn").click()
  await page.locator("#zokys-pro-gate").wait_for(state="detached")
  print("PASS", SOURCE.name, "expiry timer, Happy Little revocation, and reactivation")
  # Aging pool token survives identity mismatch, reload and a fresh tab.
  await worker.evaluate("chrome.storage.local.set({zokys_pool_access_token:'old-fixture-token',zokys_pool_refresh_token:'fixture-refresh',zokys_pool_token_email:'pool@example.test',zokys_pool_token_at:Date.now()-51*60000,zokys_pool_owner_uid:'original-fixture-owner'})")
  await page.reload(wait_until="domcontentloaded")
  await page.wait_for_function("!!window.LXLicense")
  for _ in range(50):
   if await worker.evaluate("fixtureRefreshes>0"): break
   await page.wait_for_timeout(100)
  assert await worker.evaluate("(async()=> (await chrome.storage.local.get('zokys_pool_access_token')).zokys_pool_access_token)()") == "renewed-fixture-token"
  await page.evaluate("window.dispatchEvent(new CustomEvent('__foxgen_user_uid__',{detail:{uid:'different-fixture-user'}}))")
  await page.wait_for_timeout(200)
  await page.close()
  page=await context.new_page();await page.goto(URL,wait_until="domcontentloaded")
  assert await worker.evaluate("(async()=> (await chrome.storage.local.get('zokys_pool_access_token')).zokys_pool_access_token)()") == "renewed-fixture-token"
  print("PASS", SOURCE.name, "aging-session refresh and retained pool account across reload, identity observation and tab reopen")
  # A rejected session renews the same pool account once, not /switch.
  relay_calls=[]
  async def relay_fixture(route):
   endpoint=route.request.url.rsplit('/',1)[-1]
   relay_calls.append(endpoint)
   first_session=endpoint=='session' and relay_calls.count('session')==1
   await route.fulfill(status=401 if first_session else 200,json={"ok":not first_session})
  await context.route("https://io.eklas.dev/**",relay_fixture)
  before_refreshes=await worker.evaluate("fixtureRefreshes")
  await page.evaluate("""async()=>{
   window.__LX_ACTIVE_MODE__='build';
   const r=await fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',body:JSON.stringify({message:'Verify session renewal without changing accounts.'})});
   window.fixtureSendStatus=r.status;
  }""")
  assert await page.evaluate("fixtureSendStatus")==202
  assert await worker.evaluate("fixtureRefreshes")==before_refreshes+1
  assert relay_calls==['session','session','chat'],relay_calls
  print("PASS", SOURCE.name, "one bounded 401 renewal and prompt retry through the same selected account")
  for width in [1280,390]:
   await page.set_viewport_size({"width":width,"height":1800})
   await page.get_by_title("Chat",exact=True).click()
   await page.locator("#lx-btn-buildit").wait_for(state="visible")
   await page.locator("#lx-btn-buildit").click()
   await page.wait_for_function("sends.length>0",timeout=20000)
   sent=await page.evaluate("sends[sends.length-1]")
   assert sent["mode"].lower()=="build",sent
   assert await page.locator('form input[type=file]').evaluate("async e=>(await e.files[0].text()).trim()") == "buildit"
   # A native user choice must be adopted by extension controls.
   await page.locator('[data-testid="chat-input-mode-selector"]').click()
   await page.locator('[data-testid="project-chat-mode-chat"]').click()
   await page.wait_for_function("window.__LX_ACTIVE_MODE__==='chat'",timeout=6000)
   await page.locator("#zokys-vx-panel").screenshot(path=str(OUT/(SOURCE.name+f"-panel-{width}.png")))
   await page.evaluate("sends=[]")
  print("PASS", SOURCE.name, "delayed desktop/mobile drawer, buildit switches before send, native Chat follows back")
  # Exercise the actual touch-pointer listeners at mobile width.
  panel=page.locator('#zokys-vx-panel')
  before_box=await panel.bounding_box()
  await page.locator('#zokys-vx-header').dispatch_event('pointerdown',{'pointerId':7,'pointerType':'touch','button':0,'clientX':40,'clientY':100})
  await page.locator('#zokys-vx-header').dispatch_event('pointermove',{'pointerId':7,'pointerType':'touch','clientX':390,'clientY':-200})
  await page.locator('#zokys-vx-header').dispatch_event('pointerup',{'pointerId':7,'pointerType':'touch'})
  await page.wait_for_timeout(500)
  after_box=await panel.bounding_box()
  assert before_box and after_box and abs(before_box['y']-after_box['y'])>20
  assert after_box['x']>=0 and after_box['x']+after_box['width']<=392,after_box
  await panel.screenshot(path=str(OUT/(SOURCE.name+'-touch-drag.png')))
  print('PASS',SOURCE.name,'mobile touch-pointer drag remains interactive and on screen')
  await page.get_by_title("License",exact=True).click()
  await page.get_by_role("button",name="Account Switch",exact=True).click()
  await worker.evaluate("fixtureResets=[Date.now()+5000,Date.now()+7200000]")
  # Reopen to read a fresh quota with a near reset.
  await page.locator("#zokys-switch-cancel").click()
  await page.get_by_role("button",name="Account Switch",exact=True).click()
  await page.wait_for_function("document.querySelector('#lx-switch-countdowns')?.textContent.includes('Switch 1:')")
  assert await page.locator("#zokys-switch-go").is_disabled()
  before=await page.locator("#lx-switch-countdowns").text_content()
  await page.wait_for_timeout(1200)
  assert await page.locator("#lx-switch-countdowns").text_content()!=before
  await page.wait_for_function("!document.querySelector('#zokys-switch-go').disabled",timeout=12000)
  assert await worker.evaluate("(async()=>!!(await chrome.storage.local.get('lx_switch_history')).lx_switch_history.quota)()")
  await page.locator("#lx-switch-countdowns").screenshot(path=str(OUT/(SOURCE.name+"-live-countdown.png")))
  print("PASS", SOURCE.name, "persistent per-switch ticking clocks and worker-confirmed unlock")
  assert not errors, errors
  await context.close()

asyncio.run(main())