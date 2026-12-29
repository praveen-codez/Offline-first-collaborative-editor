// The demo page's second part: a branch, a merge with a clash to settle, and the graph, one step at a time.
import type { EditorView } from '@codemirror/view'
import { MAIN } from '../core/branches.ts'
import type { Commit } from '../core/commits.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { BRANCH, BranchStory, nameOf, type StoryPage } from './branch-story.ts'
import { setClashes } from './clash-box.ts'
import { watchClashes } from './clashes.ts'
import { element, inkOf, make, setText, show } from './dom.ts'
import { createEditor, setEditable } from './editor.ts'
import { commitGraph } from './graph.ts'
import { PresenceClient } from './presence.ts'

const PAUSE = 1100 // ms to read what happened

export function branchDemo(): void {
  const button = element<HTMLButtonElement>('story-next')
  const list = element('story-commits')
  const graph = commitGraph(element('story-graph'), list, element('story-legend'))
  let story: BranchStory
  let views: EditorView[] = []
  let ready = true // whether the next step may start

  const steps: [label: string, run: () => Promise<void> | void][] = [
    ['Start a branch', startBranch],
    ['Change both', change],
    ['Merge into main...', startMerge],
    ['Merge', merge],
    ['Start again', begin],
  ]
  let step = 0

  function drawPage({ author, branch, doc }: StoryPage, holder: string): void {
    const box = element(holder)
    const title = make('h3', inkOf(author), author)
    title.append(make('span', 'role', ` on ${nameOf(branch)}`))
    const page = make('div', 'page')
    box.replaceChildren(title, page)
    box.hidden = false
    const view = createEditor(page, doc, { onPick: null, presence: new PresenceClient(doc, author) })
    view.contentDOM.setAttribute('aria-label', `${author}'s copy of ${nameOf(branch)}`)
    views.push(view)
  }

  function drawCommits(): void {
    const commits = story.commits()
    list.replaceChildren(...[...commits].reverse().map(row))
    graph(commits, [MAIN, BRANCH], nameOf)
  }
  function row({ id, message, author, branch, kind }: Commit): HTMLElement {
    const item = make('li', kind)
    item.dataset.id = id
    const who = make('p', 'who')
    who.append(make('strong', inkOf(author), author), ` on ${nameOf(branch ?? MAIN)}`)
    item.append(make('p', 'message', message), who)
    return item
  }

  async function begin(): Promise<void> {
    for (const view of views) view.destroy()
    views = []
    story = await BranchStory.create()
    for (const part of ['story-branch', 'story-preview', 'story-result']) show(part, false)
    drawPage(story.main, 'story-main')
    drawCommits()
    setText('story-stage', 'Asha owns this plan and has made the first commit.')
  }

  function startBranch(): void {
    drawPage(story.startBranch(), 'story-branch')
    setText('story-stage', 'Ravi has started a branch: a full copy, where main does not change.')
  }

  async function change(): Promise<void> {
    for (const said of story.edits()) {
      setText('story-stage', said)
      drawCommits()
      await new Promise((r) => setTimeout(r, PAUSE))
    }
    setText('story-stage', 'Now the two differ. You can type in both windows too.')
  }

  function startMerge(): void {
    for (const view of views) setEditable(view, false)
    const preview = story.startMerge()
    const page = element('story-preview-page')
    page.replaceChildren()
    show('story-preview')
    ready = false // until the clashes are known
    const view = createEditor(page, preview.doc, { onPick: (clash, text) => void clashes.pick(clash, text).catch(console.error), presence: new PresenceClient(preview.doc, story.main.author) })
    view.contentDOM.setAttribute('aria-label', 'What main will be')
    setEditable(view, false)
    views.push(view)
    const clashes = watchClashes({
      doc: preview.doc,
      recorder: preview.recorder,
      policy: new OwnerPolicy(preview.doc, story.owner.docId),
      signer: () => story.owner,
      onChange: (found) => {
        if (story.preview !== preview) return // merged already
        view.dispatch({ effects: setClashes.of(found) })
        ready = !found.length
        button.disabled = !ready
        setText('story-stage', ready
          ? 'Every choice is made. Main has still not changed.'
          : `Both changed ${found.length === 1 ? 'the same words' : `the same words in ${found.length} places`}. Choose a version in the preview. The other changes fit together by themselves.`)
      },
    })
  }

  async function merge(): Promise<void> {
    if (!(await story.merge())) throw new Error('There is still something to choose')
    show('story-preview', false)
    drawCommits()
    const { edits, typed, problems } = story.check()
    setText('story-verdict', problems.length ? 'Something was lost' : 'Nothing was lost')
    setText('story-proof', `This page kept its own list of the ${edits} edits made on both branches and while merging, ${typed} typed characters in all, and looked for each one in main.`)
    element('story-result').classList.toggle('failed', problems.length > 0)
    show('story-result')
    setText('story-stage', 'Merged. The graph shows the branch leaving main and coming back.')
  }

  async function next(): Promise<void> {
    const [, run] = steps[step]!
    button.disabled = true
    ready = true
    try {
      await run()
      step = (step + 1) % steps.length
      button.textContent = steps[step]![0]
    } catch (error) {
      console.error(error)
      setText('story-stage', 'The story stopped because of an error. Reload the page to start again.')
      return
    }
    button.disabled = !ready
  }
  button.addEventListener('click', () => void next())
  button.textContent = steps[0]![0]
  void begin().then(() => (button.disabled = false), console.error)
}
