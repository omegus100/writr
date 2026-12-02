// Find the sentences in rendered chapter HTML, as DOM Ranges, without changing the DOM: the reader
// keeps its markup, and the current sentence is highlighted with the CSS Custom Highlight API.

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dd, dt, td, th'
const HAS_WORDS = /[\p{L}\p{N}]/u

// Sentence boundaries in a string: [{ start, end }]
function segment(text, lang) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
        return [...new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(text)]
            .map((s) => ({ start: s.index, end: s.index + s.segment.length }))
    }
    // fallback: end at . ! ? … (plus closing quotes) followed by a space
    const out = []
    const re = /[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g
    for (let m; (m = re.exec(text)) && m[0];) out.push({ start: m.index, end: m.index + m[0].length })
    return out
}

// Leaf blocks: paragraphs and headings that don't contain other blocks
function leafBlocks(root) {
    const blocks = [...root.querySelectorAll(BLOCKS)].filter((b) => !b.querySelector(BLOCKS))
    return blocks.length ? blocks : [root]
}

// A DOM position for a character offset within a block's text
function locate(nodes, offset) {
    for (const n of nodes) {
        if (offset <= n.end) return { node: n.node, offset: offset - n.start }
    }
    const last = nodes[nodes.length - 1]
    return { node: last.node, offset: last.node.length }
}

// -> [{ text, range, block }] in reading order
export function buildSentences(root, lang = document.documentElement.lang || 'en') {
    const out = []
    if (!root) return out
    for (const block of leafBlocks(root)) {
        const nodes = []
        let text = ''
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            nodes.push({ node: n, start: text.length, end: text.length + n.length })
            text += n.data
        }
        if (!nodes.length || !HAS_WORDS.test(text)) continue
        for (const { start, end } of segment(text, lang)) {
            const raw = text.slice(start, end)
            if (!HAS_WORDS.test(raw)) continue
            // trim the spaces around the sentence so the highlight hugs the words
            const s = start + (raw.length - raw.trimStart().length)
            const e = end - (raw.length - raw.trimEnd().length)
            const a = locate(nodes, s)
            const b = locate(nodes, e)
            const range = document.createRange()
            range.setStart(a.node, a.offset)
            range.setEnd(b.node, b.offset)
            out.push({ text: text.slice(s, e).replace(/\s+/g, ' '), range, block })
        }
    }
    return out
}

// The sentence under a click, or -1
export function sentenceAt(sentences, x, y) {
    let node
    let offset
    if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y)
        node = p?.offsetNode
        offset = p?.offset
    } else if (document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(x, y)
        node = r?.startContainer
        offset = r?.startOffset
    }
    if (!node) return -1
    const hit = sentences.findIndex((s) => { try { return s.range.isPointInRange(node, offset) } catch { return false } })
    if (hit >= 0) return hit
    // between sentences (on a space): the next one in the same block
    const block = node.nodeType === 1 ? node.closest(BLOCKS) : node.parentElement?.closest(BLOCKS)
    return sentences.findIndex((s) => s.block === block)
}

// ---------- highlighting ----------
const supportsHighlights = () => typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined'
let fallbackBlock = null

export function highlight(sentence) {
    clearHighlight()
    if (!sentence) return
    if (supportsHighlights()) CSS.highlights.set('listen', new Highlight(sentence.range))
    else { fallbackBlock = sentence.block; fallbackBlock.classList.add('listen-speaking') }
    // keep the sentence on screen, with some room above it
    const rect = sentence.range.getBoundingClientRect()
    const margin = window.innerHeight * 0.25
    if (rect.top < 80 || rect.bottom > window.innerHeight - margin) {
        window.scrollTo({ top: window.scrollY + rect.top - window.innerHeight * 0.3, behavior: 'smooth' })
    }
}

export function clearHighlight() {
    if (supportsHighlights()) CSS.highlights.delete('listen')
    fallbackBlock?.classList.remove('listen-speaking')
    fallbackBlock = null
}
