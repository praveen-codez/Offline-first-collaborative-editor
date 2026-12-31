// Formatting: reading it safely, lists, saving copies, and that it never disturbs the words, notes or clashes.
import { expect, test } from 'vitest'
import * as Y from 'yjs'
import { textOf } from '../core/doc.ts'
import { toDocx } from '../core/docx.ts'
import { toHtml, toMarkdown, toPage, toPlainText } from '../core/export.ts'
import { markdownToHtml } from '../core/markdown.ts'
import { formatForTyping, linesOf, PICTURE, readLineFormat, readPicture, readTextFormat, runsOf, safeLink } from '../core/format.ts'
import { historyOf } from '../core/history.ts'
import { isTidying } from '../core/recorder.ts'
import { Person, randomFrom, swap } from './clashes/person.ts'
import { unexplained } from './unexplained.ts'

const text = (build: (text: Y.Text) => void): Y.Text => {
  const made = new Y.Doc().getText('text')
  build(made)
  return made
}
/** Every letter in document order, deleted ones too. */
const lettersOf = (doc: Y.Doc): string => {
  let letters = ''
  for (let item = textOf(doc)._start; item; item = item.right) {
    if (item.content instanceof Y.ContentString) for (const letter of item.content.str) letters += item.deleted ? `~${letter}` : letter
  }
  return letters
}
const PNG = 'data:image/png;base64,iVBORw0KGgo='

