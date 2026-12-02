const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { parseScrivener, compileRules } = require('../core')
const { walk } = require('../server/import/scan')
const { makeScrivener, chapterText, tmpDir } = require('./fixtures/builders')
const JSZip = require('../core/node_modules/jszip')

const compiled = compileRules()

// A .scriv folder on disk -> the { path, read, mtime } list core expects
function scrivFiles(root) {
    return walk(root).map((f) => ({ ...f, read: async () => new Uint8Array(fs.readFileSync(f.abs)) }))
}

function scriv3() {
    const dir = tmpDir()
    const root = makeScrivener(dir, {
        name: 'Harrowgate',
        chapters: [
            {
                title: 'Chapter One',
                scenes: [
                    { title: 'The Arrival', paras: chapterText(1, 8), synopsis: 'Mara reaches the city.', notes: 'Make the gate taller.', label: true,
                        snapshots: [{ date: '2021-03-01 08:00:00 +0000', title: 'Before rewrite', paras: ['An older opening.'] }, { date: '2021-04-01 08:00:00 +0000', title: 'Second pass', paras: ['A newer opening.'] }] },
                    { title: 'The Market', paras: chapterText(2, 8), synopsis: 'She sells the map.' },
                ],
            },
            { title: 'Chapter Two', scenes: [{ title: 'Night Watch', paras: chapterText(3, 8) }] },
        ],
        extra: [
            { title: 'Research', type: 'ResearchFolder', docs: [{ title: 'Medieval Markets', paras: ['Stalls opened at dawn.'] }] },
            { title: 'Characters', docs: [{ title: 'Mara Vell', paras: ['Courier. Keeps every letter.'], synopsis: 'Protagonist' }] },
            { title: 'Places', docs: [{ title: 'Harrowgate', paras: ['A walled harbor city.'] }] },
            { title: 'Trash', type: 'TrashFolder', docs: [{ title: 'Old Opening', paras: ['It was a dark and stormy night.'] }] },
            { title: 'Odds and Ends', docs: [{ title: 'Loose page', paras: ['Something.'] }] },
        ],
    })
    return root
}

test('Scrivener 3: binder order, chapters and scenes, synopses, notes, metadata, snapshots', async () => {
    const out = await parseScrivener({ files: scrivFiles(scriv3()), compiled })
    assert.equal(out.version, 3)
    const docs = out.draft.documents
    assert.deepEqual(docs.map((d) => [d.title, d.depth, d.kind]), [
        ['Chapter One', 0, 'chapter'], ['The Arrival', 1, 'scene'], ['The Market', 1, 'scene'],
        ['Chapter Two', 0, 'chapter'], ['Night Watch', 1, 'scene'],
    ])
    const arrival = docs[1]
    assert.equal(arrival.synopsis, 'Mara reaches the city.')
    assert.equal(arrival.notes, 'Make the gate taller.')
    assert.deepEqual(arrival.meta.keywords, ['market'])
    assert.equal(arrival.meta.label, 'Mara POV')
    assert.equal(arrival.meta.status, 'First Draft')
    assert.equal(arrival.meta.includeInCompile, true)
    assert.deepEqual(arrival.snapshots.map((s) => [s.date, s.title, s.text]), [
        ['2021-03-01T08:00:00.000Z', 'Before rewrite', 'An older opening.'],
        ['2021-04-01T08:00:00.000Z', 'Second pass', 'A newer opening.'],
    ])
    assert.ok(arrival.words > 50)
    assert.equal(out.draft.date, '2021-05-01T10:00:00.000Z')
})

test('Scrivener 3: other binder folders map to categories; Trash is flagged ideas', async () => {
    const out = await parseScrivener({ files: scrivFiles(scriv3()), compiled })
    const byTitle = Object.fromEntries(out.sections.map((s) => [s.title, s]))
    assert.equal(byTitle.Research.category, 'research')
    assert.equal(byTitle.Characters.category, 'characters')
    assert.equal(byTitle.Places.category, 'world')
    assert.equal(byTitle.Trash.category, 'ideas')
    assert.equal(byTitle.Trash.flagged, true)
    assert.equal(byTitle['Odds and Ends'].category, 'misc')
    assert.equal(byTitle.Characters.entries[0].title, 'Mara Vell')
    assert.equal(byTitle.Characters.entries[0].synopsis, 'Protagonist')
})

