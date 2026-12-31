// The document as a Word file: a zip of a few XML files, written here without a library. Words and names come from
// other people, so all of them are escaped.
import { linesOf, PICTURE, readPicture, readTextFormat, type Line, type Run } from './format.ts'

/** Without the characters that XML cannot hold at all: one of them would make Word refuse the whole file. */
const escape = (text: string): string =>
  text
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const FACES = { serif: 'Georgia', mono: 'Courier New', condensed: 'Arial Narrow', casual: 'Segoe Print' }
const WIDEST = 5_940_000 // the text's width on the page, in EMU: 6.5 inches
const PX = 9525 // EMU

/* Pictures */

/** The width and height in pixels of a JPEG, PNG or GIF. Null for anything else. */
function sizeOf(data: Uint8Array): { kind: string; width: number; height: number } | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length > 24 && view.getUint32(0) === 0x89504e47) return { kind: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  if (data.length > 10 && view.getUint32(0) === 0x47494638) return { kind: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (data.length < 4 || view.getUint16(0) !== 0xffd8) return null
  // A JPEG is a row of segments. The one that starts a frame says how large it is.
  for (let at = 2; at + 9 < data.length && data[at] === 0xff; at += 2 + view.getUint16(at + 2)) {
    const mark = data[at + 1]!
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { kind: 'jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
  }
  return null
}

/* The XML */

interface Built {
  media: { name: string; data: Uint8Array }[]
  links: string[]
  lists: number // numbered lists, each of which starts at 1 again
}

function drawing(run: Run, built: Built): string {
  const picture = readPicture(run.attributes)
  if (!picture) return ''
  const base64 = /^data:image\/[a-z+.-]+;base64,(.*)$/s.exec(picture.src)?.[1]
  const data = base64 ? Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)) : null
  const size = data && sizeOf(data)
  if (!data || !size?.width || !size.height) return textRun(`[Picture${picture.alt ? `: ${picture.alt}` : ''}]`, '')
  const id = built.media.push({ name: `image${built.media.length + 1}.${size.kind}`, data })
  const width = Math.round(Math.min(size.width * PX, (WIDEST * picture.width) / 100))
  const extent = `cx="${width}" cy="${Math.round((width * size.height) / size.width)}"`
  return `<w:r><w:drawing><wp:inline><wp:extent ${extent}/><wp:docPr id="${id}" name="Picture ${id}" descr="${escape(picture.alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="pic${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
}

function textRun(text: string, look: string): string {
  const parts = text.split('\t').map((part) => (part ? `<w:t xml:space="preserve">${escape(part)}</w:t>` : ''))
  return `<w:r>${look && `<w:rPr>${look}</w:rPr>`}${parts.join('<w:tab/>')}</w:r>`
}

function runXml(run: Run, built: Built): string {
  if (run.text.includes(PICTURE)) return run.text.split(PICTURE).map((words) => (words ? textRun(words, '') : '')).join(drawing(run, built))
  const f = readTextFormat(run.attributes)
  const face = f.mono ? FACES.mono : f.font ? FACES[f.font] : ''
  const half = f.size ? Math.round(f.size * 1.5) : 0 // Word counts in half points
  // Word wants these in this order.
  const look = [
    f.link && '<w:rStyle w:val="Hyperlink"/>',
    face && `<w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:cs="${face}"/>`,
    f.bold && '<w:b/>',
    f.italic && '<w:i/>',
    f.strike && '<w:strike/>',
    f.color && `<w:color w:val="${f.color.slice(1)}"/>`,
    half && `<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`,
    f.underline && '<w:u w:val="single"/>',
    f.highlight && `<w:shd w:val="clear" w:color="auto" w:fill="${f.highlight.slice(1)}"/>`,
    f.script && `<w:vertAlign w:val="${f.script === 'super' ? 'superscript' : 'subscript'}"/>`,
  ].filter(Boolean).join('')
  const xml = textRun(run.text, look)
  return f.link ? `<w:hyperlink r:id="link${built.links.push(f.link)}">${xml}</w:hyperlink>` : xml
}

const STYLES: Record<string, string> = { h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', quote: 'Quote', code: 'Code' }

function paragraph(line: Line, built: Built): string {
  const { block, align, indent = 0, done } = line.format
  // A list starts where the count does. A bulleted list in between does not end the outer one.
  if (block === 'number' && (!built.lists || (line.number === 1 && !indent))) built.lists++
  const numbered = block === 'bullet' || block === 'number'
  const left = block === 'check' ? 720 * (indent + 1) : !numbered && indent ? 720 * indent : 0
  const look = [
    STYLES[block ?? ''] && `<w:pStyle w:val="${STYLES[block!]}"/>`,
    numbered && `<w:numPr><w:ilvl w:val="${Math.min(8, indent)}"/><w:numId w:val="${block === 'bullet' ? 1 : built.lists + 1}"/></w:numPr>`,
    block === 'divider' && '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>',
    left && `<w:ind w:left="${left}"/>`,
    align && `<w:jc w:val="${align === 'justify' ? 'both' : align}"/>`,
  ].filter(Boolean).join('')
  const box = block === 'check' ? textRun(done ? '\u2612 ' : '\u2610 ', '') : ''
  return `<w:p>${look && `<w:pPr>${look}</w:pPr>`}${box}${line.runs.map((run) => runXml(run, built)).join('')}</w:p>`
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const style = (id: string, name: string, paragraphLook: string, look: string) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${paragraphLook}</w:pPr><w:rPr>${look}</w:rPr></w:style>`
const heading = (level: number, size: number) =>
  style(`Heading${level}`, `heading ${level}`, `<w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/>`, `<w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`)

const STYLE_SHEET =
  `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  heading(1, 36) + heading(2, 30) + heading(3, 26) +
  style('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="999999"/></w:pBdr><w:ind w:left="360"/>', '<w:i/>') +
  style('Code', 'Code', '<w:shd w:val="clear" w:color="auto" w:fill="F0F2F5"/><w:spacing w:after="0"/>', '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/>') +
  '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>'

/** Numbering 1 is the bullets. Each numbered list gets a number of its own, or it would count on from the last one. */
function numbering(lists: number): string {
  const levels = (format: string, text: (level: number) => string) =>
    Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text(i)}"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('')
  const restart = Array.from({ length: 9 }, (_, i) => `<w:lvlOverride w:ilvl="${i}"><w:startOverride w:val="1"/></w:lvlOverride>`).join('')
  const nums = Array.from({ length: lists }, (_, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="2"/>${restart}</w:num>`).join('')
  return `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="1">${levels('bullet', () => '•')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${levels('decimal', (i) => `%${i + 1}.`)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>${nums}</w:numbering>`
}

