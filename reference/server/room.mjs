// One Durable Object per document. Stores changes and forwards them. Knows nothing about clashes.
import {DurableObject} from 'cloudflare:workers'
import * as Y from 'yjs'
import {T,pack,unpack} from '../core/protocol.mjs'
const COMPACT_AFTER=500,MAX=1_000_000
export class Room extends DurableObject{
  constructor(ctx,env){
    super(ctx,env);this.sql=ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY AUTOINCREMENT,data BLOB NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapshot(part INTEGER PRIMARY KEY,data BLOB NOT NULL)')
    this.doc=new Y.Doc({gc:false})                              // rebuilt from SQLite every time the room wakes
    const parts=[...this.sql.exec('SELECT data FROM snapshot ORDER BY part')].map(r=>new Uint8Array(r.data))
    if(parts.length){const all=new Uint8Array(parts.reduce((a,p)=>a+p.length,0));let at=0;for(const p of parts){all.set(p,at);at+=p.length}Y.applyUpdate(this.doc,all)}
    for(const r of this.sql.exec('SELECT data FROM changes ORDER BY id'))Y.applyUpdate(this.doc,new Uint8Array(r.data))
  }
  async fetch(){const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server);return new Response(null,{status:101,webSocket:client})}
  webSocketMessage(ws,raw){
    if(typeof raw==='string'||raw.byteLength<5||raw.byteLength>MAX)return ws.close(1009,'bad message')
    const {type,id,data}=unpack(raw)
    if(type===T.hello){ws.send(pack(T.missing,0,Y.encodeStateAsUpdate(this.doc,data)));ws.send(pack(T.hello,0,Y.encodeStateVector(this.doc)));return}
    if(type!==T.missing&&type!==T.change)return
    try{Y.applyUpdate(this.doc,data)}catch{return ws.close(1007,'bad change')}
    this.sql.exec('INSERT INTO changes(data) VALUES(?)',data)
    ws.send(pack(T.saved,id))                                   // Durable Objects hold this back until the write is stored
    for(const other of this.ctx.getWebSockets())if(other!==ws)try{other.send(pack(T.change,0,data))}catch{}
    if(this.sql.exec('SELECT COUNT(*) AS c FROM changes').one().c>=COMPACT_AFTER)this.compact()
  }
  webSocketClose(ws,code){try{ws.close(code===1005||code===1006?1000:code)}catch{}}
  compact(){const all=Y.encodeStateAsUpdate(this.doc);this.ctx.storage.transactionSync(()=>{
    this.sql.exec('DELETE FROM snapshot');for(let i=0,p=0;i<all.length;i+=MAX)this.sql.exec('INSERT INTO snapshot(part,data) VALUES(?,?)',p++,all.slice(i,i+MAX))
    this.sql.exec('DELETE FROM changes')})}
}
export default{fetch(req,env){
  const m=new URL(req.url).pathname.match(/^\/ws\/([0-9a-f]{32})$/);if(!m)return new Response('Not found',{status:404})
  if(req.headers.get('Upgrade')!=='websocket')return new Response('Expected WebSocket',{status:426})
  return env.ROOM.getByName(m[1]).fetch(req)}}
