// Who may close a clash. Owner pick today. Checking a signature is async, so results are kept per note.
import {findClashes} from './clashes.mjs'
import {notesOf,noteKey,typedText} from './doc.mjs'
import {checkPick} from './owner.mjs'
export class OwnerPolicy{
  constructor(doc,docId){this.doc=doc;this.docId=docId;this.known=new Map()}
  async clashes(){
    for(const n of notesOf(this.doc).values()){if(!n.sig)continue
      const typed=typedText(this.doc,n),id=JSON.stringify([n,typed])
      if(this.known.get(noteKey(n))?.id!==id)this.known.set(noteKey(n),{id,ok:await checkPick(this.docId,n,typed)})}
    return findClashes(this.doc,n=>!!n.sig&&this.known.get(noteKey(n))?.ok===true)
  }
}
