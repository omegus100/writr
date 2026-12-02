const test = require('node:test')
const assert = require('node:assert/strict')
const JSZip = require('../core/node_modules/jszip')
const { parseManuscript, buildEpub, readEpub, rtfToHtml, splitChapters } = require('../core')
const { makeDocx, chapterParagraphs, chapterText, makePdf } = require('./fixtures/builders')

const B = String.fromCharCode(92) // a backslash, built in code so RTF escapes survive any tooling

test('DOCX -> chapters on headings, with the date from inside the file', async () => {
    const chapters = [1, 2, 3].map((k) => ({ title: `Chapter ${k}`, paras: chapterText(k, 20) }))
    const bytes = await makeDocx({ paragraphs: [{ text: 'The Long Road', style: 'Heading1' }, ...chapterParagraphs(chapters).map((p) => (p.style ? { ...p, style: 'Heading2' } : p))], modified: '2019-05-06T07:08:09Z' })
    const out = await parseManuscript({ name: 'book.docx', bytes, mtime: Date.parse('2024-01-01') })
    assert.equal(out.format, 'docx')
    assert.equal(out.date, '2019-05-06T07:08:09.000Z')
    assert.equal(out.dateSource, 'docx')
    // the lone H1 title is front matter, the H2s are chapters
    assert.deepEqual(out.chapters.map((c) => c.title), ['The Long Road', 'Chapter 1', 'Chapter 2', 'Chapter 3'])
    assert.equal(out.chapters[0].kind, 'front')
    assert.ok(out.words > 300)
})

test('DOCX -> EPUB: a valid package that reads back with the same chapters', async () => {
    const chapters = [1, 2].map((k) => ({ title: `Chapter ${k}`, paras: chapterText(10 + k, 15) }))
    const bytes = await makeDocx({ paragraphs: [...chapterParagraphs(chapters), { text: 'Bold & <brave>', bold: true }] })
    const parsed = await parseManuscript({ name: 'Draft.docx', bytes })
    const epub = await buildEpub({ title: 'Test Book', author: 'A. Writer', modified: parsed.date, chapters: parsed.chapters, images: parsed.images })

    const zip = await JSZip.loadAsync(epub)
    const names = Object.keys(zip.files)
    assert.equal(names[0], 'mimetype') // must be the first entry, stored uncompressed
    assert.equal(await zip.file('mimetype').async('string'), 'application/epub+zip')
    assert.equal(zip.files.mimetype._data.compression.magic, '\x00\x00') // STORE
    for (const n of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx']) assert.ok(names.includes(n), n)
    const chapterFile = await zip.file('OEBPS/text/c0002.xhtml').async('string')
    assert.match(chapterFile, /Bold &amp; &lt;brave&gt;/)

    const back = await readEpub(epub)
    assert.equal(back.title, 'Test Book')
    assert.deepEqual(back.chapters.map((c) => c.title), ['Chapter 1', 'Chapter 2'])
    assert.equal(back.chapters.reduce((n, c) => n + c.words, 0), parsed.words)

    // same input, same bytes: re-imports produce identical files
    const again = await buildEpub({ title: 'Test Book', author: 'A. Writer', modified: parsed.date, chapters: parsed.chapters, images: parsed.images })
    assert.deepEqual(Buffer.from(again), Buffer.from(epub))
})

test('EPUB input keeps the original and reads chapters from the table of contents', async () => {
    const epub = await buildEpub({ title: 'Kept', modified: '2018-02-03T00:00:00Z', chapters: [{ title: 'Prologue', html: '<p>Fog over the water.</p>' }, { title: 'One', html: '<p>The road went on and on.</p>' }] })
    const out = await parseManuscript({ name: 'kept.epub', bytes: epub })
    assert.equal(out.keepOriginal, true)
    assert.equal(out.date, '2018-02-03T00:00:00.000Z')
    assert.deepEqual(out.chapters.map((c) => c.title), ['Prologue', 'One'])
})

test('RTF: paragraphs, emphasis, Windows-1252 and \\u escapes, skipped groups, dates', () => {
    const rtf = `{${B}rtf1${B}ansi${B}ansicpg1252${B}uc1{${B}fonttbl{${B}f0 Times;}}{${B}colortbl;${B}red0;}{${B}info{${B}title Secret}{${B}revtim${B}yr2020${B}mo3${B}dy4${B}hr5${B}min6}}` +
        `{${B}*${B}generator Hidden;}${B}f0 Hello ${B}b bold${B}b0  and ${B}i it${B}i0 . Caf${B}'e9 ${B}u8212? done${B}par ` +
        `Second ${B}ldblquote q${B}rdblquote  ${B}u-3913?x${B}line next${B}par}`
    const out = rtfToHtml(rtf)
    assert.equal(out.html, '<p>Hello <strong>bold</strong> and <em>it</em>. Café — done</p>\n<p>Second “q” x<br/>next</p>')
    assert.ok(!out.text.includes('Secret') && !out.text.includes('Hidden') && !out.text.includes('Times'))
    assert.equal(out.modified, '2020-03-04T05:06:00.000Z')
})

test('TXT and Markdown: chapters from "Chapter N" lines and # headings', async () => {
    const txt = 'Chapter 1\n\nIt was cold.\n\nPart of me wanted to run.\n\nChapter Two\n\nThe road went on.\n'
    const t = await parseManuscript({ name: 'story.txt', bytes: Buffer.from(txt) })
    assert.deepEqual(t.chapters.map((c) => c.title), ['Chapter 1', 'Chapter Two'])
    const md = '# One\n\nSome *quiet* text.\n\n***\n\nMore.\n\n# Two\n\n**Loud** text.\n'
    const m = await parseManuscript({ name: 'story.md', bytes: Buffer.from(md) })
    assert.deepEqual(m.chapters.map((c) => c.title), ['One', 'Two'])
    assert.match(m.chapters[0].html, /<em>quiet<\/em>/)
    assert.match(m.chapters[0].html, /<hr\/>/)
})

test('PDF stays a PDF; its text gives word count, chapters and the internal date', async () => {
    const pdf = makePdf([['Chapter 1', '', 'The fog rolled in over the harbor.'], ['Chapter 2', '', 'Morning came late and grey.']])
    const out = await parseManuscript({ name: 'draft.pdf', bytes: pdf, mtime: Date.parse('2024-01-01') })
    assert.equal(out.format, 'pdf')
    assert.equal(out.keepOriginal, true)
    assert.equal(out.date, '2020-01-02T03:04:05.000Z')
    assert.equal(out.dateSource, 'pdf')
    assert.match(out.text, /fog rolled in over the harbor/)
    assert.ok(out.words >= 14, `words ${out.words}`)
})

test('an unreadable PDF is a warning, not a failure', async () => {
    const out = await parseManuscript({ name: 'broken.pdf', bytes: Buffer.from('not a pdf'), mtime: Date.parse('2024-01-01') })
    assert.equal(out.keepOriginal, true)
    assert.equal(out.words, 0)
    assert.equal(out.dateSource, 'file')
    assert.match(out.warnings[0], /couldn’t read the PDF text/)
})

test('a file without chapter markers is one chapter named after the file', () => {
    const ch = splitChapters('<p>Just some prose.</p><p>More prose.</p>', { fallbackTitle: 'Notes on fog' })
    assert.equal(ch.length, 1)
    assert.equal(ch[0].title, 'Notes on fog')
})
