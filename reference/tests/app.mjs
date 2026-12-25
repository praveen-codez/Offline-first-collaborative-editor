import {IndexeddbPersistence} from 'y-indexeddb'
import {createDoc,textOf,notesOf} from '../core/doc.mjs';import {Recorder} from '../core/recorder.mjs';import {OwnerPolicy} from '../core/policy.mjs';import {createOwnerKey} from '../core/owner.mjs'
import {SyncClient} from '../web/sync.mjs';import {createEditor,setClashes} from '../web/editor.mjs'
window.newKey=async()=>{window.owner=await createOwnerKey();return owner.docId}
window.start=async(name,docId,port)=>{
  const doc=createDoc();await new IndexeddbPersistence('doc:'+docId,doc).whenSynced
  const rec=new Recorder(doc,{author:name,docId,storage:localStorage}),recovered=rec.recover(),pol=new OwnerPolicy(doc,docId)
  const refresh=async()=>{const c=await pol.clashes();if(!rec.open)view.dispatch({effects:setClashes.of(c)});return c}
  const own=window.owner,onPick=own?async(c,v)=>{const k=c.versions.map(x=>x.note).sort().join();await rec.pick(async()=>(await pol.clashes()).find(x=>x.versions.map(y=>y.note).sort().join()===k),v,own);await refresh()}:null
  const view=createEditor({parent:document.body,doc,onPick})
  const sync=new SyncClient(doc,rec,`ws://127.0.0.1:${port}/ws/${docId}`,{onStatus:s=>window.status_=s})
  Object.assign(window,{doc,rec,view,sync,refresh,recovered,text:()=>textOf(doc).toString(),notes:()=>notesOf(doc).size,versions:async()=>(rec.closeNote(),await refresh()).map(c=>c.versions.map(v=>v.author+':'+v.text).join(' | ')).join(' ; ')||'none'})
}
window.ready=true
