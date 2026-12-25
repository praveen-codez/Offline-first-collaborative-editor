// Binary frame: 1 byte type, 4 bytes message id (big endian), then the payload.
export const T={hello:1,missing:2,change:3,saved:4}
export function pack(type,id=0,data=new Uint8Array()){const b=new Uint8Array(5+data.length);b[0]=type;new DataView(b.buffer).setUint32(1,id);b.set(data,5);return b}
export function unpack(raw){const b=new Uint8Array(raw);return{type:b[0],id:new DataView(b.buffer).getUint32(1),data:b.slice(5)}}
