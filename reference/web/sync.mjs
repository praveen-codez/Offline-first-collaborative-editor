// Sync client. Text never leaves without its note: every send path calls closeNote() first.
import * as Y from 'yjs'
import {T,pack,unpack} from '../core/protocol.mjs'
export class SyncClient{
  constructor(doc,recorder,url,{pause=400,maxWait=2000,onStatus=()=>{},Socket=WebSocket}={}){
    Object.assign(this,{doc,recorder,url,pause,maxWait,onStatus,Socket,ready:false,queue:[],waiting:new Set(),id:0,tries:0,stopped:true})
    recorder.isOnline=()=>this.ready
    doc.on('update',(u,origin)=>{if(origin==='remote')return;if(this.ready){this.queue.push(u);this.schedule()}this.report()})
  }
  connect(){
    this.stopped=false;const ws=this.ws=new this.Socket(this.url);ws.binaryType='arraybuffer'
    ws.onopen=()=>ws.send(pack(T.hello,0,Y.encodeStateVector(this.doc)))
    ws.onmessage=e=>{if(ws===this.ws)this.receive(unpack(e.data))}
    ws.onclose=()=>{if(ws!==this.ws)return;this.down();if(!this.stopped)this.timer=setTimeout(()=>this.connect(),Math.min(10000,500*2**this.tries++)*(.5+Math.random()/2))}
  }
  disconnect(){this.stopped=true;clearTimeout(this.timer);const ws=this.ws;this.ws=null;this.down();ws?.close()}
  down(){this.recorder.closeNote();this.ready=false;this.queue=[];this.waiting.clear();clearTimeout(this.soon);clearTimeout(this.late);this.late=null;this.report()}
  receive({type,id,data}){
    if(type===T.saved){this.waiting.delete(id);return this.report()}
    this.recorder.closeNote()                                   // before applying anything
    if(type===T.missing||type===T.change)Y.applyUpdate(this.doc,data,'remote')
    if(type===T.hello){this.tries=0;this.post(T.missing,Y.encodeStateAsUpdate(this.doc,data));this.ready=true;this.report()}
  }
  schedule(){clearTimeout(this.soon);this.soon=setTimeout(()=>this.flush(),this.pause);this.late??=setTimeout(()=>this.flush(),this.maxWait)}
  flush(){clearTimeout(this.soon);clearTimeout(this.late);this.late=null;if(!this.ready)return
    this.recorder.closeNote();clearTimeout(this.soon);clearTimeout(this.late);this.late=null
    if(this.queue.length){const u=Y.mergeUpdates(this.queue);this.queue=[];this.post(T.change,u)}this.report()}
  post(type,data){const id=++this.id;this.waiting.add(id);this.ws.send(pack(type,id,data))}
  report(){this.onStatus(!this.ready?'offline':this.waiting.size||this.queue.length?'saving':'saved')}
}
