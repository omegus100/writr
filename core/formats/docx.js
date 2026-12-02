// DOCX -> HTML (Mammoth) plus the dates Word stores inside the file (docProps/core.xml).
const mammoth = require('mammoth')
const JSZip = require('jszip')
const { parseXml, descendants, textOf } = require('../lib/xml')

// Mammoth takes a Node Buffer in Node and an ArrayBuffer in a browser/WebView
const mammothInput = (bytes) => (typeof Buffer !== 'undefined'
    ? { buffer: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) }
    : { arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/bmp': 'bmp' }

// -> { html, images: [{ name, contentType, data }] }. Images become files for the EPUB, referenced
// as ../images/<name> (chapters live in OEBPS/text/).
async function docxToHtml(bytes, { imagePrefix = 'img' } = {}) {
    const images = []
    const result = await mammoth.convertToHtml(mammothInput(bytes), {
        convertImage: mammoth.images.imgElement(async (image) => {
            const data = new Uint8Array(await image.read())
            const ext = EXT[image.contentType] || 'bin'
            const name = `${imagePrefix}${images.length + 1}.${ext}`
            images.push({ name, contentType: image.contentType, data })
            return { src: `../images/${name}` }
        }),
        // Common manuscript styles that should read as headings
        styleMap: [
            "p[style-name='Title'] => h1:fresh",
            "p[style-name='Chapter Title'] => h2:fresh",
            "p[style-name='Chapter Heading'] => h2:fresh",
            "p[style-name='Chapter'] => h2:fresh",
        ],
    })
    return { html: result.value, images }
}

// docProps/core.xml -> { modified, created, title, author } (ISO strings or null)
async function docxProperties(bytes) {
    try {
        const zip = await JSZip.loadAsync(bytes)
        const file = zip.file('docProps/core.xml')
        if (!file) return {}
        const doc = parseXml(await file.async('string'))
        const pick = (name) => textOf(descendants(doc, name)[0]) || null
        const iso = (v) => {
            const t = v && Date.parse(v)
            // Word writes 1601-01-01 or 1900 placeholders when it has no date
            return t && new Date(t).getUTCFullYear() > 1980 ? new Date(t).toISOString() : null
        }
        return { modified: iso(pick('modified')), created: iso(pick('created')), title: pick('title'), author: pick('creator') }
    } catch {
        return {}
    }
}

module.exports = { docxToHtml, docxProperties }
