// TXT and Markdown -> HTML. Markdown support is deliberately small: headings, paragraphs,
// emphasis, scene breaks and block quotes, which is what manuscripts written in MD use.
const { textToHtml, escapeHtml, isSceneBreak } = require('../lib/html')

const txtToHtml = (text) => textToHtml(text)

function inline(s) {
    return escapeHtml(s)
        .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (m, a, b) => `<strong>${a || b}</strong>`)
        .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)|(^|[^_\w])_(?!\s)(.+?)_(?!\w)/g, (m, p1, a, p2, b) => `${p1 ?? p2 ?? ''}<em>${a || b}</em>`)
}

function mdToHtml(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n')
    const out = []
    let para = []
    let quote = []
    const flush = () => {
        if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`)
        if (quote.length) out.push(`<blockquote><p>${inline(quote.join(' '))}</p></blockquote>`)
        para = []
        quote = []
    }
    // YAML front matter isn't prose
    let i = 0
    if (lines[0] === '---') {
        const end = lines.indexOf('---', 1)
        if (end > 0) i = end + 1
    }
    for (; i < lines.length; i++) {
        const line = lines[i]
        const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
        if (h) { flush(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue }
        if (!line.trim()) { flush(); continue }
        if (isSceneBreak(line)) { flush(); out.push('<hr/>'); continue }
        if (/^\s*>/.test(line)) { if (para.length) flush(); quote.push(line.replace(/^\s*>\s?/, '')); continue }
        if (quote.length) flush()
        para.push(line.trim())
    }
    flush()
    return out.join('\n')
}

module.exports = { txtToHtml, mdToHtml }
