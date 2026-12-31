// "Publish to the web", for the owner: a fixed copy of main that anybody with its address can read.
import type * as Y from 'yjs'
import { pageOf, versionOf } from '../core/publish.ts'
import type { Ask, PublishAnswer, RoomState } from '../core/room-messages.ts'
import { element, setText, show } from './dom.ts'
import { drawQr } from './qr.ts'

const WAIT = 10_000 // for the server's answer

const OUTCOMES: Record<PublishAnswer, string> = {
  done: 'Published.',
  stale: 'The text changed just now. Look at the preview again, then publish.',
  'too-big': 'This document is too large to publish. Pictures take the most room.',
  blocked: 'This page was taken down by the people who run the site. It cannot be published again.',
}

export interface PublishOptions {
  text: Y.Text // of main
  state: () => RoomState | null
  online: () => boolean
  /** Places where people wrote different things and nobody has chosen. */
  clashes: () => number
  /** Sends what is typed and waits a moment for the server to have it. */
  settled: () => Promise<void>
  saved: () => boolean
  ask: (ask: Ask) => void
}

export function publishWindow({ text, state, online, clashes, settled, saved, ask }: PublishOptions) {
  const dialog = element<HTMLDialogElement>('publish-window')
  const publish = element<HTMLButtonElement>('publish-do')
  const unpublish = element<HTMLButtonElement>('publish-stop')
  const copy = element<HTMLButtonElement>('publish-copy')
  const link = element<HTMLAnchorElement>('publish-address')
  const preview = element<HTMLIFrameElement>('publish-preview')
  let waiting: ReturnType<typeof setTimeout> | undefined
  let version = '' // of the text in the preview
  let pictured = '' // the address in the QR code
  const picture = element('publish-qr')

  const say = (words: string) => setText('publish-status', words)
  const address = (name: string) => new URL(`/p/${name}`, location.origin).href
  const stopWaiting = () => {
    clearTimeout(waiting)
    waiting = undefined
  }

  function draw(): void {
    if (!dialog.open) return
    const published = state()?.published ?? null
    for (const id of ['publish-address-part', 'publish-stop', 'publish-copy']) show(id, !!published)
    publish.textContent = published ? 'Update page' : 'Publish'
    publish.disabled = unpublish.disabled = !!waiting || !online()
    if (published) link.textContent = link.href = address(published.name)
    const shown = published ? address(published.name) : ''
    if (shown !== pictured) picture.replaceChildren(...(shown ? [drawQr((pictured = shown))] : []))
    pictured = shown
    let note = ''
    if (!online()) note = 'Publishing needs the internet.'
    else if (published) note = published.version === version ? 'The page is up to date.' : 'You have changed the text since the page was made. It stays as it was until you press Update page.'
    setText('publish-note', note)
  }

  async function look(): Promise<void> {
    const page = pageOf(text)
    preview.srcdoc = page
    version = await versionOf(page)
    draw()
  }

  publish.addEventListener('click', async () => {
    say('')
    if (clashes()) return say('First choose a version where people wrote different things.')
    publish.disabled = true
    await settled()
    if (!saved()) {
      draw()
      return say('Not everything has reached the server yet. Try again in a moment.')
    }
    await look()
    stopWaiting()
    waiting = setTimeout(() => {
      stopWaiting()
      say('No answer from the server. Try again.')
      draw()
    }, WAIT)
    say('Publishing...')
    ask({ ask: 'publish', version })
    draw()
  })
  unpublish.addEventListener('click', () => {
    ask({ ask: 'unpublish' })
    say('')
  })
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(link.href).then(
      () => say('Address copied.'),
      () => prompt('Copy this address:', link.href), // the browser refused
    )
  })
  element('publish-close').addEventListener('click', () => dialog.close())

  return {
    open(): void {
      say('')
      dialog.showModal()
      void look().catch(console.error)
    },
    answered(outcome: PublishAnswer): void {
      stopWaiting()
      say(OUTCOMES[outcome])
      if (outcome === 'stale') void look().catch(console.error)
      draw()
    },
    /** Something about the document or the connection changed. */
    update: draw,
  }
}
