// Reads a Word file without a library: unzips it, and turns its XML into the plain HTML that web/clipboard.ts reads.
// The file comes from somebody else, so every word of it is escaped, and unpacking has a limit.
const LARGEST_PART = 20_000_000 // bytes once unpacked: a small zip can hold an enormous file
const PAGE = 5_943_600 // EMU, the usual width of the text on a Word page
const BROKEN = 'That Word file could not be read.'

type Part = () => Promise<Uint8Array<ArrayBuffer>>

/** The files in a zip, each unpacked only when asked for. */
function unzip(zip: Uint8Array<ArrayBuffer>): Map<string, Part> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = zip.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error(BROKEN)
  const files = new Map<string, Part>()
  let at = view.getUint32(end + 16, true)
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const local = view.getUint32(at + 42, true)
    const nameLength = view.getUint16(at + 28, true)
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength))
    files.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const packed = zip.slice(start, start + size)
      if (method === 0) return packed
      if (method !== 8) throw new Error(BROKEN)
      const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      const chunks: Uint8Array<ArrayBuffer>[] = []
      let length = 0
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        if ((length += read.value.length) > LARGEST_PART) throw new Error('That Word file is too large.')
        chunks.push(read.value)
      }
      return new Uint8Array(await new Blob(chunks).arrayBuffer())
    })
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return files
}

/* XML, read by the names without their prefixes */

const all = (from: Element | Document, name: string): Element[] => [...from.getElementsByTagNameNS('*', name)]
const child = (from: Element | undefined, name: string): Element | undefined => [...(from?.children ?? [])].find((one) => one.localName === name)
const attribute = (from: Element | undefined, name: string): string => [...(from?.attributes ?? [])].find((one) => one.localName === name)?.value ?? ''
const value = (from: Element | undefined, name: string): string => attribute(child(from, name), 'val')
/** <w:b/> turns something on, and <w:b w:val="0"/> off. */
const isOn = (look: Element | undefined, name: string): boolean => !!child(look, name) && !['0', 'false', 'none'].includes(value(look, name))

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const HIGHLIGHTS: Record<string, string> = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000' }
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }

interface Source {
  files: Map<string, Part>
  targets: Map<string, string> // relation id to a link or to a file in the zip
  styles: Map<string, Element>
  formats: Map<string, string> // "numId:level" to how that level counts
  picture: (file: Blob) => Promise<string | null>
}

async function xmlOf(files: Map<string, Part>, name: string): Promise<Document | null> {
  const part = files.get(name)
  if (!part) return null
  const page = new DOMParser().parseFromString(new TextDecoder().decode(await part()), 'application/xml')
  if (page.getElementsByTagName('parsererror').length) throw new Error(BROKEN)
  return page
}

async function pictureOf(drawing: Element, source: Source): Promise<string> {
  const target = source.targets.get(attribute(all(drawing, 'blip')[0], 'embed'))
  const part = target ? source.files.get(`word/${target.replace(/^\/word\//, '')}`) : undefined
  const type = TYPES[target?.split('.').pop()?.toLowerCase() ?? '']
  const alt = escape(attribute(all(drawing, 'docPr')[0], 'descr'))
  const src = part && type ? await source.picture(new Blob([await part()], { type })) : null
  if (!src) return alt ? `[Picture: ${alt}]` : '[Picture]'
  const width = Math.round((Number(attribute(all(drawing, 'extent')[0], 'cx')) / PAGE) * 100)
  return `<img src="${src}" alt="${alt}"${width > 0 && width < 100 ? ` style="width:${width}%"` : ''}>`
}

async function runOf(run: Element, source: Source): Promise<string> {
  const look = child(run, 'rPr')
  let html = ''
  for (const part of run.children) {
    if (part.localName === 't') html += escape(part.textContent ?? '')
    else if (part.localName === 'tab') html += ' '
    else if (part.localName === 'br' || part.localName === 'cr') html += '<br>'
    else if (part.localName === 'drawing') html += await pictureOf(part, source)
    else if (part.localName === 'AlternateContent') for (const drawing of all(child(part, 'Choice') ?? part, 'drawing')) html += await pictureOf(drawing, source)
  }
  if (!html) return ''
  const color = value(look, 'color')
  const fill = attribute(child(look, 'shd'), 'fill')
  const highlight = HIGHLIGHTS[value(look, 'highlight')] ?? (/^[0-9a-f]{6}$/i.test(fill) ? `#${fill}` : '')
  const style = [/^[0-9a-f]{6}$/i.test(color) && `color:#${color}`, highlight && `background-color:${highlight}`].filter(Boolean)
  if (style.length) html = `<span style="${style.join(';')}">${html}</span>`
  const script = value(look, 'vertAlign')
  const marks = [
    isOn(look, 'b') && 'b',
    isOn(look, 'i') && 'i',
    isOn(look, 'u') && value(look, 'rStyle') !== 'Hyperlink' && 'u',
    isOn(look, 'strike') && 's',
    /courier|consolas|mono/i.test(attribute(child(look, 'rFonts'), 'ascii')) && 'code',
    script === 'superscript' ? 'sup' : script === 'subscript' && 'sub',
  ]
  for (const mark of marks) if (mark) html = `<${mark}>${html}</${mark}>`
  return html
}

/** What is inside a paragraph, also what is wrapped in links, tracked insertions and fields. Deleted text stays out. */
async function inside(from: Element, source: Source): Promise<string> {
  let html = ''
  for (const part of from.children) {
    if (part.localName === 'r') html += await runOf(part, source)
    else if (part.localName === 'hyperlink') {
      const to = source.targets.get(attribute(part, 'id'))
      const words = await inside(part, source)
      html += to ? `<a href="${escape(to)}">${words}</a>` : words
    } else if (!['pPr', 'del', 'moveFrom'].includes(part.localName)) html += await inside(part, source)
  }
  return html
}

