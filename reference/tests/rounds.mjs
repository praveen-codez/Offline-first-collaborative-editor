// 10 people, many rounds of editing, owner picks, fake picks and syncing, checked against a separate model.
import * as Y from 'yjs';import {createDoc,textOf} from '../core/doc.mjs';import {Recorder} from '../core/recorder.mjs';import {OwnerPolicy} from '../core/policy.mjs';import {createOwnerKey} from '../core/owner.mjs'
const RUNS=+process.argv[2]||40,SEED=+process.argv[3]||5,ROUNDS=40,own=await createOwnerKey(),fake=await createOwnerKey()
const rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
const N={edits:0,ownerPicks:0,blocked:0,checks:0,clashViews:0,wrong:0,copiesDiffer:0}
class C{constructor(name,u){this.doc=createDoc();Y.applyUpdate(this.doc,u);this.rec=new Recorder(this.doc,{author:name,docId:own.docId});this.pol=new OwnerPolicy(this.doc,own.docId)}
 get t(){return textOf(this.doc).toString()} send(){this.rec.closeNote();return Y.encodeStateAsUpdate(this.doc)} receive(u){this.rec.closeNote();Y.applyUpdate(this.doc,u,'remote')}
 edit(a,b){const i=this.t.indexOf(a);this.doc.transact(()=>{textOf(this.doc).delete(i,a.length);textOf(this.doc).insert(i,b)});this.rec.closeNote()} clashes(){this.rec.closeNote();return this.pol.clashes()}}
const key=l=>l.sort().join('|'),vk=c=>key(c.versions.map(v=>v.author+v.text))
for(let s=0;s<RUNS;s++){const r=rng(s+SEED*1000),K=8,d=createDoc();d.clientID=1;const dr=new Recorder(d,{author:'Z',docId:own.docId});textOf(d).insert(0,Array.from({length:K},(_,i)=>'s'+i).join(' '));dr.closeNote();const u=Y.encodeStateAsUpdate(d);let uid=0
 const ps='ABCDEFGHIJ'.split('').map(n=>({n,c:new C(n,u),known:new Map()}))
 const heads=(p,k)=>{const v=[...p.known.values()].filter(x=>x.slot===k),gone=new Set(v.flatMap(x=>x.kills)),h=v.filter(x=>!gone.has(x.id));return h.length?h:[{text:'s'+k,who:''}]},hk=h=>key(h.map(x=>x.who+x.text))
 const verify=async p=>{N.checks++;const g=(await p.c.clashes()).map(vk).sort(),w=p.c.t.split(' '),e=[];let ok=true;for(let k=0;k<K;k++){const h=heads(p,k);if(h.length>1){e.push(hk(h));N.clashViews++}else if(w[k]!==h[0].text)ok=false}if(!ok||JSON.stringify(g)!==JSON.stringify(e.sort()))if(N.wrong++<2)console.log({s,p:p.n,g,e,t:p.c.t})}
 const sync=(p,q)=>{const a=p.c.send(),b=q.c.send();p.c.receive(b);q.c.receive(a);const m=new Map([...p.known,...q.known]);p.known=new Map(m);q.known=new Map(m)}
 for(let t=0;t<ROUNDS;t++){const p=ps[Math.floor(r()*10)],k=Math.floor(r()*K),h=heads(p,k)
  if(r()<.6){const id=++uid,text='v'+id+'v',seen=[...p.known.values()].filter(x=>x.slot===k);let kills=seen.map(x=>x.id)
   if(h.length===1){p.c.edit(h[0].text,text);N.edits++}else{const want=hk(h),find=async()=>(await p.c.clashes()).find(c=>vk(c)===want);const boss=p.n==='A'
    if(!await p.c.rec.pick(find,text,boss?own:fake)){N.wrong++;continue}if(boss)N.ownerPicks++;else{kills=seen.filter(x=>x.who===p.n).map(x=>x.id);N.blocked++}}
   p.known.set(id,{id,slot:k,text,who:p.n,kills})}
  else{const q=ps[Math.floor(r()*10)];if(q!==p){sync(p,q);await verify(p);await verify(q)}}}
 for(let i=0;i<2;i++)for(const p of ps.slice(1))sync(ps[0],p);for(const p of ps)await verify(p)
 for(let g=0;g<50&&(await ps[0].c.clashes()).length;g++)await ps[0].c.rec.pick(async()=>(await ps[0].c.clashes())[0],'x'+g+'x',own)
 for(const p of ps.slice(1))p.c.receive(ps[0].c.send());for(const p of ps)if((await p.c.clashes()).length||p.c.t!==ps[0].c.t){N.copiesDiffer++;break}}
console.log(RUNS,'runs',N);process.exit(N.wrong||N.copiesDiffer?1:0)
