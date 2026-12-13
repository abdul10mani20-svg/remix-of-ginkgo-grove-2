"""Installed MV3 prompt lifecycle checks. All accounts and network replies are fixtures."""
import asyncio
import os
import tempfile
from pathlib import Path
from playwright.async_api import async_playwright, expect

SOURCE = Path(os.environ.get("LXP_EXTENSION_DIR", Path(__file__).resolve().parents[1]))
OUT = Path("/tmp/browser/prompt-routing")
OUT.mkdir(parents=True, exist_ok=True)
URL = "https://lovable.dev/projects/2a9bb4a3-9c04-417d-9083-03ad487bd1d7"
PROJECT = URL.rsplit("/", 1)[-1]
HTML = """<!doctype html><html><body><h1>Prompt lifecycle fixture</h1>
<header><button aria-label="Share">Share</button></header>
<form><textarea aria-label="Project prompt" placeholder="Ask Lovable"></textarea>
<input type="file"><button type="button" aria-label="Send message">Send</button></form>
<output aria-label="Send result"></output><script>
window.fixtureMainToken='eyJmaXh0dXJlIjp0cnVlfQ.'+btoa(JSON.stringify({sub:'main-fixture'}))+'.fixture';
localStorage.setItem('firebase:authUser:fixture:[DEFAULT]',JSON.stringify({stsTokenManager:{accessToken:fixtureMainToken,expirationTime:Date.now()+3600000}}));
window.invites=[]; window.sendResults=[];
document.querySelector('[aria-label="Send message"]').onclick=async()=>{
 const file=document.querySelector('input[type=file]').files[0];
 const message=document.querySelector('textarea').value;
 const r=await fetch('https://api.lovable.dev'+location.pathname+'/chat',{
 method:'POST',headers:{Authorization:'Bearer '+fixtureMainToken,'Content-Type':'application/json'},
 body:JSON.stringify({message,messages:[{role:'user',content:message}],files:file?[{name:file.name}]:[]})});
 sendResults.push(r.status);document.querySelector('output').textContent=String(r.status);
};
document.querySelector('[aria-label=Share]').onclick=()=>{
 const d=document.createElement('section');d.setAttribute('role','dialog');
 d.innerHTML='<form><input type="email" placeholder="name@example.com"><button type="submit">Invite</button><button type="button" aria-label="Close">Close</button></form>';
 d.querySelector('form').onsubmit=e=>{e.preventDefault();invites.push(d.querySelector('input').value)};
 d.querySelector('[aria-label=Close]').onclick=()=>d.remove();document.body.append(d);
};
</script></body></html>"""

