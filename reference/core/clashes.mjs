// Clash finder. Pure: same document in, same clashes out, on every device.
// A clash = edits in the same place where neither author had received the other's, at least one of them offline.
// canSettle(note) says whether a note may close an open clash. Today: a valid owner pick. See policy.mjs.
// Works on characters: "clock" is a character's number within its client. No clock times anywhere.
import * as Y from 'yjs'
import {textOf,notesOf,noteKey} from './doc.mjs'
const WORD=/[\p{L}\p{N}\p{M}_'’]/u
export function findClashes(doc,canSettle){
  const chars=[],pos=new Map()
  for(let it=textOf(doc)._start;it;it=it.right)if(it.content instanceof Y.ContentString){const s=it.content.str,cl=it.id.client;pos.has(cl)||pos.set(cl,[]);for(let k=0;k<s.length;k++){pos.get(cl)[it.id.clock+k]=chars.length;chars.push({ch:s[k],client:cl,clock:it.id.clock+k,live:!it.deleted,by:null})}}
  const N=chars.length,isW=i=>WORD.test(chars[i].ch),sum=o=>Object.values(o).reduce((a,b)=>a+b,0)
  const saw=(x,y)=>(x.seen[y.client]??0)>y.n                       // did x's author have batch y already?
  const bs=[...notesOf(doc).values()].map(b=>({...b,k:sum(b.seen),cut:[],pick:canSettle(b)})).sort((a,b)=>a.k-b.k||a.client-b.client||a.n-b.n)
  for(const b of bs)for(const [c,k,l] of b.dels)for(let q=k;q<k+l;q++){const i=pos.get(c)?.[q];if(i!=null){(chars[i].by??=[]).push(b);b.cut.push(i)}}
  const pre=(b,i)=>{const c=chars[i];return (b.sv[c.client]??0)>c.clock&&!(c.by&&c.by.some(x=>x!==b&&saw(b,x)))}
  const mine=(b,i)=>chars[i].client===b.client&&chars[i].clock>=b.from&&chars[i].clock<b.to
  const post=(b,i)=>(pre(b,i)||mine(b,i))&&!(chars[i].by&&chars[i].by.includes(b))
  const step=(f,b,i,d)=>{for(i+=d;i>=0&&i<N&&!f(b,i);i+=d);return i}
  const edge=(b,i,d)=>{for(let j;(j=step(pre,b,i,d))>=0&&j<N&&isW(j);)i=j;return i}
  const groupUp=hs=>{const out=[];let end=-1;for(const h of [...hs].sort((x,y)=>x.a-y.a)){if(out.length&&h.a<=end)out.at(-1).push(h);else{out.push([h]);end=-1}end=Math.max(end,h.z)}return out}
  const span=hs=>[Math.max(0,Math.ceil(Math.min(...hs.map(h=>h.a)))),Math.min(N-1,Math.floor(Math.max(...hs.map(h=>h.z))))]
  // The notes to show for a group. A note that another one in the group has partly replaced is already inside that newer version.
  const authors=hs=>{const by=[...new Set(hs.map(h=>h.b))];return by.filter(b=>!hs.some(h=>h.b===b&&h.src.cuts.some(c=>by.includes(c.b))))}
  const isClash=(hs,shown)=>{const by=authors(hs);if(by.length<2||by.every(b=>b.online))return false
    const [a,z]=span(hs);let m='';const v=by.map(()=>'');for(let i=a;i<=z;i++){if(shown(i))m+=chars[i].ch;by.forEach((b,k)=>{if(post(b,i))v[k]+=chars[i].ch})}return !v.every(t=>t===m)}
  const all=[]
  // What is left of a version after removing the parts that later notes replaced.
  const left=(h,counts)=>{let ps=[{a:h.a,z:h.z}];for(const c of h.cuts)if(counts(c.b))ps=ps.flatMap(p=>c.z<p.a||c.a>p.z?[p]:[{a:p.a,z:Math.ceil(c.a)-1},{a:Math.floor(c.z)+1,z:p.z}].filter(q=>q.a<=q.z))
    return ps.map(p=>({...p,b:h.b,src:h}))}
  for(const b of bs){const r=[]
    for(const i of b.cut)if(pre(b,i))r.push(isW(i)?[edge(b,i,-1),edge(b,i,1)]:[i,i])
    const p=pos.get(b.client)??[]
    for(let c=b.from;c<b.to;c++){const i=p[c];if(i==null||!post(b,i))continue
      const L=step(post,b,i,-1),R=step(post,b,i,1);let a=L+.5,z=R-.5
      if(L>=0&&!mine(b,L)&&isW(L)&&isW(i))a=edge(b,L,-1)
      if(R<N&&!mine(b,R)&&isW(R)&&isW(i))z=edge(b,R,1)
      r.push([a,z])}
    // Join ranges of one batch that overlap or sit side by side in what its author saw.
    r.sort((x,y)=>x[0]-y[0]);const m=[];for(const x of r){const q=m.at(-1);if(q&&x[0]<=q[1]+1)q[1]=Math.max(q[1],x[1]);else m.push([...x])}
    for(const t of m){let [a,z]=t
      // Versions this author could see here: received, and not already replaced by something else they had received.
      const hidden=i=>!pre(b,i)&&!mine(b,i);let hit=[]
      for(let size=-1;size!==hit.length;){size=hit.length
        hit=all.filter(h=>h.b!==b&&saw(b,h.b)).flatMap(h=>left(h,x=>saw(b,x)).filter(p=>p.a<=z&&a<=p.z))
        // Spread over text already deleted for this author, but only as far as the versions being replaced reach.
        const lo=Math.min(a,...hit.map(h=>h.a)),hi=Math.max(z,...hit.map(h=>h.z))
        while(Math.ceil(a)-1>=lo&&hidden(Math.ceil(a)-1))a=Math.ceil(a)-1
        while(Math.floor(z)+1<=hi&&hidden(Math.floor(z)+1))z=Math.floor(z)+1}
      // Was this an open clash when the author edited it? Then only a settling note replaces everyone's version;
      // anyone else replaces only their own.
      const open=!b.pick&&groupUp(hit).some(g=>isClash(g,i=>pre(b,i)))
      for(const h of hit)if(!open||h.b.client===b.client)h.src.cuts.push({b,a,z})
      all.push({b,a,z,cuts:[],rep:b.cut.some(i=>i>=a&&i<=z)})}}
  const heads=all.flatMap(h=>left(h,()=>true))
  // Never cut through a replacement: if part of one is inside a clash, the clash covers all of it ("5 boats" -> "6 ships").
  let areas=groupUp(heads).filter(hs=>isClash(hs,i=>chars[i].live)).map(hs=>{let [a,z]=span(hs)
    for(let grew=true;grew;){grew=false;for(const e of all)if(e.rep&&e.a<=z&&a<=e.z&&(e.a<a||e.z>z)){const A=Math.min(a,Math.ceil(e.a)),Z=Math.max(z,Math.floor(e.z));if(A<a||Z>z){a=A;z=Z;grew=true}}}
    return{a,z,hs}})
  areas=areas.reduce((o,x)=>{const q=o.at(-1);if(q&&x.a<=q.z){q.z=Math.max(q.z,x.z);q.hs.push(...x.hs)}else o.push(x);return o},[])
  const out=[];let from=0,at=0
  for(const {a,z,hs} of areas){
    for(;at<a;at++)if(chars[at].live)from++
    const by=authors(hs);let merged='';const txt=by.map(()=>'')
    for(let i=a;i<=z;i++){if(chars[i].live)merged+=chars[i].ch;by.forEach((b,k)=>{if(post(b,i))txt[k]+=chars[i].ch})}
    out.push({versions:by.map((b,k)=>({author:b.author,note:noteKey(b),text:txt[k]})).sort((x,y)=>x.author<y.author?-1:x.author>y.author?1:x.note<y.note?-1:1),merged,visible:{from,len:merged.length}})}
  return out}
