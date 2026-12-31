// Markdown from a file, as HTML that only web/clipboard.ts reads. It knows the marks that core/export.ts writes and
// their usual variants. Everything else stays as words: HTML in the file is escaped, apart from <u>, <sup> and <sub>.
const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function inline(source: string): string {
  const kept: string[] = []
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  let text = source
    .replaceAll('\u0000', '')
    .replace(/`([^`]+)`/g, (_, code: string) => keep(`<code>${escape(code)}</code>`))
    .replace(/\\([\\`*_{}[\]<>()#+.!~|-])/g, (_, c: string) => keep(escape(c)))
    .replace(/<\/?(?:u|sup|sub)>/g, (tag) => keep(tag))
    .replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (_, image: string, label: string, to: string) =>
      image ? keep(`<img src="${escape(to)}" alt="${escape(label)}">`) : `${keep(`<a href="${escape(to)}">`)}${label}${keep('</a>')}`,
    )
  text = escape(text)
    .replace(/(\*\*|__)(?=\S)(.*?\S)\1/g, '<strong>$2</strong>')
    .replace(/~~(?=\S)(.*?\S)~~/g, '<s>$1</s>')
    .replace(/\*(?=\S)(.*?\S)\*/g, '<em>$1</em>')
    .replace(/(?<![\p{L}\p{N}])_(?=\S)(.*?\S)_(?![\p{L}\p{N}])/gu, '<em>$1</em>')
  // A kept part may hold another one, such as code inside a link.
  const back = (part: string): string => part.replace(/\u0000(\d+)\u0000/g, (_, i: string) => back(kept[Number(i)]!))
  return back(text)
}

const ITEM = /^( *)([-*+]|\d+[.)]) +(?:\[([ xX])\] +)?(.*)$/

export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let html = ''
  let paragraph: string[] = []
  const open: string[] = [] // the lists we are inside, outermost first
  const closeTo = (depth: number) => {
    while (open.length > depth) html += `</li></${open.pop()}>`
  }
  const end = () => {
    if (paragraph.length) html += `<p>${inline(paragraph.join(' '))}</p>`
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const item = ITEM.exec(line)
    const heading = /^(#{1,6}) +(.*)$/.exec(line)
    if (/^```/.test(line)) {
      end()
      closeTo(0)
      const code: string[] = []
      while (++i < lines.length && !/^```/.test(lines[i]!)) code.push(lines[i]!)
      html += `<pre>${escape(code.join('\n'))}</pre>`
    } else if (/^ *([-*_])( *\1){2,} *$/.test(line)) {
      end()
      closeTo(0)
      html += '<hr>'
    } else if (item) {
      end()
      const [, pad = '', mark = '', box, words = ''] = item
      const list = /\d/.test(mark) ? 'ol' : 'ul'
      const depth = Math.min(open.length + 1, Math.floor(pad.length / 2) + 1)
      closeTo(depth)
      if (open.length === depth && open.at(-1) !== list) closeTo(depth - 1)
      if (open.length === depth) html += '</li>'
      else html += `<${open[open.push(list) - 1]}>`
      const check = box === undefined ? '' : `<input type="checkbox"${box === ' ' ? '' : ' checked'}>`
      html += `<li>${check}${inline(words)}`
    } else if (heading) {
      end()
      closeTo(0)
      html += `<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`
    } else if (/^>/.test(line)) {
      end()
      closeTo(0)
      html += `<blockquote>${inline(line.replace(/^> ?/, ''))}</blockquote>`
    } else if (!line.trim()) {
      end()
      closeTo(0)
    } else {
      closeTo(0)
      paragraph.push(line.trim())
    }
  }
  end()
  closeTo(0)
  return html
}
