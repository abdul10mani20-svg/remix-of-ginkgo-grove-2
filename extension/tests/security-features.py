"""Local authenticated-state fixtures for both ZIPs; no live service credentials used."""
import asyncio
import base64
import json
import os
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(os.environ.get("LXP_EXTENSION_DIR", Path(__file__).resolve().parents[1]))
SHOTS = Path("/tmp/browser/security-editions/screenshots")
SHOTS.mkdir(parents=True, exist_ok=True)
PROJECT = "2a9bb4a3-9c04-417d-9083-03ad487bd1d7"
URL = "https://lovable.dev/projects/" + PROJECT
MOCK = r"""
window.saved={trivis_lic_ok:true,trivis_license_key:'fixture-license',trivis_lic_expires:'2099-01-01T00:00:00Z'};
window.calls=[];window.sends=[];window.storageListeners=[];window.runtimeListeners=[];
window.chrome={runtime:{id:'fixture-extension',getURL(){return ''},getManifest(){return {version:'6.38.36'}},onMessage:{addListener(fn){runtimeListeners.push(fn)}},sendMessage(message,callback){
 let responded=false;const done=value=>{responded=true;if(callback)callback(value)};
 for(const fn of runtimeListeners){if(fn(message,{id:'fixture-extension',url:location.href,tab:{id:7,url:location.href}},done)===true || responded)return;}
 if(message.type==='LX_REFRESH_POOL'){done({ok:true,selected:false});return;}
 if(message.type==='LX_SWITCH_QUOTA'){done({ok:true,quota:{remaining:0,limit:2,resets:[],nextResetAt:null}});return;}
 done({ok:true,key:'fixture-license',name:'Fixture User',expires_at:'2099-01-01T00:00:00Z'});
}},storage:{local:{
 get(keys,cb){const result={};for(const k of typeof keys==='string'?[keys]:keys)result[k]=saved[k];if(cb)cb(result);return Promise.resolve(result)},
 set(data,cb){const changes={};for(const k in data){changes[k]={oldValue:saved[k],newValue:data[k]};saved[k]=data[k]};for(const fn of storageListeners)fn(changes,'local');if(cb)cb();return Promise.resolve()},
 remove(keys,cb){const changes={};for(const k of typeof keys==='string'?[keys]:keys){changes[k]={oldValue:saved[k]};delete saved[k]};for(const fn of storageListeners)fn(changes,'local');if(cb)cb();return Promise.resolve()}
},onChanged:{addListener(fn){storageListeners.push(fn)}}},
 tabs:{query:async()=>[{id:7,url:location.href}],sendMessage:async()=>{},reload:async()=>{window.restoreReloaded=true;document.querySelector('#account-state').textContent=await readMainUid()}},
 scripting:{executeScript:async opts=>[{result:await opts.func(...opts.args)}]},
 cookies:{getAll:async()=>[],set:async details=>details,remove:async()=>{}},
};
window.fetch=async (url,init)=>{calls.push({url:String(url),body:init?.body});return new Response(JSON.stringify({ok:true}),{status:200,headers:{'Content-Type':'application/json'}})};
class MockWebSocket {send(data){sends.push(data)}};window.WebSocket=MockWebSocket;
window.writeMain=async uid=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open('firebaseLocalStorageDb',1);r.onupgradeneeded=()=>r.result.createObjectStore('firebaseLocalStorage',{keyPath:'fbase_key'});r.onsuccess=()=>ok(r.result);r.onerror=no});await new Promise((ok,no)=>{const t=db.transaction('firebaseLocalStorage','readwrite');t.objectStore('firebaseLocalStorage').put({fbase_key:'firebase:authUser:AIzaSyBQNjlw9Vp4tP4VVeANzyPJnqbG2wLbYPw:[DEFAULT]',value:{uid,email:uid+'@example.test',stsTokenManager:{accessToken:uid+'-fixture-token',refreshToken:uid+'-fixture-refresh',expirationTime:Date.now()+3600000}}});t.oncomplete=ok;t.onerror=no});db.close()};
window.readMainUid=async()=>{const db=await new Promise(ok=>{const r=indexedDB.open('firebaseLocalStorageDb');r.onsuccess=()=>ok(r.result)});const rows=await new Promise(ok=>{const r=db.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();r.onsuccess=()=>ok(r.result)});db.close();return rows[0]?.value.uid};
"""

async def script(page, name):
    await page.add_script_tag(content=(ROOT / name).read_text())