test('formatting from other people is checked before use', () => {
  expect(safeLink('https://example.com/a')).toBe('https://example.com/a')
  for (const bad of ['javascript:alert(1)', ' JaVaScript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'example.com', 5]) expect(safeLink(bad)).toBeNull()
  expect(readTextFormat({ bold: 'yes', size: 900, color: 'red;background:url(x)', font: 'toString', link: 'javascript:1', script: 'x' })).toEqual({})
  expect(readLineFormat({ block: 'constructor', indent: 1.5, align: 'left', done: true })).toEqual({})
  expect(readLineFormat({ block: 'check', indent: 99, done: true })).toEqual({ block: 'check', indent: 6, done: true })
  for (const image of ['https://example.com/x.png', 'data:image/svg+xml;base64,AAAA', `${PNG}" onerror="x`]) expect(readPicture({ image })).toBeNull()
  expect(readPicture({ image: PNG, imageWidth: 5000 })).toEqual({ src: PNG, alt: '', width: 100 })
})

test('numbered lists count at each depth, and start again after other text', () => {
  const t = text((t) => {
    for (const [line, attributes] of [['a', { block: 'number' }], ['b', { block: 'number', indent: 1 }], ['c', { block: 'number', indent: 1 }], ['d', { block: 'number' }], ['x', {}], ['e', { block: 'number' }]] as const) {
      t.insert(t.length, line, {})
      t.insert(t.length, '\n', { ...attributes })
    }
  })
  expect(linesOf(runsOf(t)).map(({ number }) => number)).toEqual([1, 1, 2, 2, 0, 1, 0])
})

test('typing carries on in the same look, but a link does not grow', () => {
  const t = text((t) => {
    t.insert(0, 'ab', { bold: true })
    t.insert(2, 'cd', { link: 'https://example.com/' })
    t.insert(4, '\n', { block: 'h1' })
    t.insert(5, 'ef', { italic: true })
  })
  const at = (i: number) => formatForTyping(runsOf(t), i)
  expect([at(0), at(2), at(3), at(4), at(5), at(7)]).toEqual([{ bold: true }, { bold: true }, { link: 'https://example.com/' }, {}, { italic: true }, { italic: true }])
})

test('copies saved as a web page or Markdown', () => {
  const t = text((t) => {
    const add = (words: string, attributes = {}) => t.insert(t.length, words, attributes)
    add('Trip <1>')
    add('\n', { block: 'h1' })
    add('See ')
    add('this ', { bold: true, link: 'https://example.com/?a=1&b="2"' })
    add('now')
    add('\n')
    for (const [item, attributes] of [['oars', { block: 'bullet' }], ['big', { block: 'number', indent: 1 }], ['rope', { block: 'bullet' }], ['map', { block: 'check', done: true }]] as const) {
      add(item)
      add('\n', attributes)
    }
    add('a < b')
    add('\n', { block: 'code' })
    add('c')
    add('\n', { block: 'code' })
    add(PICTURE, { image: PNG, alt: 'A "boat"', imageWidth: 50 })
  })
  const html = toHtml(runsOf(t))
  expect(html).toBe(
    '<h1>Trip &lt;1&gt;</h1><p>See <a href="https://example.com/?a=1&amp;b=%222%22"><strong>this </strong></a>now</p>' +
      '<ul><li>oars</li><ol><li>big</li></ol><li>rope</li><li><input type="checkbox" disabled checked> map</li></ul>' +
      `<pre>a &lt; b\nc</pre><p><img src="${PNG}" alt="A &quot;boat&quot;" style="width:50%"></p>`,
  )
  expect(toPage(runsOf(t), '</title><script>')).toContain('<title>&lt;/title&gt;&lt;script&gt;</title>')
  expect(toMarkdown(runsOf(t))).toBe(
    '# Trip \\<1\\>\n\nSee [**this**](https://example.com/?a=1&b=%222%22) now\n\n- oars\n   1. big\n- rope\n- [x] map\n\n' +
      '```\na < b\nc\n```\n\n' + `![A "boat"](${PNG})\n`,
  )
})

test('two people formatting and editing offline: same result, same clash, every letter explained', async () => {
  const looks = [{ bold: true }, { italic: true }, { color: '#b0201f' }, { size: 20 }, { bold: null }, { block: 'h1' }]
  let clashes = 0
  for (let story = 0; story < 150; story++) {
    const random = randomFrom(story)
    const upTo = (n: number) => Math.floor(random() * n)
    const owner = new Person('Owner', 'x', undefined, true)
    textOf(owner.doc).insert(0, 'we have five small boats\nand two oars')
    const plain = [new Person('Asha', 'x', owner.send(), false), new Person('Ravi', 'x', owner.send(), false)] as const
    const styled = [new Person('Asha', 'x', owner.send(), false), new Person('Ravi', 'x', owner.send(), false)] as const
    // The same edits twice, once with formatting in between.
    for (const i of [0, 1] as const) {
      for (let step = 0; step < 3; step++) {
        const length = plain[i].text.length
        const from = upTo(length)
        const [cut, words] = [upTo(Math.min(6, length - from)), ['six', '7 ', 'x'][upTo(3)]!]
        const at = upTo(length)
        textOf(styled[i].doc).format(at, 1 + upTo(length - at), { ...looks[upTo(looks.length)] })
        for (const person of [plain[i], styled[i]]) person.splice(from, cut, words)
      }
    }
    // Client IDs decide the order of edits at one spot, so both pairs need theirs in the same order.
    const order = (pair: readonly [Person, Person]) => pair[0].doc.clientID < pair[1].doc.clientID
    if (order(plain) !== order(styled)) continue
    swap(...plain)
    swap(...styled)
    const [asha, ravi] = styled
    expect(JSON.stringify(runsOf(textOf(asha.doc)))).toBe(JSON.stringify(runsOf(textOf(ravi.doc))))
    const read = async (person: Person) => (await person.clashes()).map(({ versions }) => versions.map((v) => `${v.author}: ${v.text}`))
    // Format markers sit between letters, so Yjs can put two people's words at one spot in another order.
    // The two documents then hold different texts, and only equal texts must give equal clashes.
    if (lettersOf(asha.doc) === lettersOf(plain[0].doc)) expect(await read(asha), `story ${story}`).toEqual(await read(plain[0]))
    expect(await read(ravi)).toEqual(await read(asha))
    expect(unexplained(asha.doc)).toEqual([])
    clashes += (await read(asha)).length
  }
  expect(clashes).toBeGreaterThan(20)
})

test('history names formatting, and tidying by Yjs is nobody\'s edit', () => {
  const owner = new Person('Owner', 'x', undefined, true)
  textOf(owner.doc).insert(0, 'five boats')
  const ravi = new Person('Ravi', 'x', owner.send(), true)
  textOf(owner.doc).format(0, 4, { bold: true })
  const tidied: boolean[] = []
  ravi.doc.on('afterTransaction', (tr: Y.Transaction) => tidied.push(isTidying(tr)))
  textOf(ravi.doc).format(2, 6, { bold: true })
  expect(tidied).not.toContain(true)
  swap(owner, ravi)
  const entries = historyOf(owner.doc, () => false)
  expect(entries.map(({ author, formatted, typed }) => [author, formatted, typed.join()])).toEqual(
    expect.arrayContaining([['Owner', false, 'five boats'], ['Owner', true, ''], ['Ravi', true, '']]),
  )
  expect(entries).toHaveLength(3)
})

test('plain text keeps the words and the marks of lists', () => {
  const doc = new Y.Doc()
  const t = doc.getText('t')
  t.insert(0, 'Plan\nboats\n')
  t.format(0, 4, { bold: true })
  t.format(10, 1, { block: 'bullet' })
  expect(toPlainText(runsOf(t))).toBe('Plan\n- boats\n')
})

test('a Markdown file keeps its marks, and its HTML stays words', () => {
  expect(markdownToHtml('# Plan\n\n**red** <script>')).toBe('<h1>Plan</h1><p><strong>red</strong> &lt;script&gt;</p>')
  expect(markdownToHtml('- a\n   - [x] b')).toBe('<ul><li>a<ul><li><input type="checkbox" checked>b</li></ul></li></ul>')
})

test('a Word file is a zip that holds the words, escaped', () => {
  const doc = new Y.Doc()
  const t = doc.getText('t')
  t.insert(0, 'a <b> & c\n')
  const file = new TextDecoder().decode(toDocx(runsOf(t)))
  expect(file.startsWith('PK')).toBe(true)
  expect(file).toContain('a &lt;b&gt; &amp; c')
})
