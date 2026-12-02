// Synthetic test material: DOCX files, Scrivener 3 projects and a whole ingest folder shaped like a
// real book's history. Everything is generated from a seeded random generator, so it's identical on
// every run and contains no real manuscript text.
const fs = require('fs')
const path = require('path')
const os = require('os')
const JSZip = require('../../core/node_modules/jszip')

// ---------- deterministic prose ----------

function rng(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const VOCAB = ('the a old young quiet river road lantern market harbor stone wind rain morning night city gate tower bridge ' +
    'mara bram elena tobin captain merchant guard stranger walked watched carried whispered remembered followed waited ' +
    'opened closed broke found lost kept under over across beside toward silver iron bitter bright cold warm narrow ' +
    'distant hidden ancient small heavy letter map coin blade boat cart horse door window wall field forest hill ' +
    'and but because when while after before again never always slowly quickly softly suddenly almost nearly').split(' ')

function sentence(rand) {
    const len = 6 + Math.floor(rand() * 10)
    const w = Array.from({ length: len }, () => VOCAB[Math.floor(rand() * VOCAB.length)])
    w[0] = w[0][0].toUpperCase() + w[0].slice(1)
    return `${w.join(' ')}.`
}

// A chapter: paragraphs of sentences
function chapterText(seed, sentences = 120) {
    const rand = rng(seed)
    const paras = []
    let current = []
    for (let i = 0; i < sentences; i++) {
        current.push(sentence(rand))
        if (current.length >= 4 + Math.floor(rand() * 4)) { paras.push(current.join(' ')); current = [] }
    }
    if (current.length) paras.push(current.join(' '))
    return paras
}

// Rewrite a share of a chapter's sentences (a revision)
function revise(paras, share, seed) {
    const rand = rng(seed)
    return paras.map((p) => p.split(/(?<=\.)\s+/).map((s) => (rand() < share ? sentence(rand) : s)).join(' '))
}

// ---------- DOCX ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// paragraphs: [{ text, style: 'Heading1' | 'Heading2' | undefined, bold }]
async function makeDocx({ paragraphs, modified = '2020-01-01T00:00:00Z', created, title = 'Synthetic' }) {
    const zip = new JSZip()
    const date = new Date(Date.UTC(2000, 0, 1))
    const add = (name, data) => zip.file(name, data, { date })
    add('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`)
    add('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`)
    add('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`)
    add('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
</w:styles>`)
    const body = paragraphs.map((p) => {
        const pPr = p.style ? `<w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>` : ''
        const rPr = p.bold ? '<w:rPr><w:b/></w:rPr>' : p.italic ? '<w:rPr><w:i/></w:rPr>' : ''
        return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`
    }).join('\n')
    add('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
${body}
</w:body></w:document>`)
    add('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(title)}</dc:title><dc:creator>Test Author</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${created || modified}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${modified}</dcterms:modified>
</cp:coreProperties>`)
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// chapters: [{ title, paras }] -> DOCX paragraphs with Heading 1 chapter titles
const chapterParagraphs = (chapters) => chapters.flatMap((c) => [{ text: c.title, style: 'Heading1' }, ...c.paras.map((t) => ({ text: t }))])

// ---------- RTF / Scrivener ----------

// Plain text -> RTF; non-ASCII as \uN? escapes, the way Scrivener writes them
function toRtf(paras) {
    const encode = (s) => s.replace(/[\\{}]/g, (c) => `\\${c}`).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0)}?`)
    return `{\\rtf1\\ansi\\ansicpg1252\\uc1{\\fonttbl{\\f0 Times New Roman;}}\\f0\\fs24 ${paras.map((p) => `${encode(p)}\\par\n`).join('')}}`
}

// Write a Scrivener 3 project.
// chapters: [{ title, scenes: [{ title, paras, synopsis, notes, snapshots: [{ date, paras }] }] }]
// extra: [{ title, type: 'ResearchFolder'|'TrashFolder'|'Folder', docs: [{ title, paras }] }]
function makeScrivener(dir, { name = 'Novel', chapters, extra = [], modified = '2021-05-01 10:00:00 +0000' }) {
    const root = path.join(dir, `${name}.scriv`)
    let n = 0
    const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
    const write = (rel, data) => {
        const file = path.join(root, ...rel.split('/'))
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, data)
    }
    const item = (type, title, children, attrs = '') => `<BinderItem UUID="${children.uuid}" Type="${type}" Created="2020-01-01 09:00:00 +0000" Modified="${children.modified || modified}"${attrs}>
<Title>${esc(title)}</Title>${children.meta || ''}${children.inner ? `\n<Children>\n${children.inner}\n</Children>` : ''}
</BinderItem>`
    const doc = (d) => {
        const id = uuid()
        if (d.paras) write(`Files/Data/${id}/content.rtf`, toRtf(d.paras))
        if (d.synopsis) write(`Files/Data/${id}/synopsis.txt`, d.synopsis)
        if (d.notes) write(`Files/Data/${id}/notes.rtf`, toRtf([d.notes]))
        if (d.snapshots?.length) {
            const entries = d.snapshots.map((s, k) => {
                const file = `${s.date.replace(/[: ]/g, '-').replace('+', '')}-${k}.rtf`
                write(`Snapshots/${id}.snapshots/${file}`, toRtf(s.paras))
                return `<Snapshot Date="${s.date}"><Title>${esc(s.title || 'Untitled')}</Title><File>${file}</File></Snapshot>`
            })
            write(`Snapshots/${id}.snapshots/index.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<SnapshotIndexes Version="1.0" BinderUUID="${id}">\n${entries.join('\n')}\n</SnapshotIndexes>`)
        }
        const meta = d.label ? '<MetaData><LabelID>1</LabelID><StatusID>2</StatusID><IncludeInCompile>Yes</IncludeInCompile></MetaData><Keywords><KeywordID>0</KeywordID></Keywords>' : ''
        return item('Text', d.title, { uuid: id, meta })
    }
    const draftId = uuid()
    const chapterXml = chapters.map((c) => {
        const id = uuid()
        return item('Folder', c.title, { uuid: id, inner: c.scenes.map(doc).join('\n') })
    }).join('\n')
    const extraXml = extra.map((f) => {
        const id = uuid()
        return item(f.type || 'Folder', f.title, { uuid: id, inner: f.docs.map(doc).join('\n') })
    }).join('\n')
    write(`${name}.scrivx`, `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Template="NO" Version="2.0" Identifier="TEST-PROJECT" Creator="SCRWIN-3.1.5.1" Device="TEST" Modified="${modified}">
<Binder>
${item('DraftFolder', 'Manuscript', { uuid: draftId, inner: chapterXml })}
${extraXml}
</Binder>
<LabelSettings><Title>Label</Title><Labels><Label ID="-1">No Label</Label><Label ID="1" Color="0.5 0.5 0.5">Mara POV</Label></Labels></LabelSettings>
<StatusSettings><Title>Status</Title><StatusItems><Status ID="-1">No Status</Status><Status ID="2">First Draft</Status></StatusItems></StatusSettings>
<Keywords><Keyword ID="0"><Title>market</Title><Color>0.1 0.2 0.3</Color></Keyword></Keywords>
</ScrivenerProject>
`)
    return root
}

// ---------- the real-world case ----------
// One book folder with: Backup.scriv, Draft 1 (chapter files), Draft 1 Backup (a copy),
// Draft 2 (one revised file), Draft 2 (Rewritten Chapters) (two chapters rewritten again),
// plus characters, research and a stray file.
async function makeBookFolder(dir, name = 'The Long Road') {
    const book = path.join(dir, name)
    const d1 = [1, 2, 3, 4].map((k) => ({ title: `Chapter ${k}`, paras: chapterText(100 + k) }))
    const d2 = d1.map((c, k) => ({ title: c.title, paras: revise(c.paras, 0.2, 200 + k) }))
    const rewritten = [d2[1], d2[2]].map((c, k) => ({ title: c.title, paras: revise(c.paras, 0.4, 300 + k) }))

    const put = (rel, data, mtime) => {
        const file = path.join(book, ...rel.split('/'))
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, data)
        if (mtime) fs.utimesSync(file, mtime, mtime)
    }
    for (const [k, c] of d1.entries()) {
        const bytes = await makeDocx({ paragraphs: chapterParagraphs([c]), modified: `2019-03-0${k + 1}T10:00:00Z` })
        put(`Draft 1/Chapter ${k + 1}.docx`, bytes, new Date('2019-03-10T10:00:00Z'))
        put(`Draft 1 Backup/Chapter ${k + 1}.docx`, bytes, new Date('2022-06-01T12:00:00Z'))
    }
    put('Draft 2/The Long Road v2.docx', await makeDocx({ paragraphs: chapterParagraphs(d2), modified: '2020-08-15T10:00:00Z' }))
    put('Draft 2 (Rewritten Chapters)/Rewritten.docx', await makeDocx({ paragraphs: chapterParagraphs(rewritten), modified: '2021-02-01T10:00:00Z' }))
    put('Characters/Mara.txt', 'Mara Vell\n\nA courier from the harbor city. Keeps every letter she carries.\n')
    put('Characters/Bram.md', '# Bram\n\nThe captain of the night watch.\n')
    put('Research/harbor-map.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
    put('Research/Medieval markets.url', '[InternetShortcut]\nURL=https://example.com/markets\n')
    put('random stuff.xyz', 'unclassifiable')
    makeScrivener(book, {
        name: 'Backup',
        chapters: d1.map((c) => ({ title: c.title, scenes: [{ title: `${c.title} scene`, paras: c.paras }] })),
    })
    return { book, d1, d2, rewritten }
}

// ---------- PDF ----------
// A minimal one-font PDF: one page per entry in `pages` (each an array of lines), with an Info dictionary
function makePdf(pages, { modDate = 'D:20200102030405Z', title = 'Synthetic PDF' } = {}) {
    const escPdf = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`)
    const objects = []
    const add = (body) => { objects.push(body); return objects.length }
    const catalog = add(null)
    const pagesObj = add(null)
    const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    const kids = pages.map((lines) => {
        const stream = `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${escPdf(l)}) Tj T*`).join(' ')} ET`
        const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
        return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`)
    })
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
    const info = add(`<< /Title (${escPdf(title)}) /ModDate (${modDate}) >>`)
    let out = '%PDF-1.4\n'
    const offsets = objects.map((body, i) => {
        const at = Buffer.byteLength(out)
        out += `${i + 1} 0 obj\n${body}\nendobj\n`
        return at
    })
    const xref = Buffer.byteLength(out)
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    return Buffer.from(out, 'latin1')
}

const tmpDir = (prefix = 'writer-test-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix))

module.exports = { rng, chapterText, revise, makeDocx, chapterParagraphs, toRtf, makeScrivener, makeBookFolder, makePdf, tmpDir }
