// Named cases. The starting text is itself typed through the recorder, as it is in the real app.
import * as Y from 'yjs';import {createDoc,textOf,notesOf,noteKey} from '../core/doc.mjs';import {Recorder} from '../core/recorder.mjs';import {OwnerPolicy} from '../core/policy.mjs';import {createOwnerKey} from '../core/owner.mjs'
const own=await createOwnerKey(),fake=await createOwnerKey();let bad=0
const eq=(n,g,w)=>{const ok=g===w;if(!ok)bad++;console.log(ok?'ok  ':'FAIL',n,'->',g,ok?'':'(want '+w+')')}
class C{constructor(n,u,on=false){this.doc=createDoc();if(u)Y.applyUpdate(this.doc,u,'remote');this.on=on;this.rec=new Recorder(this.doc,{author:n,docId:own.docId,isOnline:()=>this.on});this.pol=new OwnerPolicy(this.doc,own.docId)}
 get t(){return textOf(this.doc).toString()} send(){this.rec.closeNote();return Y.encodeStateAsUpdate(this.doc)} get(u){this.rec.closeNote();Y.applyUpdate(this.doc,u,'remote')}
 rep(a,b){const i=this.t.indexOf(a);if(i<0)throw Error(a);this.doc.transact(()=>{textOf(this.doc).delete(i,a.length);textOf(this.doc).insert(i,b)});return this} after(a,b){textOf(this.doc).insert(this.t.indexOf(a)+a.length,b);return this} done(){this.rec.closeNote();return this}
 clashes(){this.rec.closeNote();return this.pol.clashes()} async see(){return(await this.clashes()).map(c=>c.versions.map(v=>v.author+':'+v.text).join(' | ')).join(' ; ')||'none'} pick(v,k=own){return this.rec.pick(async()=>(await this.clashes())[0],v,k)}}
const world=(t='There are 5 boats in the harbour',on=false)=>{const o=new C('Owner',null,true);textOf(o.doc).insert(0,t);const u=o.send();o.on=on;return[o,new C('Asha',u,on),new C('Ravi',u,on),new C('Meera',u,on)]}
const all=(...c)=>{for(let k=0;k<2;k++)for(const x of c)for(const y of c)if(x!==y)y.get(x.send())}
{const[o,a,r]=world();a.rep('5','6');r.rep('harbour','bay');all(o,a,r);eq('different words merge',await o.see()+' '+o.t,'none There are 6 boats in the bay')}
{const[o,a,r]=world();a.rep('5','6');r.rep('5','7');all(o,a,r);eq('same word clashes',await r.see(),'Asha:6 | Ravi:7');await o.pick('7');all(o,a,r);eq('owner pick settles',await a.see()+' '+a.t,'none There are 7 boats in the harbour')}
{const[o,a,r]=world();a.rep('5','6');r.rep('5','7');all(o,a,r);await a.pick('6',fake);all(o,a,r);eq('fake pick stays open',await o.see()!=='none',true);await o.pick('7');all(o,a,r);eq('owner settles after a fake',await r.see()+' '+r.t,'none There are 7 boats in the harbour')}
{const[o,a,r]=world();a.rep('5','6');r.rep('5','7');all(o,a,r);await o.pick('7');const n=[...notesOf(o.doc).values()].find(n=>n.sig);notesOf(o.doc).set(noteKey(n),{...n,author:'Asha'});eq('changed pick is rejected',await o.see()!=='none',true)}
{const[o,a,r]=world();a.rep('5','');r.rep('5','7');all(o,a,r);eq('delete against change',await o.see(),'Asha: | Ravi:7');await o.pick('');all(o,a,r);eq('owner picks the deletion',await a.see()+' '+a.t,'none There are  boats in the harbour')}
{const[o,a,r]=world();a.rep('5 boats','6 ships').done().rep('6','8');r.rep('5','7');all(o,a,r);eq('edited twice: shows the newest version',await o.see(),'Asha:8 ships | Ravi:7 boats')}
{const[o,a,r,m]=world();a.rep('5','6');all(o,a,r);r.rep('harbour','bay');m.rep('boats','ships');all(o,a,r,m);eq('three words, three people',await o.see()+' '+o.t,'none There are 6 ships in the bay')}
{const[o,a,r,m]=world();a.rep('5','6');r.rep('5','7');m.rep('5','9');all(o,a,r);await o.pick('7');all(o,a,r,m);eq('late version goes back to the owner',await o.see(),'Meera:9 | Owner:7')}
{const[o,a,r]=world(undefined,true);a.rep('5','6');r.rep('5','7');all(o,a,r);eq('everyone online: no clash',await o.see(),'none')}
{const[o,a,r]=world();a.rep(' 5','');r.rep(' 5','');all(o,a,r);a.after('are',' 8');all(o,a,r);eq('same delete twice, then a new word',await o.see()+' '+o.t,'none There are 8 boats in the harbour')}
{const[o,a,r]=world('one\ntwo\nthree');a.rep('two\n','');r.after('three',' four');all(o,a,r);eq('line deleted, other line edited',await o.see()+' '+JSON.stringify(o.t),'none "one\\nthree four"')}
{const[o,a,r]=world('one two');a.rep(' ','\n');r.rep('two','2');all(o,a,r);eq('touching edits count as a clash',(await o.clashes()).length,1)}
{const[o,a,r]=world('नमस्ते दुनिया');a.rep('दुनिया','भारत');r.rep('दुनिया','दोस्त');all(o,a,r);eq('Hindi words',await o.see(),'Asha:भारत | Ravi:दोस्त')}
{const[o,a,r]=world();a.rep('There are 5 boats','We saw 5 boats');r.rep('5','7');all(o,a,r);eq('retyped phrase against one word in it',await o.see(),'Asha:We saw 5 boats | Ravi:There are 7 boats')}
{const[o,a,r,m]=world();a.rep('5 boats','6 ships');all(o,a,m);m.rep('6','8');r.rep('5','7');all(o,a,r,m);eq('newer edit by another person inside a phrase',await o.see(),'Meera:8 ships | Ravi:7 boats')}
console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0)
