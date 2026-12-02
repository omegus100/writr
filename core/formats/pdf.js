// PDF text extraction with pdf.js (the same library the reader will use). PDFs stay PDFs in the
// library; the text is only for word counts and draft comparison, so failures are non-fatal.

let pdfjs
async function load() {
    // pdf.js ships as an ES module; the legacy build runs in Node without a browser
    pdfjs ||= import('pdfjs-dist/legacy/build/pdf.mjs')
    return pdfjs
}

// "D:20200131124500+01'00'" -> ISO
function pdfDate(value) {
    const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/.exec(String(value || ''))
    if (!m) return null
    const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', sign, oh = '00', om = '00'] = m
    let t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
    if (sign === '+' || sign === '-') t -= (sign === '+' ? 1 : -1) * ((+oh * 60) + +om) * 60000
    return Number.isNaN(t) || +y < 1981 ? null : new Date(t).toISOString()
}

// -> { text, pages, title, modified, created }
async function readPdf(bytes) {
    const lib = await load()
    // pdf.js takes ownership of (detaches) the buffer it's given, so hand it a copy
    const data = new Uint8Array(bytes)
    const task = lib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 })
    const doc = await task.promise
    try {
        const pages = []
        for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p)
            const content = await page.getTextContent()
            pages.push(content.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join(''))
            page.cleanup()
        }
        const meta = await doc.getMetadata().catch(() => ({}))
        const info = meta.info || {}
        return {
            text: pages.join('\n\n').replace(/[ \t]+\n/g, '\n').trim(),
            pages: doc.numPages,
            title: info.Title || null,
            modified: pdfDate(info.ModDate),
            created: pdfDate(info.CreationDate),
        }
    } finally {
        await task.destroy() // frees the document and its (fake) worker
    }
}

module.exports = { readPdf, pdfDate }
