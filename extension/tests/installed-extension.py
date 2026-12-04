"""Install the real MV3 extension in Chromium against test-only login fixtures; no live account exchange."""
import asyncio
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright

OUT=Path('/tmp/browser/installed-extension')
OUT.mkdir(parents=True,exist_ok=True)
SOURCE=Path(os.environ.get('LXP_EXTENSION_DIR',Path(__file__).resolve().parents[1]))
URL='https://lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7'
HTML='''<!doctype html><body><h1>Signed-in account fixture</h1><p id="account-state">Loading original session</p><form><textarea placeholder="Ask Lovable"></textarea><button type="button" aria-label="Send message">Send</button></form><script>
window.writeMain=async uid=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open('firebaseLocalStorageDb',1);r.onupgradeneeded=()=>r.result.createObjectStore('firebaseLocalStorage',{keyPath:'fbase_key'});r.onsuccess=()=>ok(r.result);r.onerror=no});await new Promise((ok,no)=>{const t=db.transaction('firebaseLocalStorage','readwrite');t.objectStore('firebaseLocalStorage').put({fbase_key:'firebase:authUser:fixture:[DEFAULT]',value:{uid,email:uid+'@example.test',stsTokenManager:{accessToken:uid+'-fixture-token',refreshToken:uid+'-fixture-refresh',expirationTime:Date.now()+3600000}}});t.oncomplete=ok;t.onerror=no});db.close()};
window.readMainUid=async()=>{const db=await new Promise(ok=>{const r=indexedDB.open('firebaseLocalStorageDb');r.onsuccess=()=>ok(r.result)});if(!db.objectStoreNames.contains('firebaseLocalStorage')){db.close();return 'No account'};const rows=await new Promise(ok=>{const r=db.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();r.onsuccess=()=>ok(r.result)});db.close();return rows[0]?.value.uid};
readMainUid().then(uid=>document.querySelector('#account-state').textContent=uid);
</script></body>'''

async def main():
 async with async_playwright() as p:
  for folder in [SOURCE]:
   edition=folder.name
   context=await p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix=edition+'-',dir=OUT),headless=True,args=[f'--disable-extensions-except={folder}',f'--load-extension={folder}'])
   worker=context.service_workers[0] if context.service_workers else await context.wait_for_event('serviceworker',timeout=20000)
   await worker.evaluate("""async()=>{
    globalThis.fetch=async()=>new Response(JSON.stringify({ok:true,valid:true,status:'active',daily_switch_limit:2,remaining_switches:0}),{status:200,headers:{'Content-Type':'application/json'}});
    await chrome.storage.local.set({trivis_lic_ok:true,trivis_license_key:'LXC-FIXTR-FIXTR-FIXTR-FIXTR',trivis_lic_expires:'2099-01-01T00:00:00Z'});
   }""")
   await context.route('https://lovable.dev/**',lambda route:route.fulfill(body=HTML,content_type='text/html'))
   page=await context.new_page()
   await page.goto(URL,wait_until='domcontentloaded')
   await page.wait_for_function('!!window.LXLicense')
   assert await page.evaluate("typeof chrome.storage==='undefined'")
   assert await page.evaluate('LXLicense.requireActive()') is True
   await worker.evaluate("chrome.storage.local.set({trivis_lic_expires:'2000-01-01T00:00:00Z'})")
   assert await page.evaluate('LXLicense.requireActive()') is False
   for _ in range(50):
    if await worker.evaluate("(async()=>!(await chrome.storage.local.get('trivis_license_key')).trivis_license_key)()"):break
    await page.wait_for_timeout(100)
   await worker.evaluate("chrome.storage.local.set({trivis_lic_ok:true,trivis_license_key:'LXC-FIXTR-FIXTR-FIXTR-FIXTR',trivis_lic_expires:'2099-01-01T00:00:00Z'})")
   await page.wait_for_function("!document.querySelector('#zokys-pro-gate')")
   # The empty DB opened by the initial fixture has no store; remove it before seeding.
   await page.evaluate("new Promise(resolve=>{const r=indexedDB.deleteDatabase('firebaseLocalStorageDb');r.onsuccess=resolve;r.onerror=resolve})")
   await page.evaluate("writeMain('main-fixture')")
   assert await worker.evaluate('LXMainAccount.capture()') is True
   await worker.evaluate("chrome.storage.local.set({zokys_pool_access_token:'pool-fixture-token',zokys_pool_refresh_token:'pool-fixture-refresh',zokys_pool_token_email:'pool-fixture@example.test'})")
   await page.evaluate("async()=>{await writeMain('pool-fixture');document.querySelector('#account-state').textContent='pool-fixture'}")
   await page.get_by_title('License',exact=True).click()
   await page.get_by_role('button',name='Account Switch',exact=True).click()
   await page.get_by_role('button',name='Back to your main account',exact=False).click()
   await page.wait_for_function("document.querySelector('#account-state').textContent==='main-fixture'")
   assert await worker.evaluate("(async()=>{const s=await chrome.storage.local.get(['zokys_pool_access_token','zokys_pool_refresh_token']);return !s.zokys_pool_access_token&&!s.zokys_pool_refresh_token})()")
   await page.locator('#account-state').screenshot(path=str(OUT/(edition+'-real-restore.png')))
   print('PASS',edition,'real MAIN-to-isolated license bridge; real Chrome scripting backup; button restores original auth and reloads')
   await context.close()

asyncio.run(main())
