// CodeMirror wired to Yjs, with clashed words locked and replaced by a box.
import {EditorView,minimalSetup} from 'codemirror'
import {EditorState,StateEffect,StateField} from '@codemirror/state'
import {Decoration,WidgetType,keymap} from '@codemirror/view'
import {yCollab,yUndoManagerKeymap,ySyncAnnotation} from 'y-codemirror.next'
import {textOf} from '../core/doc.mjs'
export const setClashes=StateEffect.define()
class Box extends WidgetType{
  constructor(clash,onPick){super();this.clash=clash;this.onPick=onPick;this.key=JSON.stringify(clash.versions)+!!onPick}
  eq(o){return o.key===this.key}
  ignoreEvent(){return true}
  toDOM(){const el=document.createElement('span');el.className='clash'
    for(const v of this.clash.versions){const b=document.createElement(this.onPick?'button':'span');b.className='version';b.textContent=v.author+': '+(v.text||'(deleted)');if(this.onPick)b.addEventListener('click',()=>this.onPick(this.clash,v.text));el.append(b)}   // textContent only: names and text come from other people
    if(!this.onPick)el.append(' Waiting for the owner');return el}
}
export function createEditor({parent,doc,awareness=null,onPick=null}){
  const field=StateField.define({create:()=>({list:[],deco:Decoration.none}),
    update(v,tr){
      for(const e of tr.effects)if(e.is(setClashes))return{list:e.value.map(c=>({from:c.visible.from,to:c.visible.from+c.visible.len})),
        deco:Decoration.set(e.value.map(c=>{const from=c.visible.from,to=from+c.visible.len,widget=new Box(c,onPick);return from===to?Decoration.widget({widget,side:1}).range(from):Decoration.replace({widget}).range(from,to)}),true)}
      return tr.docChanged?{list:v.list.map(r=>({from:tr.changes.mapPos(r.from,1),to:tr.changes.mapPos(r.to,-1)})),deco:v.deco.map(tr.changes)}:v},
    provide:f=>EditorView.decorations.from(f,v=>v.deco)})
  const lock=EditorState.changeFilter.of(tr=>{
    if(tr.annotation(ySyncAnnotation))return true               // remote changes must always get through
    return tr.startState.field(field).list.flatMap(r=>[r.from,r.to])})
  const text=textOf(doc)
  return new EditorView({parent,state:EditorState.create({doc:text.toString(),extensions:[keymap.of(yUndoManagerKeymap),minimalSetup,EditorView.lineWrapping,field,lock,yCollab(text,awareness)]})})
}