test('Scrivener 2: numbered documents, synopsis, notes, Windows-1252 text', async () => {
    const root = path.join(__dirname, 'fixtures', 'scrivener2', 'Old Novel.scriv')
    const out = await parseScrivener({ files: scrivFiles(root), compiled })
    assert.equal(out.version, 2)
    const [opening, letter] = out.draft.documents
    assert.equal(opening.title, 'Opening')
    assert.equal(opening.synopsis, 'The keeper counts ships before the fog.')
    assert.equal(opening.notes, 'Check the tide tables for March.')
    assert.match(opening.text, /ships — all eleven of them — before/)
    assert.match(opening.html, /<em>Café Marine<\/em>/)
    assert.match(letter.html, /<strong>It was her mother's handwriting\.<\/strong>/)
    assert.equal(out.draft.date, '2015-06-10T23:30:00.000Z')
    assert.equal(out.sections[0].category, 'research')
    assert.equal(out.sections[0].entries[0].title, 'Lighthouses')
})

// The Scrivener 2 fixture as an in-memory file list, optionally changed
function v2Files({ drop = [], add = [] } = {}) {
    const root = path.join(__dirname, 'fixtures', 'scrivener2', 'Old Novel.scriv')
    return [...scrivFiles(root).filter((f) => !drop.some((re) => re.test(f.path))), ...add]
}

test('a missing .scrivx is restored from Scrivener’s zipped binder backup', async () => {
    const root = path.join(__dirname, 'fixtures', 'scrivener2', 'Old Novel.scriv')
    const zip = new JSZip()
    zip.file('Old Novel.scrivx', fs.readFileSync(path.join(root, 'project.scrivx')))
    const backup = await zip.generateAsync({ type: 'uint8array' })
    const files = v2Files({ drop: [/\.scrivx$/], add: [{ path: 'Files/binder.backup', mtime: 0, read: async () => backup }] })
    const out = await parseScrivener({ files, compiled })
    assert.deepEqual(out.draft.documents.map((d) => d.title), ['Opening', 'The Letter'])
    assert.match(out.warnings.join('\n'), /restored it from Scrivener’s own backup copy \(Files\/binder\.backup\)/)
})

test('with no binder at all, documents are read in file-number order, untitled, with a warning', async () => {
    const out = await parseScrivener({ files: v2Files({ drop: [/\.scrivx$/] }), compiled })
    assert.equal(out.version, 2)
    assert.deepEqual(out.draft.documents.map((d) => d.title), ['Document 3', 'Document 4', 'Document 7'])
    assert.equal(out.draft.documents[0].synopsis, 'The keeper counts ships before the fog.')
    assert.match(out.warnings.join('\n'), /incomplete copy/)
})

test('a Scrivener folder with no binder and no text is reported, not crashed on', async () => {
    const out = await parseScrivener({ files: [{ path: 'Settings/ui.ini', read: async () => new Uint8Array() }], compiled })
    assert.equal(out.draft, null)
    assert.match(out.warnings[0], /nothing to import/)
})

test('a Scrivener binder without its text is kept as a flagged outline, not a draft', async () => {
    const { analyzeProject } = require('../core')
    const files = v2Files({ drop: [/^Files\/Docs\//] }).map((f) => ({ ...f, path: `Book 2/${f.path}`, hash: f.path }))
    const { plan } = await analyzeProject({ key: 'Series', title: 'Series', files, compiled })
    assert.equal(plan.drafts.length, 0)
    const outline = plan.items.find((i) => i.category === 'outlines')
    assert.equal(outline.title, 'Book 2 outline')
    assert.equal(outline.flagged, true)
    assert.match(plan.warnings.join('\n'), /only its chapter list is imported/)
})
