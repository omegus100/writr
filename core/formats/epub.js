// EPUB in and out.
//   readEpub(bytes)   -> { title, author, modified, chapters: [{ title, html, text, words, kind }] }
//   buildEpub(book)   -> Uint8Array of a valid EPUB 3 (with an EPUB 2 NCX for older readers)
const JSZip = require('jszip')
const { parseXml, children, child, descendants, textOf, attr } = require('../lib/xml')
const { htmlToText, escapeHtml, toXhtml } = require('../lib/html')
const { countWords } = require('../lib/text')
const { kindFor } = require('../chapters')

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '')
// Resolve "../text/a.xhtml#x" against a base folder, dropping the fragment
function resolve(base, href) {
    const parts = (base + decodeURIComponent(String(href).split('#')[0])).split('/')
    const out = []
    for (const p of parts) {
        if (p === '..') out.pop()
        else if (p !== '.' && p !== '') out.push(p)
    }
    return out.join('/')
}

const isoOrNull = (v) => {
    const t = v ? Date.parse(v) : NaN
    return Number.isNaN(t) ? null : new Date(t).toISOString()
}

async function readEpub(bytes) {
    const zip = await JSZip.loadAsync(bytes)
    const read = async (name) => {
        const f = zip.file(name)
        return f ? f.async('string') : null
    }
    const container = await read('META-INF/container.xml')
    if (!container) throw new Error('Not an EPUB (no META-INF/container.xml)')
    const opfPath = attr(descendants(parseXml(container), 'rootfile')[0], 'full-path')
    const opfText = opfPath && (await read(opfPath))
    if (!opfText) throw new Error('EPUB package file missing')
    const opf = parseXml(opfText)
    const base = dirOf(opfPath)

    const metadata = descendants(opf, 'metadata')[0]
    const title = textOf(descendants(metadata, 'title')[0]) || null
    const author = textOf(descendants(metadata, 'creator')[0]) || null
    const modifiedMeta = descendants(metadata, 'meta').find((m) => attr(m, 'property') === 'dcterms:modified')
    const modified = isoOrNull(textOf(modifiedMeta)) || isoOrNull(textOf(descendants(metadata, 'date')[0]))

    const manifest = new Map()
    let navPath = null
    let ncxPath = null
    for (const item of descendants(opf, 'item')) {
        const entry = { href: resolve(base, attr(item, 'href')), type: attr(item, 'media-type'), props: attr(item, 'properties') || '' }
        manifest.set(attr(item, 'id'), entry)
        if (/\bnav\b/.test(entry.props)) navPath = entry.href
        if (entry.type === 'application/x-dtbncx+xml') ncxPath = entry.href
    }
    const spineEl = descendants(opf, 'spine')[0]
    if (!ncxPath && attr(spineEl, 'toc')) ncxPath = manifest.get(attr(spineEl, 'toc'))?.href || null

    // Table of contents: file -> first title pointing at it
    const tocTitles = new Map()
    const addToc = (href, label) => { if (href && label && !tocTitles.has(href)) tocTitles.set(href, label) }
    if (navPath) {
        try {
            const nav = parseXml(await read(navPath))
            const tocNav = descendants(nav, 'nav').find((n) => /toc/.test(attr(n, 'type') || '')) || descendants(nav, 'nav')[0]
            for (const a of descendants(tocNav, 'a')) addToc(resolve(dirOf(navPath), attr(a, 'href') || ''), textOf(a))
        } catch { /* fall through to NCX */ }
    }
    if (!tocTitles.size && ncxPath) {
        try {
            const ncx = parseXml(await read(ncxPath))
            for (const point of descendants(ncx, 'navPoint')) {
                addToc(resolve(dirOf(ncxPath), attr(child(point, 'content'), 'src') || ''), textOf(descendants(child(point, 'navLabel'), 'text')[0]))
            }
        } catch { /* no TOC */ }
    }

    const chapters = []
    for (const ref of children(spineEl, 'itemref')) {
        const item = manifest.get(attr(ref, 'idref'))
        if (!item || !/html/.test(item.type || '')) continue
        const raw = await read(item.href)
        if (raw == null) continue
        const body = (/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(raw) || [null, raw])[1]
        const text = htmlToText(body)
        const words = countWords(text)
        if (!words) continue // cover image pages, blank separators
        const heading = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(body)
        const chapterTitle = tocTitles.get(item.href) || (heading && htmlToText(heading[1])) || `Section ${chapters.length + 1}`
        chapters.push({ title: chapterTitle, html: body.trim(), text, words, kind: kindFor(chapterTitle, 'chapter'), href: item.href })
    }
    return { title, author, modified, chapters }
}

