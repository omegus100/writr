// HTML helpers for the simple, flat HTML our converters produce (Mammoth output, RTF/TXT/MD
// conversions, EPUB chapter bodies). Not a general HTML parser: it only needs to find top-level
// blocks, extract text and emit well-formed XHTML for EPUB.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

const escapeHtml = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const NAMED = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
    lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', shy: '­', bull: '•', middot: '·',
}

function decodeEntities(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
            try { return String.fromCodePoint(code) } catch { return m }
        }
        return NAMED[e.toLowerCase()] ?? m
    })
}

const BLOCK_END = /<\/(p|div|h[1-6]|li|tr|blockquote|section|article|header|footer|pre|table|ul|ol|figure|aside)\s*>/gi

// HTML -> plain text with paragraphs separated by blank lines
function htmlToText(html) {
    return decodeEntities(String(html || '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<hr\b[^>]*>/gi, '\n\n')
        .replace(BLOCK_END, '\n\n')
        .replace(/<[^>]+>/g, ''))
        .replace(/­/g, '')
        .split('\n').map((line) => line.replace(/[ \t ]+/g, ' ').trim()).join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

// Split an HTML fragment into its top-level elements: [{ tag, html, text }]. Stray top-level text
// becomes a <p>. Tracks nesting depth with a tag scanner; void elements don't nest.
function splitBlocks(html) {
    const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '')
    const blocks = []
    const tagRe = /<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g
    let depth = 0
    let start = 0
    let tag = null
    let last = 0
    const pushText = (text) => {
        if (text.trim()) blocks.push({ tag: 'p', html: `<p>${text.trim()}</p>`, text: htmlToText(text) })
    }
    for (let m; (m = tagRe.exec(src));) {
        const [whole, closing, rawName, selfClose] = m
        const name = rawName.toLowerCase()
        const isVoid = VOID.has(name) || selfClose === '/'
        if (depth === 0 && !closing) {
            pushText(src.slice(last, m.index))
            if (isVoid) {
                blocks.push({ tag: name, html: whole, text: '' })
                last = m.index + whole.length
                continue
            }
            tag = name
            start = m.index
            depth = 1
            continue
        }
        if (isVoid) continue
        if (closing) {
            depth = Math.max(0, depth - 1)
            if (depth === 0 && tag) {
                const blockHtml = src.slice(start, m.index + whole.length)
                blocks.push({ tag, html: blockHtml, text: htmlToText(blockHtml) })
                tag = null
                last = m.index + whole.length
            }
        } else {
            depth += 1
        }
    }
    if (depth > 0 && tag) {
        const blockHtml = src.slice(start)
        blocks.push({ tag, html: blockHtml, text: htmlToText(blockHtml) })
    } else {
        pushText(src.slice(last))
    }
    return blocks
}

// A scene break written as text ("***", "* * *", "#", "~")
const isSceneBreak = (line) => /^\s*([*#~•·=-]\s*){1,5}$/.test(line) && line.trim().length > 0

// Plain text -> paragraphs. Blank lines separate paragraphs; if the text has none (one paragraph
// per line, common in exported TXT), every line is a paragraph.
function textToHtml(text) {
    const src = String(text || '').replace(/\r\n?/g, '\n').trim()
    if (!src) return ''
    const hasBlankLines = /\n\s*\n/.test(src)
    const paras = hasBlankLines ? src.split(/\n\s*\n/) : src.split('\n')
    return paras
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => (isSceneBreak(p) ? '<hr/>' : `<p>${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`))
        .join('\n')
}

// Make converter HTML safe to drop into an XHTML (EPUB) file: self-close void tags and turn named
// entities XML doesn't know into numeric ones.
function toXhtml(html) {
    return String(html || '')
        .replace(/<(br|hr|img|col|wbr|source|meta|link|input|area|embed|track)\b([^>]*?)\s*\/?>/gi, (m, tag, attrs) => `<${tag.toLowerCase()}${attrs}/>`)
        .replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)([a-z]+);/gi, (m, _x, name) => {
            const ch = NAMED[name.toLowerCase()]
            return ch ? `&#${ch.codePointAt(0)};` : `&amp;${name};`
        })
        .replace(/&(?![a-z]+;|#\d+;|#x[0-9a-f]+;)/gi, '&amp;')
}

module.exports = { escapeHtml, decodeEntities, htmlToText, splitBlocks, textToHtml, toXhtml, isSceneBreak }
