"""Exercise installed manual/automatic switch flows with synthetic accounts only."""
import asyncio
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright

SOURCE = Path(os.environ.get("LXP_EXTENSION_DIR", Path(__file__).resolve().parents[1]))
OUT = Path("/tmp/browser/switch-repairs")
OUT.mkdir(parents=True, exist_ok=True)
URL = "https://lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7"
HTML = """<!doctype html><html><body>
<header><button aria-haspopup="menu" style="position:absolute;left:40%;top:12px">Project</button></header>
<h1>Authorized project fixture</h1><form><textarea placeholder="Ask Lovable"></textarea><button type="button" aria-label="Send message">Send</button></form>
<script>
window.invites=[];
document.querySelector('header button').onclick=()=>{
 const menu=document.createElement('section');menu.setAttribute('role','menu');
 menu.innerHTML='<button>Share</button>';
 menu.querySelector('button').onclick=()=>{
  menu.remove();const dialog=document.createElement('section');dialog.setAttribute('role','dialog');
  dialog.innerHTML='<form><input placeholder="name@example.com"><button type="submit" disabled>Invite</button><button type="button" aria-label="Close">Close</button></form>';
  const input=dialog.querySelector('input');input.oninput=()=>dialog.querySelector('[type=submit]').disabled=!input.value.includes('@');
  dialog.querySelector('form').onsubmit=e=>{e.preventDefault();invites.push(input.value)};
  dialog.querySelector('[aria-label=Close]').onclick=()=>dialog.remove();document.body.append(dialog);
 };
 document.body.append(menu);
};
window.seedMain=async()=>{
 await new Promise(resolve=>{const r=indexedDB.deleteDatabase('firebaseLocalStorageDb');r.onsuccess=resolve;r.onerror=resolve});
 const db=await new Promise(resolve=>{const r=indexedDB.open('firebaseLocalStorageDb',1);r.onupgradeneeded=()=>r.result.createObjectStore('firebaseLocalStorage',{keyPath:'fbase_key'});r.onsuccess=()=>resolve(r.result)});
 await new Promise(resolve=>{const t=db.transaction('firebaseLocalStorage','readwrite');t.objectStore('firebaseLocalStorage').put({fbase_key:'firebase:authUser:fixture:[DEFAULT]',value:{uid:'main-fixture',email:'main@example.test',stsTokenManager:{accessToken:'main-fixture-token',refreshToken:'main-fixture-refresh',expirationTime:Date.now()+3600000}}});t.oncomplete=resolve});db.close();
};
</script></body></html>"""


async def main():
    async with async_playwright() as p:
        context = await p.chromium.launch_persistent_context(
            tempfile.mkdtemp(prefix=SOURCE.name + "-", dir=OUT), headless=True,
            args=[f"--disable-extensions-except={SOURCE}", f"--load-extension={SOURCE}"])
        worker = context.service_workers[0] if context.service_workers else await context.wait_for_event("serviceworker")
        await worker.evaluate("""async()=>{
          globalThis.fixtureSwitches=0;globalThis.fixtureAccepts=0;globalThis.fixtureTimes=[];
          globalThis.fetch=async(url,init)=>{
            let data={ok:true,valid:true,status:'active',expiresAt:'2099-01-01T00:00:00Z'};
            if(String(url).endsWith('/switch')){
              const body=JSON.parse(init.body);
              if(body.license_key!=='LXC-FIXTR-FIXTR-FIXTR-FIXTR')throw Error('Missing fixture license');
              fixtureSwitches++;fixtureTimes.push(Date.now());
              data={ok:true,id_token:'pool-fixture-token-'+fixtureSwitches,refresh_token:'pool-fixture-refresh-'+fixtureSwitches,email:'pool'+fixtureSwitches+'@example.test',uid:'pool-fixture-'+fixtureSwitches,expires_at:Math.floor(Date.now()/1000)+3600};
            }
            if(String(url).endsWith('/collaborators/accept-invite')){
              if(init.method!=='PUT')throw Error('Wrong acceptance method');
              fixtureAccepts++;return new Response(null,{status:204});
            }
            if(String(url).endsWith('/quota'))data={ok:true,limit:2,remaining:Math.max(0,2-fixtureSwitches),resets:fixtureTimes.map(t=>t+(24*60+5)*60000)};
            return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
          };
          await chrome.storage.local.clear();
          await chrome.storage.local.set({trivis_lic_ok:true,trivis_license_key:'LXC-FIXTR-FIXTR-FIXTR-FIXTR',trivis_lic_expires:'2099-01-01T00:00:00Z'});
        }""")
        await context.route("https://lovable.dev/**", lambda route: route.fulfill(body=HTML, content_type="text/html"))
        await context.route("https://api.lovable.dev/**", lambda route: route.fulfill(json={"ok": True}))
        await context.route("https://io.eklas.dev/**", lambda route: route.fulfill(json={"ok": True}))
        page = await context.new_page()
        await page.goto(URL, wait_until="domcontentloaded")
        await page.evaluate("seedMain()")
        await page.get_by_title("License", exact=True).click()
        await page.get_by_role("button", name="Account Switch", exact=True).click()
        await page.wait_for_function("document.querySelector('#zk-sw-quota b')?.textContent==='2 / 2'")
        await page.locator("#zokys-switch-go").click()
        for _ in range(100):
            if await worker.evaluate("fixtureAccepts===1"): break
            await page.wait_for_timeout(200)
        assert await worker.evaluate("fixtureSwitches") == 1
        assert await worker.evaluate("fixtureAccepts") == 1
        assert await page.evaluate("invites") == ["pool1@example.test"]
        await page.wait_for_function("!document.querySelector('#zokys-switch-shield')")
        # The automatic path must run the same invite/accept flow, not just swap a token.
        await page.evaluate("window.postMessage({__foxgen_type:'FOXGEN_AUTO_SWITCH'},location.origin)")
        for _ in range(100):
            if await worker.evaluate("fixtureAccepts===2"): break
            await page.wait_for_timeout(200)
        assert await worker.evaluate("fixtureSwitches") == 2
        assert await worker.evaluate("fixtureAccepts") == 2
        assert await page.evaluate("invites") == ["pool1@example.test", "pool2@example.test"]
        selected = await worker.evaluate("(async()=>{const s=await chrome.storage.local.get(['zokys_pool_token_email','zokys_pool_refresh_token','zokys_pending_invite_email']);return {email:s.zokys_pool_token_email,hasRefresh:!!s.zokys_pool_refresh_token,pending:!!s.zokys_pending_invite_email}})()")
        assert selected == {"email": "pool2@example.test", "hasRefresh": True, "pending": False}
        await page.get_by_title("License", exact=True).click()
        await page.get_by_role("button", name="Account Switch", exact=True).click()
        await page.wait_for_function("document.querySelector('#zk-sw-quota b')?.textContent==='0 / 2'")
        assert await page.locator("#zokys-switch-go").is_disabled()
        await page.locator("#zokys-switch-modal").screenshot(path=str(OUT / (SOURCE.name + "-completed.png")))
        print("PASS", SOURCE.name, "manual and automatic switches each invite and directly accept once; refresh metadata retained; exact exhausted quota blocks the button")
        await context.close()


asyncio.run(main())