// ---------- building ----------

const CSS = `body { font-family: serif; line-height: 1.5; margin: 0 5%; }
h1, h2, h3 { text-align: center; margin: 2em 0 1em; line-height: 1.2; }
p { margin: 0; text-indent: 1.5em; }
h1 + p, h2 + p, h3 + p, hr + p { text-indent: 0; }
hr { border: 0; text-align: center; margin: 1.5em 0; }
hr::after { content: "* * *"; }
img { max-width: 100%; }
`

const xhtmlPage = (title, body, lang) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" type="text/css" href="../style.css"/>
</head>
<body>
${body}
</body>
</html>
`

const MEDIA = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }

// book: { title, author, language, identifier, modified (ISO), chapters: [{ title, html }], images: [{ name, contentType, data }] }
// The output is byte-for-byte stable for the same input (fixed zip dates), so re-imports hash the same.
async function buildEpub(book) {
    const lang = book.language || 'en'
    const title = book.title || 'Untitled'
    const modified = (book.modified ? new Date(book.modified) : new Date(0)).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const id = book.identifier || 'urn:uuid:00000000-0000-4000-8000-000000000000'
    const chapters = (book.chapters || []).filter((c) => c && (c.html || c.title))
    if (!chapters.length) chapters.push({ title, html: `<p></p>` })
    const zipDate = new Date(Date.UTC(1980, 0, 1))
    const zip = new JSZip()
    const add = (name, data, opts = {}) => zip.file(name, data, { date: zipDate, createFolders: false, ...opts })

    add('mimetype', 'application/epub+zip', { compression: 'STORE' })
    add('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`)
    add('OEBPS/style.css', CSS)

    const files = chapters.map((c, k) => ({ ...c, file: `text/c${String(k + 1).padStart(4, '0')}.xhtml`, id: `c${k + 1}` }))
    for (const f of files) {
        const hasHeading = /<h[1-6]\b/i.test(f.html || '')
        const heading = !hasHeading && f.title ? `<h2>${escapeHtml(f.title)}</h2>\n` : ''
        add(`OEBPS/${f.file}`, xhtmlPage(f.title || title, `<section epub:type="${f.kind === 'front' ? 'frontmatter' : f.kind === 'back' ? 'backmatter' : 'chapter'}">\n${heading}${toXhtml(f.html || '')}\n</section>`, lang))
    }
    const images = (book.images || []).map((img, k) => ({ ...img, id: `img${k + 1}`, type: img.contentType || MEDIA[img.name.split('.').pop().toLowerCase()] || 'application/octet-stream' }))
    for (const img of images) add(`OEBPS/images/${img.name}`, img.data, { binary: true })

    const navItems = files.map((f) => `<li><a href="${f.file}">${escapeHtml(f.title || 'Untitled')}</a></li>`).join('\n')
    add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${escapeHtml(title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
${navItems}
</ol></nav>
</body>
</html>
`)
    add('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escapeHtml(id)}"/></head>
<docTitle><text>${escapeHtml(title)}</text></docTitle>
<navMap>
${files.map((f, k) => `<navPoint id="n${k + 1}" playOrder="${k + 1}"><navLabel><text>${escapeHtml(f.title || 'Untitled')}</text></navLabel><content src="${f.file}"/></navPoint>`).join('\n')}
</navMap>
</ncx>
`)
    add('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeHtml(id)}</dc:identifier>
<dc:title>${escapeHtml(title)}</dc:title>
${book.author ? `<dc:creator>${escapeHtml(book.author)}</dc:creator>\n` : ''}<dc:language>${lang}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${files.map((f) => `<item id="${f.id}" href="${f.file}" media-type="application/xhtml+xml"/>`).join('\n')}
${images.map((img) => `<item id="${img.id}" href="images/${escapeHtml(img.name)}" media-type="${img.type}"/>`).join('\n')}
</manifest>
<spine toc="ncx">
${files.map((f) => `<itemref idref="${f.id}"/>`).join('\n')}
</spine>
</package>
`)
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

// One file from inside an EPUB (an image a chapter refers to) -> Uint8Array | null
async function epubEntry(bytes, path) {
    const zip = await JSZip.loadAsync(bytes)
    const file = zip.file(path)
    return file ? file.async('uint8array') : null
}

module.exports = { readEpub, buildEpub, epubEntry, resolve }
