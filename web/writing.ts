// The writing check: spelling and grammar, on this device, so no text is sent anywhere. Its engine is about 8 MB to
// fetch. A computer fetches it in the background, and it runs only for someone who presses "Check writing".
import { StateEffect } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ySyncAnnotation } from 'y-codemirror.next'
import type * as Y from 'yjs'
import { notesOf } from '../core/doc.ts'
import { changeFor, dialectFor, DIALECTS, ignoreKey, paragraphsOf, problemsIn, wordKey, type Dialect, type Finding, type Paragraph } from '../core/writing.ts'
import { clashRanges } from './clash-box.ts'
import { element, show } from './dom.ts'
import { setBrowserSpelling } from './editor.ts'
import type { PresenceClient } from './presence.ts'
import { replaceAsOneStep, richText } from './rich.ts'
import type { NoteStorage } from '../core/recorder.ts'
import { writingMarks } from './writing-marks.ts'
import type { FromWorker, ToWorker } from './writing-worker.ts'

/** Where the engine lies. Vite gives it a name with its content in it, so it changes only with a new harper.js. */
const ENGINE = new URL('../node_modules/harper.js/dist/harper_wasm_bg.wasm', import.meta.url).href
declare const __ENGINE_BYTES__: number // set by vite.config.ts
export const ENGINE_CACHE = 'writing-engine' // vite.config.ts serves it from here
const ON = 'writing' // in sessionStorage: this tab checks
const WORDS = 'writing-words'
const ENGLISH = 'writing-english'
const ROOM_NEEDED = 200_000_000 // bytes free before fetching what nobody asked for yet
const FIRST_RETRY = 5000 // ms after a download failed, then twice as long each time
const SLOWEST_RETRY = 300_000

interface Options {
  view: EditorView
  doc: Y.Doc
  presence: PresenceClient
  author: string
  storage: NoteStorage
  mayUse: () => boolean // only someone who can correct the text
}

export interface WritingCheck {
  update: () => void // what this person may do has changed
  refresh: () => void // clashes have changed
  synced: () => void // the document has arrived, so fetching the engine is in nobody's way
  readonly available: boolean
  readonly on: boolean
  toggle: () => void
  next: () => void
  readonly english: Dialect
  setEnglish: (to: Dialect) => void
  readonly hasWords: boolean
  forgetWords: () => void
}

let fetching: Promise<void> | null = null
const listeners = new Set<(percent: number) => void>()
/** Puts the engine into this device's cache, once for all who ask. */
function fetchEngine(): Promise<void> {
  fetching ??= (async () => {
    if (!('caches' in window)) return // the worker then fetches it itself
    const cache = await caches.open(ENGINE_CACHE)
    if (await cache.match(ENGINE)) return
    const response = await fetch(ENGINE, { priority: 'low' })
    if (!response.ok || !response.body) throw new Error(`The checker could not be fetched: ${response.status}`)
    const parts: Uint8Array<ArrayBuffer>[] = []
    let got = 0
    for (const reader = response.body.getReader(); ; ) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      got += value.length
      const percent = Math.min(99, Math.floor((got / __ENGINE_BYTES__) * 100))
      for (const tell of listeners) tell(percent)
    }
    try {
      await cache.put(ENGINE, new Response(new Blob(parts), { headers: { 'Content-Type': 'application/wasm' } }))
      for (const old of await cache.keys()) if (old.url !== ENGINE) await cache.delete(old)
    } catch (error) {
      console.error(error) // no room: the worker fetches it again
    }
  })().finally(() => (fetching = null))
  return fetching
}