/* The zip, with its files stored as they are */

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (data: Uint8Array): number => (data.reduce((c, byte) => CRC[(c ^ byte) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0

const bytes = (...parts: [size: 2 | 4, value: number][]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, [size]) => sum + size, 0))
  const view = new DataView(out.buffer)
  let at = 0
  for (const [size, value] of parts) {
    if (size === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    at += size
  }
  return out
}
const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const DATE = 0x21 // 1 January 1980, the first that a zip can say: the same document gives the same file

function zip(files: [name: string, content: string | Uint8Array][]): Uint8Array<ArrayBuffer> {
  const body: Uint8Array[] = []
  const list: Uint8Array[] = []
  let at = 0
  for (const [path, content] of files) {
    const name = new TextEncoder().encode(path)
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content
    // version, flags, method, time, date, checksum, both sizes, lengths of the name and the extra part
    const about: [2 | 4, number][] = [[2, 20], [2, 0], [2, 0], [2, 0], [2, DATE], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]]
    const local = join([bytes([4, 0x04034b50], ...about), name, data])
    list.push(join([bytes([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), name]))
    body.push(local)
    at += local.length
  }
  const directory = join(list)
  return join([...body, directory, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, directory.length], [4, at], [2, 0])])
}

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export function toDocx(runs: Run[]): Uint8Array<ArrayBuffer> {
  const built: Built = { media: [], links: [], lists: 0 }
  const lines = linesOf(runs)
  if (lines.length > 1 && !lines.at(-1)!.runs.length) lines.pop() // only the end of the line above
  const body = lines.map((line) => paragraph(line, built)).join('')
  const document = `${HEAD}<w:document ${W} xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const relation = (id: string, type: string, target: string, mode = '') => `<Relationship Id="${id}" Type="${R}/${type}" Target="${escape(target)}"${mode}/>`
  const relations = (inside: string) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`
  const part = (name: string, type: string) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`
  const kinds = ['png', 'jpeg', 'gif'].map((kind) => `<Default Extension="${kind}" ContentType="image/${kind}"/>`).join('')
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${kinds}${part('document', 'document.main')}${part('styles', 'styles')}${part('numbering', 'numbering')}</Types>`],
    ['_rels/.rels', relations(relation('doc', 'officeDocument', 'word/document.xml'))],
    ['word/document.xml', document],
    ['word/styles.xml', STYLE_SHEET],
    ['word/numbering.xml', numbering(built.lists)],
    ['word/_rels/document.xml.rels', relations(
      relation('styles', 'styles', 'styles.xml') +
      relation('numbering', 'numbering', 'numbering.xml') +
      built.links.map((link, i) => relation(`link${i + 1}`, 'hyperlink', link, ' TargetMode="External"')).join('') +
      built.media.map(({ name }, i) => relation(`pic${i + 1}`, 'image', `media/${name}`)).join(''),
    )],
    ...built.media.map(({ name, data }): [string, Uint8Array] => [`word/media/${name}`, data]),
  ])
}
