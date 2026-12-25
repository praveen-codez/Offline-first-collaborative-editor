// Real Chromium, real CodeMirror typing, IndexedDB and a local Durable Object. Start `wrangler dev --port 8799` first.
import {chromium} from 'playwright-core';import {build} from 'esbuild';import http from 'node:http'
const js=(await build({entryPoints:['tests/app.mjs'],bundle:true,format:'esm',write:false})).outputFiles[0].text
process.on('uncaughtException',async e=>{console.log(e.message.split('\n')[0]);for(const p of globalThis.all??[])console.log(await p.evaluate(()=>[window.status_,text(),sync.ws?.readyState,sync.queue.length,sync.waiting.size,document.body.innerText,rec.open]));process.exit(1)})
const srv=http.createServer((q,r)=>{r.setHeader('content-type',q.url==='/a.js'?'text/javascript':'text/html');r.end(q.url==='/a.js'?js:'<!doctype html><body><script type=module src=/a.js></script>')}).listen(8798)
const b=await chromium.launch({executablePath:process.env.CHROME||undefined});let bad=0
const eq=(n,g,w)=>{const ok=g===w;if(!ok)bad++;console.log(ok?'ok  ':'FAIL',n,'->',g,ok?'':'(want '+w+')')}
const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async(p,f,...a)=>p.waitForFunction(f,a[0],{timeout:8000})
const device=async()=>{const c=await b.newContext(),p=await c.newPage();p.on('pageerror',e=>{bad++;console.log('PAGE ERROR',e.message)});await p.goto('http://127.0.0.1:8798/');await until(p,()=>window.ready);return p}
const caret=(p,t)=>p.evaluate(t=>{const s=view.state.doc.toString(),i=s.indexOf(t)+t.length;view.focus();view.dispatch({selection:{anchor:i}})},t)
const [o,a,r]=await Promise.all([device(),device(),device()])
const id=await o.evaluate(()=>newKey());for(const [p,n] of [[o,'Owner'],[a,'Asha'],[r,'Ravi']])await p.evaluate(([n,id])=>start(n,id,8799),[n,id])
const go=(p,on)=>p.evaluate(on=>on?sync.connect():sync.disconnect(),on),all=globalThis.all=[o,a,r],same=t=>Promise.all(all.map(p=>until(p,t=>text()===t&&window.status_==='saved',t)))
for(const p of all)await go(p,true)
await o.evaluate(()=>view.focus());await o.keyboard.type('There are 5 boats');await same('There are 5 boats');eq('live typing reaches everyone',await r.evaluate(()=>text()),'There are 5 boats')
await go(a,false);await go(r,false)
for(const [p,x] of [[a,'6'],[r,'7']]){await caret(p,'are 5');await p.keyboard.press('Backspace');await p.keyboard.type(x)}
await go(a,true);await go(r,true);await until(o,()=>text().includes('6')&&text().includes('7'));await wait(600)
for(const [p,n] of [[o,'owner'],[a,'Asha'],[r,'Ravi']])eq('offline clash seen by '+n,await p.evaluate(()=>versions()),'Asha:6 | Ravi:7')
eq('box for non-owner has no buttons',await a.evaluate(()=>document.querySelectorAll('.clash button').length+'/'+document.querySelectorAll('.clash').length),'0/1')
const t0=await a.evaluate(()=>text());await a.evaluate(()=>{const i=text().indexOf('6');view.dispatch({changes:{from:i,to:i+1,insert:'X'},userEvent:'input'})});eq('clashed word is locked',await a.evaluate(()=>text()),t0)
await caret(a,'boats');await a.keyboard.type('!');await until(o,()=>text().endsWith('!'));eq('rest of the document still works',await o.evaluate(()=>text().endsWith('boats!')),true)
await wait(600);await o.evaluate(()=>refresh());await o.click('.clash button:has-text("Ravi: 7")');await same('There are 7 boats!');for(const p of all)eq('pick closes it',await p.evaluate(()=>versions()),'none')
// undo
await a.evaluate(()=>{const u=view.state.doc.length;view.focus();view.dispatch({selection:{anchor:u}})});await wait(700);await a.keyboard.type(' ok');await a.keyboard.press('Control+z');await same('There are 7 boats!');eq('undo removes only own typing',await a.evaluate(()=>versions()),'none')
await go(a,false);await go(r,false);await caret(a,'are 7');await a.keyboard.press('Backspace');await a.keyboard.press('Control+z');await caret(r,'are 7');await r.keyboard.press('Backspace');await r.keyboard.type('9');await go(a,true);await go(r,true);await wait(1500)
console.log('info undone delete against a real change ->',await o.evaluate(()=>text()),'|',await o.evaluate(()=>versions()))
for(let k=0;k<4;k++){await o.evaluate(()=>refresh());const btn=o.locator('.clash button').first();if(await btn.count()){await btn.click();await wait(700)}else break}
eq('owner can clear it',await o.evaluate(()=>versions()),'none')
// reload in the middle of a note, offline
const base=await a.evaluate(()=>text());await go(a,false);await a.evaluate(()=>{view.focus();view.dispatch({selection:{anchor:view.state.doc.length}})});await a.keyboard.type(' more');await wait(200)
eq('note is open before reload',await a.evaluate(()=>!!rec.open),true);await a.reload();await until(a,()=>window.ready);await a.evaluate(([id])=>start('Asha',id,8799),[id]);eq('note recovered after reload',await a.evaluate(()=>recovered+' '+text()),'true '+base+' more')
await go(a,true);await same(base+' more');eq('recovered edit syncs, no false clash',await o.evaluate(()=>versions()),'none')
const n=await o.evaluate(()=>notes());eq('every device has the same notes',String(await a.evaluate(()=>notes())===n&&await r.evaluate(()=>notes())===n),'true')
const late=await device();await late.evaluate(([id])=>start('Late',id,8799),[id]);await go(late,true);await until(late,t=>text()===t,base+' more');eq('new device loads from the server',await late.evaluate(()=>versions()),'none')
await b.close();srv.close();console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0)
