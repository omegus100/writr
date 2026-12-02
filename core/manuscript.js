// One manuscript file (any supported format) -> chapters, text, word count and internal date.
//
//   parseManuscript({ name, bytes, mtime }) -> {
//     format, chapters: [{ title, html, text, words, kind }], text, words,
//     date, dateSource ('docx'|'epub'|'pdf'|'rtf'|'file'), images, keepOriginal, warnings
//   }
// keepOriginal: the library stores this file as the manuscript itself (EPUB as-is, PDF as PDF)
// instead of generating an EPUB.
const { docxToHtml, docxProperties } = require('./formats/docx')
const { readEpub } = require('./formats/epub')
const { readPdf } = require('./formats/pdf')
const { txtToHtml, mdToHtml } = require('./formats/text')
const { rtfToHtml } = require('./lib/rtf')
const { splitChapters } = require('./chapters')
const { textToHtml } = require('./lib/html')
const { extname, titleFromName, decodeText, slugify } = require('./lib/text')

const MANUSCRIPT_FORMATS = { '.docx': 'docx', '.epub': 'epub', '.pdf': 'pdf', '.txt': 'txt', '.md': 'md', '.markdown': 'md', '.rtf': 'rtf' }
// Word processor files we recognise but can't read (kept as files, flagged)
const UNSUPPORTED_DOCS = new Set(['.doc', '.odt', '.pages', '.wpd', '.wps', '.docm', '.dotx'])

const formatOf = (name) => MANUSCRIPT_FORMATS[extname(name)] || null

const fileDate = (mtime) => (mtime ? new Date(mtime).toISOString() : null)

function summarize(chapters) {
    const text = chapters.map((c) => c.text).join('\n\n')
    return { text, words: chapters.reduce((n, c) => n + c.words, 0) }
}

async function parseManuscript({ name, bytes, mtime }) {
    const format = formatOf(name)
    const fallbackTitle = titleFromName(name)
    const warnings = []
    let chapters = []
    let images = []
    let date = null
    let dateSource = null
    let keepOriginal = false
    let meta = {}

    switch (format) {
        case 'docx': {
            const props = await docxProperties(bytes)
            const out = await docxToHtml(bytes, { imagePrefix: `${slugify(fallbackTitle, 'img')}-` })
            chapters = splitChapters(out.html, { fallbackTitle })
            images = out.images
            date = props.modified || props.created || null
            dateSource = date ? 'docx' : null
            meta = { title: props.title, author: props.author }
            break
        }
        case 'epub': {
            const book = await readEpub(bytes)
            chapters = book.chapters
            date = book.modified
            dateSource = date ? 'epub' : null
            keepOriginal = true
            meta = { title: book.title, author: book.author }
            break
        }
        case 'pdf': {
            keepOriginal = true
            try {
                const pdf = await readPdf(bytes)
                if (pdf.text) chapters = splitChapters(textToHtml(pdf.text), { fallbackTitle })
                else warnings.push(`${name}: no text layer (scanned PDF?), so no word count or comparison`)
                date = pdf.modified || pdf.created
                dateSource = date ? 'pdf' : null
                meta = { title: pdf.title, pages: pdf.pages }
            } catch (err) {
                warnings.push(`${name}: couldn’t read the PDF text (${err.message})`)
            }
            break
        }
        case 'rtf': {
            const out = rtfToHtml(decodeText(bytes))
            chapters = splitChapters(out.html, { fallbackTitle })
            date = out.modified || out.created
            dateSource = date ? 'rtf' : null
            break
        }
        case 'txt':
            chapters = splitChapters(txtToHtml(decodeText(bytes)), { fallbackTitle })
            break
        case 'md':
            chapters = splitChapters(mdToHtml(decodeText(bytes)), { fallbackTitle })
            break
        default:
            throw new Error(`Unsupported manuscript format: ${name}`)
    }

    if (!date) { date = fileDate(mtime); dateSource = date ? 'file' : null }
    return { format, chapters, ...summarize(chapters), date, dateSource, images, keepOriginal, meta, warnings }
}

module.exports = { parseManuscript, formatOf, MANUSCRIPT_FORMATS, UNSUPPORTED_DOCS }