interface Paragraph {
  html: string
  tag: string // 'p', 'h1', 'blockquote', 'pre', 'hr' or 'li'
  list?: 'ul' | 'ol'
  level: number
  align: string
}

async function paragraphOf(paragraph: Element, source: Source): Promise<Paragraph> {
  const own = child(paragraph, 'pPr')
  const style = source.styles.get(value(own, 'pStyle'))
  const styled = child(style, 'pPr')
  const name = value(style, 'name').toLowerCase()
  let html = await inside(paragraph, source)
  const numbers = child(own, 'numPr') ?? child(styled, 'numPr')
  const id = value(numbers, 'numId')
  let level = Number(value(numbers, 'ilvl')) || 0
  const align = ({ center: 'center', right: 'right', end: 'right', both: 'justify' } as Record<string, string>)[value(own, 'jc') || value(styled, 'jc')] ?? ''
  const heading = /^heading (\d)$/.exec(name)?.[1] ?? (name === 'title' ? '1' : '')
  let tag = heading ? `h${heading}` : /quote/.test(name) ? 'blockquote' : /^(code|preformatted text|html preformatted)$/.test(name) ? 'pre' : 'p'
  let list: Paragraph['list']
  const box = /^([\u2610\u2611\u2612])\s*/.exec(html)
  if (box) {
    tag = 'li'
    list = 'ul'
    level = Math.max(0, Math.round((Number(attribute(child(own, 'ind'), 'left')) || 720) / 720) - 1)
    html = `<input type="checkbox"${box[1] === '\u2610' ? '' : ' checked'}>${html.slice(box[0].length)}`
  } else if (!heading && id && id !== '0') {
    tag = 'li'
    list = source.formats.get(`${id}:${level}`) === 'bullet' ? 'ul' : 'ol'
  } else if (!html && child(child(own, 'pBdr'), 'bottom')) tag = 'hr'
  return { html, tag, list, level, align }
}

/** Paragraphs as HTML, with list items gathered into lists and lines of code into one block. */
function join(paragraphs: Paragraph[]): string {
  let out = ''
  const open: string[] = []
  const closeTo = (depth: number) => {
    while (open.length > depth) out += `</li></${open.pop()}>`
  }
  paragraphs.forEach(({ html, tag, list, level, align }, i) => {
    const style = align ? ` style="text-align:${align}"` : ''
    if (list) {
      const depth = Math.min(open.length + 1, level + 1)
      closeTo(depth)
      if (open.length === depth && open.at(-1) !== list) closeTo(depth - 1)
      if (open.length === depth) out += '</li>'
      else out += `<${open[open.push(list) - 1]}>`
      out += `<li${style}>${html}`
      return
    }
    closeTo(0)
    if (tag === 'hr') out += '<hr>'
    else if (tag === 'pre') out += `${paragraphs[i - 1]?.tag === 'pre' ? '\n' : '<pre>'}${html.replaceAll('<br>', '\n')}${paragraphs[i + 1]?.tag === 'pre' ? '' : '</pre>'}`
    else out += `<${tag}${style}>${html || '<br>'}</${tag}>`
  })
  closeTo(0)
  return out
}

/** Tables are not something this app has: each row becomes a line, with the cells side by side. */
async function blocks(from: Element, source: Source): Promise<Paragraph[]> {
  const found: Paragraph[] = []
  for (const part of from.children) {
    if (part.localName === 'p') found.push(await paragraphOf(part, source))
    else if (part.localName === 'tbl') {
      for (const row of all(part, 'tr')) {
        const cells: string[] = []
        for (const cell of row.children) if (cell.localName === 'tc') cells.push((await blocks(cell, source)).map(({ html }) => html).join(' '))
        found.push({ html: cells.join(' | '), tag: 'p', level: 0, align: '' })
      }
    } else if (part.localName === 'sdt' || part.localName === 'sdtContent') found.push(...(await blocks(part, source)))
  }
  return found
}

/** `picture` draws a picture again, small enough for a document, or says null. */
export async function docxToHtml(data: Uint8Array<ArrayBuffer>, picture: Source['picture']): Promise<string> {
  const files = unzip(data)
  const page = await xmlOf(files, 'word/document.xml')
  const body = page && all(page, 'body')[0]
  if (!body) throw new Error(BROKEN)
  const relations = await xmlOf(files, 'word/_rels/document.xml.rels')
  const styles = await xmlOf(files, 'word/styles.xml')
  const numbering = await xmlOf(files, 'word/numbering.xml')
  const source: Source = {
    files,
    picture,
    targets: new Map((relations ? all(relations, 'Relationship') : []).map((one) => [attribute(one, 'Id'), attribute(one, 'Target')])),
    styles: new Map((styles ? all(styles, 'style') : []).map((one) => [attribute(one, 'styleId'), one])),
    formats: new Map(),
  }
  if (numbering) {
    const abstract = new Map(all(numbering, 'abstractNum').map((one) => [attribute(one, 'abstractNumId'), one]))
    for (const num of all(numbering, 'num')) {
      const levels = abstract.get(value(num, 'abstractNumId'))
      for (const level of levels ? all(levels, 'lvl') : []) source.formats.set(`${attribute(num, 'numId')}:${attribute(level, 'ilvl')}`, value(level, 'numFmt'))
    }
  }
  return join(await blocks(body, source))
}
