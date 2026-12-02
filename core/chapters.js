// Split a manuscript's HTML into chapters.
//
// 1. Headings: the highest heading level used at least twice marks chapters (a lone <h1> title
//    above many <h2> chapters is front matter, not a chapter).
// 2. No usable headings: short paragraphs like "Chapter 3", "Prologue", "Part Two" mark chapters.
//    Many manuscripts are typed this way, with bold body text instead of heading styles.
// 3. Otherwise the whole file is one chapter, named after the file.
const { splitBlocks, htmlToText, escapeHtml } = require('./lib/html')
const { countWords } = require('./lib/text')

// "Chapter 3", "Chapter Twelve: The Road", "Part II", "Ch. 4", "Prologue", or a bare "17".
// A keyword alone isn't enough ("Part of me wanted to run." is prose), it needs a number after it.
const NUMBER_WORD = '(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)([- ](one|two|three|four|five|six|seven|eight|nine))?'
const CHAPTER_MARKER = new RegExp(
    `^((chapter|ch\\.|part|book|act)\\s+([0-9]{1,3}|[ivxlc]{1,7}|${NUMBER_WORD})\\b.{0,60}|(prologue|epilogue|interlude)\\b.{0,60}|[0-9]{1,3}\\.?)$`, 'i')
const FRONT = /^(title( page)?|copyright|dedication|epigraph|contents|table of contents|foreword|preface|front matter)$/i
const BACK = /^(acknowledge?ments?|about the author|afterword|author'?s note|glossary|appendix.*|back matter|also by .*)$/i

const kindFor = (title, fallback) => (FRONT.test(title) ? 'front' : BACK.test(title) ? 'back' : fallback)

function makeChapter(title, blocks, kind) {
    const html = blocks.map((b) => b.html).join('\n')
    const text = htmlToText(html)
    return { title, html, text, words: countWords(text), kind: kindFor(title, kind) }
}

function splitChapters(html, { fallbackTitle = 'Untitled' } = {}) {
    const blocks = splitBlocks(html)
    if (!blocks.length) return []

    // 1. headings
    const isHeading = (b, level) => b.tag === `h${level}` && b.text.trim()
    let level = 0
    for (let l = 1; l <= 6; l++) {
        if (blocks.filter((b) => isHeading(b, l)).length >= 2) { level = l; break }
    }
    let starts = level ? blocks.map((b, i) => (isHeading(b, level) ? i : -1)).filter((i) => i >= 0) : []

    // 2. "Chapter 3" paragraphs: promote them to <h2> so the EPUB has real headings
    if (!starts.length) {
        const markers = blocks.map((b, i) => (b.tag === 'p' && b.text.length <= 70 && CHAPTER_MARKER.test(b.text.trim()) ? i : -1)).filter((i) => i >= 0)
        if (markers.length >= 2) {
            for (const i of markers) {
                const b = blocks[i]
                blocks[i] = { tag: 'h2', html: `<h2>${escapeHtml(b.text.trim())}</h2>`, text: b.text.trim() }
            }
            starts = markers
        }
    }

    // 3. one chapter
    if (!starts.length) {
        const heading = blocks.find((b) => /^h[1-6]$/.test(b.tag) && b.text.trim())
        return [makeChapter(heading ? heading.text.trim() : fallbackTitle, blocks, 'chapter')]
    }

    const chapters = []
    const front = blocks.slice(0, starts[0])
    if (countWords(front.map((b) => b.text).join(' '))) {
        const heading = front.find((b) => /^h[1-6]$/.test(b.tag) && b.text.trim())
        chapters.push(makeChapter(heading ? heading.text.trim() : 'Front matter', front, 'front'))
    }
    starts.forEach((start, k) => {
        const end = k + 1 < starts.length ? starts[k + 1] : blocks.length
        chapters.push(makeChapter(blocks[start].text.trim(), blocks.slice(start, end), 'chapter'))
    })
    return chapters
}

module.exports = { splitChapters, kindFor }
