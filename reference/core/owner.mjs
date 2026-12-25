// Owner key: create, sign, check. Uses Web Crypto only, so it runs in browsers, Workers and Node.
const ALG={name:'ECDSA',namedCurve:'P-256'},SIG={name:'ECDSA',hash:'SHA-256'}
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))),un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const pairs=o=>Object.keys(o).sort().map(k=>[k,o[k]])

export async function docIdOf(pub){
  const h=new Uint8Array(await crypto.subtle.digest('SHA-256',un64(pub)))
  return [...h.slice(0,16)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
export async function createOwnerKey(){
  const k=await crypto.subtle.generateKey(ALG,true,['sign','verify'])
  const pub=b64(await crypto.subtle.exportKey('spki',k.publicKey))
  return{priv:k.privateKey,pub,docId:await docIdOf(pub)}
}
// Every field a pick claims, in a fixed order. Changing this order breaks every existing signature.
export const pickPayload=(docId,n,typed)=>new TextEncoder().encode(JSON.stringify(
  ['pick-v1',docId,n.author,n.client,n.n,pairs(n.seen),n.from,n.to,pairs(n.sv),n.dels,n.online,typed]))
export const signPick=async(owner,note,typed)=>b64(await crypto.subtle.sign(SIG,owner.priv,pickPayload(owner.docId,note,typed)))
export async function checkPick(docId,note,typed){
  try{
    if(!note.sig||!note.pub||await docIdOf(note.pub)!==docId)return false
    const key=await crypto.subtle.importKey('spki',un64(note.pub),ALG,false,['verify'])
    return await crypto.subtle.verify(SIG,key,un64(note.sig),pickPayload(docId,note,typed))
  }catch{return false}
}
