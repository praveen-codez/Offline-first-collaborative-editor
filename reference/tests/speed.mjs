// Finder speed on a 10,000-word document with 1,000 notes.
import * as Y from 'yjs';import {createDoc,textOf,notesOf} from '../core/doc.mjs';import {Recorder} from '../core/recorder.mjs';import {findClashes} from '../core/clashes.mjs'
const d=createDoc();textOf(d).insert(0,Array.from({length:10000},(_,i)=>'word'+i).join(' '));const u=Y.encodeStateAsUpdate(d)
const ps=Array.from({length:10},(_,i)=>{const doc=createDoc();Y.applyUpdate(doc,u,'remote');return{doc,rec:new Recorder(doc,{author:'P'+i,docId:'x'})}})
for(const [i,p] of ps.entries())for(let r=0;r<100;r++){const w=' word'+(r<50?r*11+1:1000+(r*10+i)*3)+' ',t=textOf(p.doc),at=t.toString().indexOf(w)+1;p.doc.transact(()=>{t.delete(at,w.length-2);t.insert(at,'x'+i+'_'+r)});p.rec.closeNote()}
for(const p of ps.slice(1))Y.applyUpdate(ps[0].doc,Y.encodeStateAsUpdate(p.doc),'remote')
const t=performance.now(),c=findClashes(ps[0].doc,()=>false);console.log('notes',notesOf(ps[0].doc).size,'clashes',c.length,'ms',Math.round(performance.now()-t),'KB',Math.round(Y.encodeStateAsUpdate(ps[0].doc).length/1024))
