// Edit recorder. One note = one person's edits between two moments of sending or receiving.
import * as Y from 'yjs'
import {textOf,notesOf,noteKey} from './doc.mjs'
import {signPick} from './owner.mjs'
export const NOTE='note',PICK='pick'

export class Recorder{
  // storage: a synchronous store such as localStorage, so an unfinished note survives a crash.
  constructor(doc,{author,docId,isOnline=()=>false,storage=null}){
    Object.assign(this,{doc,author,isOnline,storage,open:null,n:0,seen:{}})
    this.slot='open-note:'+docId
    const notes=notesOf(doc),count=n=>{this.seen[n.client]=Math.max(this.seen[n.client]??0,n.n+1)}
    notes.forEach(count)
    notes.observe(e=>e.keysChanged.forEach(k=>{const n=notes.get(k);if(n)count(n)}))
    const mine=tr=>tr.local&&tr.origin!==NOTE&&tr.origin!==PICK
    doc.on('beforeTransaction',tr=>{if(mine(tr)&&!this.open){this.open=this.blank();this.fresh=true}})
    doc.on('afterTransaction',tr=>{if(!mine(tr)||!this.open)return
      if(this.fresh&&this.clock()===this.open.from&&!tr.deleteSet.clients.size){this.open=null;return}   // nothing was edited
      this.fresh=false
      for(const [c,rs] of tr.deleteSet.clients)for(const r of rs)this.open.dels.push([c,r.clock,r.len])
      this.storage?.setItem(this.slot,JSON.stringify(this.open))})
  }
  clock(){return Y.getState(this.doc.store,this.doc.clientID)}
  blank(){return{author:this.author,client:this.doc.clientID,seen:{...this.seen},from:this.clock(),
    sv:Object.fromEntries(Y.decodeStateVector(Y.encodeStateVector(this.doc))),dels:[],online:this.isOnline()}}
  // Call before applying remote changes, before sending anything, and before the online state changes.
  closeNote(){
    const o=this.open;if(!o)return
    this.open=null
    const to=this.clock()
    if(to>o.from||o.dels.length){const note={...o,n:this.n++,to};this.doc.transact(()=>notesOf(this.doc).set(noteKey(note),note),NOTE)}
    this.storage?.removeItem(this.slot)
  }
  // Call once after the local store has loaded, before editing or syncing. Finishes a note left open by a crash or reload.
  recover(){
    const raw=this.storage?.getItem(this.slot);if(!raw)return false
    const o=JSON.parse(raw),old=[...notesOf(this.doc).values()].filter(n=>n.client===o.client)
    this.storage.removeItem(this.slot)
    if(old.some(n=>n.from===o.from))return false               // it was already closed
    const gone=(c,k)=>{if(Y.getState(this.doc.store,c)<=k)return false;return Y.getItem(this.doc.store,Y.createID(c,k)).deleted}
    const dels=o.dels.flatMap(([c,k,l])=>Array.from({length:l},(_,i)=>[c,k+i,1])).filter(([c,k])=>gone(c,k))
    const to=Math.max(o.from,Y.getState(this.doc.store,o.client))
    if(to===o.from&&!dels.length)return false                  // the text itself was never saved
    const note={...o,dels,to,n:old.length};this.doc.transact(()=>notesOf(this.doc).set(noteKey(note),note),NOTE)
    return true
  }
  // Settle a clash. Signs first, then writes text and note in ONE transaction. owner = {priv,pub,docId}.
  async pick(find,value,owner){
    for(let tries=0;tries<5;tries++){
      this.closeNote()
      const clash=await find();if(!clash)return false          // it has changed or gone
      if(this.open)continue
      const {from,len}=clash.visible,note={...this.blank(),n:this.n,to:this.clock()+value.length,dels:visibleIds(this.doc,from,len),pub:owner.pub}
      const before=stamp(this.doc)
      note.sig=await signPick(owner,note,value)
      if(this.open||stamp(this.doc)!==before)continue           // something arrived while signing: start again
      this.n++
      this.doc.transact(()=>{const t=textOf(this.doc);t.delete(from,len);t.insert(from,value);notesOf(this.doc).set(noteKey(note),note)},PICK)
      return true
    }
    return false
  }
}
const stamp=doc=>JSON.stringify([...Y.decodeStateVector(Y.encodeStateVector(doc))].sort((a,b)=>a[0]-b[0]))+textOf(doc).toString()
// IDs of the visible characters in a range, as [client, clock, length].
function visibleIds(doc,from,len){
  const out=[];let at=0
  for(let it=textOf(doc)._start;it&&at<from+len;it=it.right){if(it.deleted||!it.countable)continue
    const a=Math.max(from,at),z=Math.min(from+len,at+it.length);if(a<z)out.push([it.id.client,it.id.clock+a-at,z-a]);at+=it.length}
  return out
}
