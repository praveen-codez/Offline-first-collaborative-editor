// Random edits anywhere in real sentences. Checks that every device agrees and the owner can always clear everything.
import * as Y from 'yjs';import {createDoc,textOf} from '../core/doc.mjs';import {Recorder} from '../core/recorder.mjs';import {OwnerPolicy} from '../core/policy.mjs';import {createOwnerKey} from '../core/owner.mjs'
const RUNS=+process.argv[2]||100,SEED=+process.argv[3]||1,own=await createOwnerKey(),rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
let differ=0,stuck=0,badRange=0,clashes=0,slowest=0
const mk=(n,u)=>{const doc=createDoc();if(u)Y.applyUpdate(doc,u,'remote');const rec=new Recorder(doc,{author:n,docId:own.docId}),pol=new OwnerPolicy(doc,own.docId);return{n,doc,rec,t:()=>textOf(doc).toString(),send(){rec.closeNote();return Y.encodeStateAsUpdate(doc)},get(u){rec.closeNote();Y.applyUpdate(doc,u,'remote')},async see(){rec.closeNote();const t=performance.now(),c=await pol.clashes();slowest=Math.max(slowest,performance.now()-t);return c}}}
for(let s=0;s<RUNS;s++){const r=rng(s+SEED*1e4),R=n=>Math.floor(r()*n),o=mk('A');textOf(o.doc).insert(0,'There are 5 boats in the harbour.\nTwo of them leave today.\n\nThe rest stay.');const ps=[o,...'BCDEFGHIJ'.split('').map(n=>mk(n,o.send()))]
 for(let i=0;i<60;i++){const p=ps[R(10)];if(r()<.7){const t=textOf(p.doc),at=R(t.length+1),len=r()<.6?Math.min(R(9),t.length-at):0,ins=r()<.7?['x','new ',' ','\n','two words','é'][R(6)]:'';p.doc.transact(()=>{if(len)t.delete(at,len);if(ins)t.insert(at,ins)});if(r()<.3)p.rec.closeNote()}else{const q=ps[R(10)];if(p!==q){const a=p.send(),b=q.send();p.get(b);q.get(a)}}}
 for(let k=0;k<2;k++)for(const p of ps.slice(1)){const a=o.send(),b=p.send();o.get(b);p.get(a)}
 const v=[];for(const p of ps)v.push(p.t()+JSON.stringify(await p.see()));if(v.some(x=>x!==v[0]))differ++
 for(const c of await o.see()){clashes++;if(o.t().substr(c.visible.from,c.visible.len)!==c.merged)badRange++}
 let g=0;for(;g<80&&(await o.see()).length;g++)await o.rec.pick(async()=>(await o.see())[0],(await o.see())[0].versions[0].text,own);if((await o.see()).length)stuck++}
console.log({RUNS,clashes,differ,badRange,stuck,slowestMs:Math.round(slowest)});process.exit(differ||stuck||badRange?1:0)