/** Whether to fetch it before anyone asks: not on a phone, not when saving data, and not when space is short. */
async function worthFetching(): Promise<boolean> {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (!matchMedia('(min-width: 58rem)').matches || connection?.saveData || /2g|3g/.test(connection?.effectiveType ?? '')) return false
  const { quota = 0, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {}
  return quota - usage >= ROOM_NEEDED
}

export function writingCheck({ view, doc, presence, author, storage, mayUse }: Options): WritingCheck {
  const button = element<HTMLButtonElement>('writing')
  let on = sessionStorage.getItem(ON) === 'on'
  let worker: Worker | null = null
  let running = false // from pressing until stopping, also while the engine is still on its way
  let ready = false
  let trouble: 'reload' | 'fetch' | 'engine' | null = null
  let percent: number | null = null
  let synced = false
  let fetched = false
  let typing: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = FIRST_RETRY
  let paragraphs: Paragraph[] = []
  const found = new Map<string, Finding[]>() // by the text of a line
  const asked = new Set<string>()
  const ignored = new Set<string>()
  const words = new Set<string>(readWords())
  let english: Dialect = DIALECTS.find((one) => one === storage.getItem(ENGLISH)) ?? dialectFor(navigator.language)

  function readWords(): string[] {
    try {
      const kept: unknown = JSON.parse(storage.getItem(WORDS) ?? '[]')
      return Array.isArray(kept) ? kept.filter((word) => typeof word === 'string') : []
    } catch {
      return []
    }
  }

  const marks = writingMarks({
    apply(finding, suggestion) {
      if (view.state.sliceDoc(finding.from, finding.to) !== finding.text) return
      const { from, to, insert } = changeFor(finding, suggestion)
      replaceAsOneStep(view, from, to, insert)
    },
    ignore(finding) {
      ignored.add(ignoreKey(finding))
      draw()
    },
    add(finding) {
      words.add(wordKey(finding.text))
      storage.setItem(WORDS, JSON.stringify([...words]))
      draw()
    },
  })

  function label(): string {
    if (!on) return 'Check writing'
    if (trouble === 'reload') return 'Reload to check'
    if (trouble === 'fetch') return navigator.onLine ? 'Could not get the checker' : 'Checker needs internet once'
    if (trouble) return 'The checker could not start'
    if (percent !== null) return `Getting the checker... ${percent}%`
    if (!ready || paragraphs.some(({ text }) => !found.has(text))) return 'Checking...'
    const count = marks.count(view.state)
    return count ? `${count} to check` : 'Nothing to check'
  }
  function paint(): void {
    show('writing', mayUse())
    const text = label()
    if (button.textContent !== text) button.textContent = text
    button.setAttribute('aria-pressed', String(on))
    button.title = on ? 'Press to stop checking' : 'Spelling and grammar, checked on this device'
  }

  /** Draws what is known now. */
  function draw(): void {
    if (ready) {
      const names = [author, ...[...notesOf(doc).values()].map((note) => note.author), ...[...presence.others.values()].map(({ name }) => name)]
      marks.show(view, problemsIn(paragraphs, (text) => found.get(text), { words, names, ignored, clashes: clashRanges(view.state), typing }))
    }
    paint()
  }
  /** Sends the lines that are new or changed to the engine. */
  function look(): void {
    if (!ready || !worker) return
    paragraphs = paragraphsOf(view.plugin(richText)!.lines)
    for (const { text } of paragraphs) {
      if (found.has(text) || asked.has(text)) continue
      asked.add(text)
      worker.postMessage({ check: text } satisfies ToWorker)
    }
    if (found.size > paragraphs.length + 500) {
      const now = new Set(paragraphs.map(({ text }) => text))
      for (const text of found.keys()) if (!now.has(text)) found.delete(text)
    }
    draw()
  }

  function end(): void {
    worker?.terminate() // gives its memory back
    worker = null
    running = ready = false
    percent = trouble = null
    clearTimeout(timer)
    clearTimeout(retry)
    delay = FIRST_RETRY
    found.clear()
    asked.clear()
    paragraphs = []
    marks.show(view, [])
    setBrowserSpelling(view, true)
  }

  async function begin(): Promise<void> {
    running = true
    trouble = null
    setBrowserSpelling(view, false) // or every word would be underlined twice
    paint()
    const tell = (now: number) => {
      percent = now
      paint()
    }
    listeners.add(tell)
    try {
      await fetchEngine()
    } catch (error) {
      console.error(error)
      trouble = 'fetch'
    }
    listeners.delete(tell)
    percent = null
    if (!running || worker) return // stopped while it was on its way
    if (trouble) {
      // The browser tells when a lost connection is back, but not when a bad one gets better.
      clearTimeout(retry)
      retry = setTimeout(again, delay)
      delay = Math.min(delay * 2, SLOWEST_RETRY)
      return paint()
    }
    const started = new Worker(new URL('./writing-worker.ts', import.meta.url), { type: 'module' })
    worker = started
    // Its script could not be loaded, which is how a page left open over a deploy finds out.
    started.addEventListener('error', () => {
      trouble = 'reload'
      paint()
    })
    started.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
      if (worker !== started) return
      if ('ready' in data) {
        ready = true
        look()
      } else if ('checked' in data) {
        asked.delete(data.checked)
        found.set(data.checked, data.found)
        if (!asked.size) draw()
      } else {
        console.error(data.failed)
        trouble = 'engine'
        paint()
      }
    })
    started.postMessage({ start: ENGINE, english } satisfies ToWorker)
    paint()
  }

  /** Fetches the engine again after a download failed. Without internet, the "online" event calls this. */
  function again(): void {
    if (running && trouble === 'fetch' && navigator.onLine) void begin()
  }

  function update(): void {
    const use = mayUse()
    if (use && on && !running) void begin()
    else if (!use && running) end()
    paint()
    void ahead()
  }
  /** Fetches the engine before anyone asks, when that costs them nothing they would mind. */
  async function ahead(): Promise<void> {
    if (fetched || !synced || !mayUse() || !navigator.serviceWorker) return
    fetched = true
    await navigator.serviceWorker.ready // on the site as built: then it also opens without internet
    if (!(await worthFetching())) return
    const idle = window.requestIdleCallback ?? ((work: () => void) => setTimeout(work, 3000))
    idle(() => void fetchEngine().catch(console.error))
  }

  function toggle(): void {
    if (on && trouble === 'reload') return location.reload()
    if (on && trouble) {
      end()
      void begin()
      return
    }
    on = !on
    sessionStorage.setItem(ON, on ? 'on' : '')
    if (on) void begin()
    else end()
    paint()
  }
  button.addEventListener('click', toggle)
  addEventListener('online', again)
  addEventListener('offline', paint) // the label says which of the two it is

  view.dispatch({
    effects: StateEffect.appendConfig.of([
      marks.extension,
      EditorView.updateListener.of(({ docChanged, selectionSet, transactions, state, changes }) => {
        if (!running) return
        const mine = transactions.some((tr) => !tr.annotation(ySyncAnnotation) && (tr.isUserEvent('input.type') || tr.isUserEvent('delete')))
        const before = typing
        if (docChanged) typing = mine ? state.selection.main.head : typing === null ? null : changes.mapPos(typing)
        else if (selectionSet) typing = null
        // Not while the editor is still updating.
        if (docChanged) {
          clearTimeout(timer)
          timer = setTimeout(look, 300)
        } else if (before !== typing) queueMicrotask(draw)
      }),
    ]),
  })
  update()

  return {
    update,
    refresh: () => running && queueMicrotask(draw),
    synced: () => {
      synced = true
      void ahead()
    },
    get available() {
      return mayUse()
    },
    get on() {
      return on
    },
    toggle,
    next: () => void marks.next(view),
    get english() {
      return english
    },
    setEnglish(to) {
      english = to
      storage.setItem(ENGLISH, to)
      if (!running) return
      end()
      void begin()
    },
    get hasWords() {
      return words.size > 0
    },
    forgetWords() {
      words.clear()
      storage.removeItem(WORDS)
      draw()
    },
  }
}