async def fixture(browser):
    page = await browser.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.route("https://lovable.dev/**", lambda route: route.fulfill(body='<!doctype html><body><h1>Account fixture</h1><p id="account-state">main-fixture</p><form><textarea placeholder="Ask Lovable" aria-label="Project prompt"></textarea><button type="button" aria-label="Send message">Send</button></form></body>', content_type="text/html"))
    await page.goto(URL)
    await page.add_script_tag(content=MOCK)
    await script(page, "scripts/shared/license-policy.js")
    await script(page, "scripts/content/zokys-pool-bridge.js")
    await script(page, "scripts/shared/dual-mode-core.js")
    await page.evaluate("writeMain('main-fixture')")
    return page, errors

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page, errors = await fixture(browser)
        await script(page, "scripts/content/zokys-pool-fetch-patch.js")
        token = 'fixture.' + base64.urlsafe_b64encode(json.dumps({'sub':'main-fixture','exp':4070908800}).encode()).decode().rstrip('=') + '.fixture'
        await page.evaluate("token=>window.testBearer=token", token)
        await page.evaluate("window.__LX_ACTIVE_MODE__='build'")
        status = await page.evaluate("""async () => (await fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',headers:{Authorization:'Bearer '+testBearer},body:JSON.stringify({message:'Build the agreed change.'})})).status""")
        assert status == 202
        assert await page.evaluate("calls.filter(c=>c.url.endsWith('/chat')).length") == 1
        await page.evaluate("saved.trivis_lic_expires='2000-01-01T00:00:00Z';calls=[]")
        await page.evaluate("""fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',body:JSON.stringify({message:'Must not leave the browser.'})})""")
        assert await page.evaluate("calls.length") == 0
        await page.evaluate("window.__LX_ACTIVE_MODE__='chat';new WebSocket().send(JSON.stringify({type:'chat',message:'Blocked expired chat'}))")
        await page.wait_for_timeout(100)
        assert await page.evaluate("sends.length") == 0
        await page.evaluate("""fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',body:JSON.stringify({message:'Blocked native chat'})})""")
        assert await page.evaluate("calls.length") == 0
        await page.evaluate("saved.trivis_lic_expires='2099-01-01T00:00:00Z';new WebSocket().send(JSON.stringify({type:'chat',message:'Allowed active chat',mode:'build'}))")
        await page.wait_for_function("sends.length===1")
        assert json.loads(await page.evaluate("sends[0]"))["mode"] == "chat"
        # Unreadable placeholder stays blocked, without the removed toast.
        await page.evaluate("window.__LX_ACTIVE_MODE__='build'")
        await page.evaluate("""fetch('https://api.lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7/chat',{method:'POST',headers:{Authorization:'Bearer '+testBearer},body:JSON.stringify({message:'.'})})""")
        assert await page.get_by_text("Couldn't read the prompt", exact=False).count() == 0
        assert not errors, errors
        print("PASS", ROOT.name, "active license allows Build/native Chat; expired license blocks fetch and WebSocket; removed toast absent")
        await page.close()

        page, errors = await fixture(browser)
        await script(page, "scripts/main-account-background.js")
        assert await page.evaluate("LXMainAccount.capture()") is True
        await page.evaluate("saved.zokys_pool_access_token='pool-fixture-token';saved.zokys_pool_refresh_token='pool-fixture-refresh';saved.zokys_pool_token_email='pool-fixture@example.test'")
        await page.evaluate("writeMain('pool-fixture')")
        assert await page.evaluate("LXMainAccount.capture()") is True
        await script(page, "scripts/content/trivis-vx-bar.js")
        await page.get_by_title("License", exact=True).click()
        await page.get_by_role("button", name="Account Switch", exact=True).click()
        await page.get_by_role("button", name="Back to your main account", exact=False).click()
        await page.wait_for_function("window.restoreReloaded===true")
        assert await page.locator("#account-state").text_content() == "main-fixture"
        assert await page.evaluate("readMainUid()") == "main-fixture"
        assert await page.evaluate("saved.zokys_pool_refresh_token===undefined && saved.zokys_pool_access_token===undefined")
        assert not errors, errors
        await page.screenshot(path=str(SHOTS / (ROOT.name + "-main-restored.png")))
        print("PASS", ROOT.name, "Back to main account restores original IndexedDB identity, clears pool tokens, and requests reload")
        await page.close()

        page, errors = await fixture(browser)
        await script(page, "scripts/main-account-background.js")
        assert await page.evaluate("LXMainAccount.capture()") is True
        await page.evaluate("saved.zokys_main_auth_backup.snapshots[location.origin].origin='https://invalid.example'")
        result = await page.evaluate("new Promise(resolve=>chrome.runtime.sendMessage({type:'ZOKYS_RESTORE_MAIN_ACCOUNT'},resolve))")
        assert result["ok"] is False
        assert await page.evaluate("window.__LX_RESTORING_MAIN__===false")
        assert await page.evaluate("!!saved.zokys_main_auth_backup")
        print("PASS", ROOT.name, "failed restore keeps backup and releases the temporary browser lock")
        await page.close()
        await browser.close()

asyncio.run(main())
