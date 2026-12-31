// The document as a web page, as Markdown or as plain text. Words and names come from other people, so all of it is escaped.
import { FONTS, linesOf, PICTURE, readPicture, readTextFormat, type Line, type LineFormat, type Run, type TextFormat } from './format.ts'

const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function htmlOfRun({ text, attributes }: Run): string {
  if (text.includes(PICTURE)) {
    const picture = readPicture(attributes)
    const image = picture ? `<img src="${picture.src}" alt="${escape(picture.alt)}" style="width:${picture.width}%">` : ''
    return escape(text).replaceAll(PICTURE, image)
  }
  const f = readTextFormat(attributes)
  const style = [
    f.font && `font-family:${FONTS[f.font].css}`,
    f.size && `font-size:${f.size}px`,
    f.color && `color:${f.color}`,
    f.highlight && `background-color:${f.highlight}`,
  ].filter(Boolean)
  let html = escape(text)
  if (style.length) html = `<span style="${escape(style.join(';'))}">${html}</span>`
  const wrap = (on: unknown, tag: string) => (on ? `<${tag}>${html}</${tag}>` : html)
  html = wrap(f.mono, 'code')
  html = wrap(f.script === 'super', 'sup')
  html = wrap(f.script === 'sub', 'sub')
  html = wrap(f.strike, 's')
  html = wrap(f.underline, 'u')
  html = wrap(f.italic, 'em')
  html = wrap(f.bold, 'strong')
  return f.link ? `<a href="${escape(f.link)}">${html}</a>` : html
}

const LISTS: Record<string, string> = { bullet: 'ul', number: 'ol', check: 'ul' }
const TAGS: Record<string, string> = { h1: 'h1', h2: 'h2', h3: 'h3', quote: 'blockquote', code: 'pre' }

export function toHtml(runs: Run[]): string {
  let html = ''
  const open: string[] = [] // the lists we are inside, outermost first
  const closeTo = (depth: number) => {
    while (open.length > depth) html += `</${open.pop()}>`
  }
  const lines = linesOf(runs)
  if (lines.length > 1 && !lines.at(-1)!.runs.length) lines.pop() // only the end of the line above
  lines.forEach((line, i) => {
    const { format } = line
    const inside = line.runs.map(htmlOfRun).join('')
    const list = LISTS[format.block ?? '']
    if (list) {
      const depth = (format.indent ?? 0) + 1
      closeTo(depth)
      if (open.length === depth && open.at(-1) !== list) closeTo(depth - 1)
      while (open.length < depth) html += `<${open[open.push(list) - 1]}>`
      const box = format.block === 'check' ? `<input type="checkbox" disabled${format.done ? ' checked' : ''}> ` : ''
      html += `<li${styleOf(format, true)}>${box}${inside}</li>`
      return
    }
    closeTo(0)
    if (format.block === 'divider') html += '<hr>'
    else if (format.block === 'code') {
      const same = (other: Line | undefined) => other?.format.block === 'code'
      html += `${same(lines[i - 1]) ? '\n' : '<pre>'}${inside}${same(lines[i + 1]) ? '' : '</pre>'}`
    } else {
      const tag = TAGS[format.block ?? ''] ?? 'p'
      html += `<${tag}${styleOf(format, false)}>${inside || '<br>'}</${tag}>`
    }
  })
  closeTo(0)
  return html
}

function styleOf({ align, indent }: LineFormat, inList: boolean): string {
  const style = [align && `text-align:${align}`, indent && !inList && `margin-left:${indent * 2}em`].filter(Boolean)
  return style.length ? ` style="${style.join(';')}"` : ''
}

/** A complete page, for saving as a file or printing. */
export function toPage(runs: Run[], title: string): string {
  const css =
    'body{max-width:44rem;margin:2rem auto;padding:0 1rem;font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}' +
    'p,ul,ol{margin:0 0 .6em}pre{background:#f0f2f5;padding:.8em;white-space:pre-wrap}img{max-width:100%}' +
    'blockquote{margin:0 0 .6em;padding-left:1em;border-left:3px solid #999}@page{margin:18mm}'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${css}</style></head><body>${toHtml(runs)}</body></html>`
}

function markdownOfRun({ text, attributes }: Run, plain: boolean): string {
  if (text.includes(PICTURE)) {
    const picture = readPicture(attributes)
    const alt = picture?.alt.replace(/[[\]\n]/g, ' ')
    return text.replaceAll(PICTURE, picture ? `![${alt}](${picture.src})` : '')
  }
  if (plain) return text
  const f: TextFormat = readTextFormat(attributes)
  // Marks must touch the words, so spaces at the ends stay outside them.
  const [, before = '', words = '', after = ''] = /^(\s*)([^]*?)(\s*)$/.exec(text) ?? []
  if (!words) return text
  let md = f.mono ? `\`${words}\`` : words.replace(/[\\`*_[\]<>#~]/g, '\\$&')
  if (f.script) md = f.script === 'super' ? `<sup>${md}</sup>` : `<sub>${md}</sub>`
  if (f.underline) md = `<u>${md}</u>`
  if (f.strike) md = `~~${md}~~`
  if (f.italic) md = `*${md}*`
  if (f.bold) md = `**${md}**`
  if (f.link) md = `[${md}](${f.link.replace(/[()]/g, encodeURIComponent)})`
  return before + md + after
}

const MARKS: Record<string, string> = { h1: '# ', h2: '## ', h3: '### ', quote: '> ' }

export function toMarkdown(runs: Run[]): string {
  const lines = linesOf(runs)
  let md = ''
  lines.forEach((line, i) => {
    const { block, indent = 0, done } = line.format
    const inside = line.runs.map((run) => markdownOfRun(run, block === 'code')).join('')
    const pad = '   '.repeat(indent)
    const isCode = (other: Line | undefined) => other?.format.block === 'code'
    const isList = (other: Line | undefined) => !!LISTS[other?.format.block ?? '']
    if (block === 'code') md += `${isCode(lines[i - 1]) ? '' : '```\n'}${inside}\n${isCode(lines[i + 1]) ? '' : '```\n\n'}`
    else if (isList(line)) {
      const mark = block === 'number' ? `${line.number}.` : block === 'check' ? `- [${done ? 'x' : ' '}]` : '-'
      md += `${pad}${mark} ${inside}\n${isList(lines[i + 1]) ? '' : '\n'}`
    } else if (block === 'divider') md += '---\n\n'
    else if (inside) md += `${MARKS[block ?? ''] ?? ''}${inside}\n\n`
  })
  return `${md.trimEnd()}\n`
}

/** The words alone. Lists keep their marks, or their items would run into the text around them. */
export function toPlainText(runs: Run[]): string {
  const text = linesOf(runs).map((line) => {
    const { block, indent = 0, done } = line.format
    if (block === 'divider') return '---'
    const words = line.runs.map(({ text: run, attributes }) => {
      if (!run.includes(PICTURE)) return run
      const picture = readPicture(attributes)
      return run.replaceAll(PICTURE, picture ? `[Picture${picture.alt ? `: ${picture.alt}` : ''}]` : '')
    }).join('')
    const mark = block === 'bullet' ? '- ' : block === 'number' ? `${line.number}. ` : block === 'check' ? `[${done ? 'x' : ' '}] ` : ''
    return `${'   '.repeat(indent)}${mark}${words}`
  })
  return `${text.join('\n').trimEnd()}\n`
}