async def main():
 async with async_playwright() as p:
  context = await p.chromium.launch_persistent_context(
   tempfile.mkdtemp(prefix=SOURCE.name+'-',dir=OUT),headless=True,
   viewport={'width':1280,'height':1800},
   args=[f'--disable-extensions-except={SOURCE}',f'--load-extension={SOURCE}'])
  worker=context.service_workers[0] if context.service_workers else await context.wait_for_event('serviceworker')
  await worker.evaluate("""async()=>{
   globalThis.fixtureSwitches=0;globalThis.fixtureAccepts=0;globalThis.fixtureRefreshes=0;
   globalThis.fixtureRefreshRejected=false;
   globalThis.fetch=async(url,init)=>{
    let data={ok:true,valid:true,status:'active',expiresAt:'2099-01-01T00:00:00Z'};
    if(String(url).endsWith('/switch')){fixtureSwitches++;data={ok:true,id_token:'pool-fixture-'+fixtureSwitches,refresh_token:'refresh-fixture-'+fixtureSwitches,email:'pool'+fixtureSwitches+'@example.test',uid:'pool-fixture-'+fixtureSwitches}};
    if(String(url).endsWith('/refresh')){fixtureRefreshes++;data=fixtureRefreshRejected?{ok:false}:{ok:true,id_token:'pool-fixture-'+fixtureSwitches,refresh_token:'refresh-fixture-'+fixtureSwitches}};
    if(String(url).endsWith('/collaborators/accept-invite')){fixtureAccepts++;return new Response(null,{status:204})};
    if(String(url).endsWith('/quota'))data={ok:true,limit:4,remaining:4-fixtureSwitches};
    return new Response(JSON.stringify(data),{status:data.ok?200:401,headers:{'Content-Type':'application/json'}})
   };
   await chrome.storage.local.clear();await chrome.storage.local.set({trivis_lic_ok:true,trivis_license_key:'LXC-FIXTR-FIXTR-FIXTR-FIXTR',trivis_lic_expires:'2099-01-01T00:00:00Z'});
  }""")
  traffic=[];native=[];session={"token":None};errors=[]
  async def eklas(route):
   endpoint=route.request.url.rsplit('/',1)[-1];body=route.request.post_data_json
   if endpoint=='session': session['token']=body['token']
   traffic.append({'endpoint':endpoint,'body':body,'account':session['token']})
   if endpoint=='chat' and body.get('message')=='WebSocket selected-account fixture':
    await route.request.frame.evaluate('window.__lxpVisualFixtureChatCount=1')
   await route.fulfill(json={'ok':True})
  async def native_route(route):
   native.append(route.request.url);await route.fulfill(json={'ok':True})
  await context.route('https://lovable.dev/**',lambda route:route.fulfill(body=HTML,content_type='text/html'))
  await context.route('https://api.lovable.dev/**',native_route)
  await context.route('https://io.eklas.dev/**',eklas)
  diagnostics=[]
  page=await context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
  page.on('console',lambda m: diagnostics.append(m.text) if any(t in m.text for t in ['body read error','session not ready','renewal','synthetic error','parsed —','pool session','syncing session']) else None)
  await page.goto(URL,wait_until='domcontentloaded')
  await page.wait_for_function('window.LXLicense && window.__lovablexproPromptFileEngine__')
  # Seed an actual Firebase auth record so the normal pre-switch backup exists.
  await page.evaluate("""async()=>{
   const db=await new Promise(resolve=>{const r=indexedDB.open('firebaseLocalStorageDb',1);r.onupgradeneeded=()=>r.result.createObjectStore('firebaseLocalStorage',{keyPath:'fbase_key'});r.onsuccess=()=>resolve(r.result)});
   await new Promise(resolve=>{const t=db.transaction('firebaseLocalStorage','readwrite');t.objectStore('firebaseLocalStorage').put({fbase_key:'firebase:authUser:fixture:[DEFAULT]',value:{uid:'main-fixture',email:'main@example.test',stsTokenManager:{accessToken:fixtureMainToken,refreshToken:'main-refresh-fixture',expirationTime:Date.now()+3600000}}});t.oncomplete=resolve});db.close();
  }""")
  await page.evaluate("window.__LX_ACTIVE_MODE__='build';window.fixtureInitialFetch=window.fetch")
  async def send(text,account):
   await page.wait_for_function('!window.__lxpSendInProgress')
   await page.get_by_label('Send result',exact=True).evaluate("el=>el.textContent=''")
   before=len([r for r in traffic if r['endpoint']=='chat'])
   await page.get_by_role('textbox',name='Project prompt',exact=True).fill(text)
   await page.get_by_role('button',name='Send message',exact=True).click()
   try:
    await expect(page.get_by_label('Send result',exact=True)).to_have_text('202')
   except Exception:
    print(await page.locator('body').aria_snapshot())
    print('fixture failure state',await page.evaluate('({statuses:sendResults,composer:document.querySelector("textarea").value})'))
    print('fixture renewal count',await worker.evaluate('fixtureRefreshes'))
    print('routing diagnostics',diagnostics[-12:])
    await page.screenshot(path=str(OUT/(SOURCE.name+'-failure.png')))
    raise
   chats=[r for r in traffic if r['endpoint']=='chat']
   assert len(chats)==before+1,(len(chats),before)
   last=chats[-1]
   assert last['body']['message']==text,last['body']['message']
   assert last['body']['messages'][-1]['content']==text
   assert last['account']==account,(last['account'],account)
   assert last['body']['projectId']==PROJECT
   if account==main_token:
    assert last['body']['intent']=='edit'
    assert 'selected_elements' not in last['body'] and 'view' not in last['body']
   else:
    assert last['body']['intent']=='visual_edit' and last['body']['view']=='preview'
    assert last['body']['thread_id']=='main'
    assert last['body']['selected_elements']==[{'tag_name':'div','selector':'#root','component_name':'src/App.tsx','inner_text':''}]
   assert not native,native
   await page.evaluate('sendResults=[]')
  main_token=await page.evaluate('fixtureMainToken')
  await send('Before switching: preserve the full original prompt.',main_token)
  for n in [1,2]:
   await page.get_by_title('License',exact=True).click()
   await page.get_by_role('button',name='Account Switch',exact=True).click()
   await page.locator('#zokys-switch-go').click()
   await worker.evaluate("""n=>new Promise((resolve,reject)=>{const end=Date.now()+15000;function check(){if(fixtureAccepts>=n)return resolve();if(Date.now()>end)return reject(new Error('Invite did not complete'));setTimeout(check,50)}check()})""",n)
   await expect(page.locator('#zokys-switch-shield')).to_have_count(0)
   assert await worker.evaluate('fixtureAccepts')==n
   await send(f'After switch {n}: route exactly once as the selected pool account.',f'pool-fixture-{n}')
   assert await page.evaluate('window.fetch===fixtureInitialFetch'),'Switch stacked another fetch interceptor'
  await page.reload(wait_until='domcontentloaded')
  await page.wait_for_function('window.LXLicense && window.__lovablexproPromptFileEngine__')
  await page.evaluate("window.__LX_ACTIVE_MODE__='build'")
  await send('After reload: keep the second selected account.', 'pool-fixture-2')
  # An old timestamp clears the page cache; renewal may legitimately return the same token.
  await worker.evaluate('chrome.storage.local.set({zokys_pool_token_at:Date.now()-56*60000})')
  await send('Same-token renewal must restore pool routing, not use the main account.','pool-fixture-2')
  assert await worker.evaluate('fixtureRefreshes')==1
  before=len([r for r in traffic if r['endpoint']=='chat'])
  await page.evaluate("WebSocket.prototype.send.call({},JSON.stringify({type:'chat',message:'WebSocket selected-account fixture'}))")
  await page.wait_for_function("window.__lxpVisualFixtureChatCount > 0")
  assert traffic[-1]['endpoint']=='chat' and traffic[-1]['account']=='pool-fixture-2'
  assert traffic[-1]['body']['message']=='WebSocket selected-account fixture'
  assert traffic[-1]['body']['intent']=='visual_edit'
  # A failed renewal blocks sending and keeps the stored selected account.
  before=len(traffic)
  await worker.evaluate('fixtureRefreshRejected=true;chrome.storage.local.set({zokys_pool_token_at:Date.now()-56*60000})')
  await page.evaluate("async()=>{const r=await fetch('https://api.lovable.dev'+location.pathname+'/chat',{method:'POST',body:JSON.stringify({message:'Blocked renewal fixture'})});window.failedRenewalStatus=r.status}")
  assert await page.evaluate('failedRenewalStatus')==500
  assert len(traffic)==before
  assert await worker.evaluate("(async()=>(await chrome.storage.local.get('zokys_pool_access_token')).zokys_pool_access_token)()")=='pool-fixture-2'
  await page.get_by_title('License',exact=True).click()
  await page.get_by_role('button',name='Account Switch',exact=True).click()
  async with page.expect_navigation(wait_until='domcontentloaded'):
   await page.get_by_role('button',name='Back to your main account',exact=False).click()
  await page.wait_for_function('window.LXLicense && window.__lovablexproPromptFileEngine__ && !document.querySelector("#zokys-switch-modal")')
  await page.evaluate("window.__LX_ACTIVE_MODE__='build'")
  assert not await worker.evaluate("(async()=>(await chrome.storage.local.get('zokys_pool_access_token')).zokys_pool_access_token)()")
  await send('After returning to main: restore original prompt identity.',main_token)
  await page.locator('h1').screenshot(path=str(OUT/(SOURCE.name+'-prompt-flow.png')))
  assert not errors,errors
  print('PASS',SOURCE.name,'actual composer sends before/after two switches, full text, one dispatch, reload, same-token renewal, WebSocket, failed renewal and main-account return')
  await context.close()

asyncio.run(main())