// The headline of the opening page, changed by three people one after the other, the way the editor shows it: with
// their cursors and names. It ends as the same words the page has without a script, and plays again on a second look.
import { inkOf, make } from './dom.ts'
import { isStill } from './motion.ts'

const TURNS = [['Asha', 'offline.'], ['Ravi', 'anywhere.'], ['Meera', 'together.']] as const
const LETTER = 48

/** `holder` holds the last word. Screen readers get the whole headline from its label instead. */
export function playHeadline(holder: HTMLElement, heading: HTMLElement): void {
  const last = holder.textContent!
  let playing = false
  const wait = (ms: number) => new Promise((r) => setTimeout(r, isStill() ? 0 : ms))
  const play = async () => {
    if (playing || isStill()) return
    playing = true
    const word = make('span')
    const caret = make('span', 'caret')
    holder.replaceChildren(word, caret)
    await wait(450)
    for (const [name, next] of TURNS) {
      const ink = inkOf(name)
      if (word.textContent) {
        word.className = `taken ${ink}` // selected by the next person
        await wait(340)
      }
      word.textContent = ''
      word.className = `typed ${ink}`
      caret.className = `caret ${ink}`
      caret.dataset.name = name
      for (const letter of next) {
        word.textContent += letter
        await wait(LETTER)
      }
      await wait(620)
    }
    holder.textContent = last
    playing = false
  }
  heading.addEventListener('pointerenter', () => void play())
  void play()
}
