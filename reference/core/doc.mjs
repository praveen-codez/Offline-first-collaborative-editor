import * as Y from 'yjs'
export const createDoc=()=>new Y.Doc({gc:false})      // gc must stay off everywhere, including the server
export const textOf=doc=>doc.getText('text')
export const notesOf=doc=>doc.getMap('notes')
export const noteKey=n=>n.client+':'+n.n
// The characters a note typed, including any deleted since.
export function typedText(doc,note){
  let out=''
  for(let it=textOf(doc)._start;it;it=it.right)if(it.id.client===note.client&&it.content instanceof Y.ContentString)
    for(let k=0;k<it.content.str.length;k++){const c=it.id.clock+k;if(c>=note.from&&c<note.to)out+=it.content.str[k]}
  return out
}
