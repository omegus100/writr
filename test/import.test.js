// End to end: plan, --apply, re-import, originals untouched, Scrivener rows, project.json.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { tmpDir, makeBookFolder, makeScrivener, makeDocx, chapterParagraphs, chapterText, revise } = require('./fixtures/builders')

// Server config reads DATA_DIR once, at first require
const dataDir = tmpDir('writer-data-')
process.env.DATA_DIR = dataDir
const db = require('../server/db')
const { planImport, applyImport } = require('../server/import')
const { formatPlan } = require('../server/import/report')
const config = require('../server/config')

const ingest = tmpDir('writer-ingest-')
let book

// Every file under a folder with its hash and modified time (to prove nothing changed)
function fingerprint(dir) {
    const out = {}
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name)
            if (e.isDirectory()) walk(p)
            else out[path.relative(dir, p)] = `${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}:${fs.statSync(p).mtimeMs}`
        }
    }
    walk(dir)
    return out
}

const count = async (table) => Number((await db.get(`SELECT COUNT(*) n FROM ${table}`)).n)
const counts = async () => Object.fromEntries(await Promise.all(['projects', 'drafts', 'documents', 'items', 'snapshots', 'file_hashes'].map(async (t) => [t, await count(t)])))

test.before(async () => {
    ;({ book } = await makeBookFolder(ingest))
    makeScrivener(ingest, {
        name: 'Harrowgate',
        chapters: [{ title: 'Chapter One', scenes: [
            { title: 'The Arrival', paras: chapterText(1, 12), synopsis: 'Mara reaches the city.', notes: 'Make the gate taller.', label: true,
                snapshots: [{ date: '2021-03-01 08:00:00 +0000', title: 'Before rewrite', paras: ['An older opening.'] }] },
            { title: 'The Market', paras: chapterText(2, 12), synopsis: 'She sells the map.' },
        ] }],
        extra: [
            { title: 'Characters', docs: [{ title: 'Mara Vell', paras: ['Courier.'] }] },
            { title: 'Trash', type: 'TrashFolder', docs: [{ title: 'Old Opening', paras: ['It was a dark and stormy night.'] }] },
        ],
    })
    fs.writeFileSync(path.join(ingest, 'Loose Novel.txt'), `Chapter 1\n\n${chapterText(9, 30).join('\n\n')}\n\nChapter 2\n\n${chapterText(10, 30).join('\n\n')}\n`)
})

test.after(() => db.close())

test('dry run prints a plan and writes nothing', async () => {
    const result = await planImport({ source: ingest })
    const text = formatPlan(result)
    assert.match(text, /Dry run/)
    assert.match(text, /━━ The Long Road/)
    assert.match(text, /━━ Harrowgate/)
    assert.match(text, /━━ Loose Novel/)
    assert.match(text, /partial of “Draft 2”/)
    assert.equal(fs.existsSync(config.libraryDir), false)
    assert.equal(fs.existsSync(path.join(dataDir, 'library.db')), false)
    // the loose TXT has no draft clue: it's picked as the main manuscript
    const loose = result.projects.find((p) => p.plan.title === 'Loose Novel').plan
    assert.equal(loose.drafts.length, 1)
    assert.equal(loose.drafts[0].chapters, 2)
})

test('--apply writes library folders, rows and project.json; originals untouched; second run adds nothing', async () => {
    const before = fingerprint(ingest)
    await applyImport(await planImport({ source: ingest }))
    assert.deepEqual(fingerprint(ingest), before, 'ingest files changed')

    const lib = config.libraryDir
    const p = path.join(lib, 'the-long-road')
    for (const rel of ['project.json', 'drafts/01-draft-1/manuscript.epub', 'drafts/01-draft-1/source/Draft 1/Chapter 1.docx',
        'drafts/02-draft-2/source/Draft 2/The Long Road v2.docx', 'drafts/03-draft-2-rewritten-chapters/manuscript.epub',
        'characters/Mara.txt', 'research/harbor-map.png', 'misc/random stuff.xyz', 'outlines', 'world', 'ideas']) {
        assert.ok(fs.existsSync(path.join(p, rel)), rel)
    }
    // copies keep the original's bytes and date
    const orig = path.join(book, 'Draft 1', 'Chapter 1.docx')
    const copy = path.join(p, 'drafts/01-draft-1/source/Draft 1/Chapter 1.docx')
    assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(orig))
    assert.equal(Math.round(fs.statSync(copy).mtimeMs / 1000), Math.round(fs.statSync(orig).mtimeMs / 1000))

    const json = JSON.parse(fs.readFileSync(path.join(p, 'project.json'), 'utf8'))
    assert.equal(json.title, 'The Long Road')
    assert.equal(json.status, 'writing')
    assert.equal(json.currentDraft, '02-draft-2')
    assert.deepEqual(json.drafts.map((d) => [d.slug, d.kind, d.baseDraft]), [
        ['01-draft-1', 'full', null], ['02-draft-2', 'full', null], ['03-draft-2-rewritten-chapters', 'partial', '02-draft-2'],
    ])
    assert.equal(json.drafts[0].documents.length, 4)
    assert.ok(fs.readFileSync(path.join(p, json.drafts[0].documents[0].text), 'utf8').length > 100)
    assert.ok(json.files.length >= 10)

    const first = await counts()
    assert.equal(first.projects, 3)
    const runs = await db.all('SELECT status FROM import_runs')
    assert.deepEqual(runs.map((r) => r.status), ['applied'])

    // second run: nothing new
    const libBefore = fingerprint(lib)
    const again = await planImport({ source: ingest })
    assert.ok(again.projects.every((x) => !x.plan.drafts.some((d) => d.action === 'import') && !x.plan.items.some((i) => i.action === 'import')))
    // skipped copies (Backup.scriv, Draft 1 Backup) were remembered too: not even offered again
    assert.deepEqual(again.projects.map((x) => x.plan.drafts.length), [0, 0, 0])
    const out = await applyImport(again)
    assert.ok(out.outcomes.every((o) => o.changed === false))
    assert.deepEqual(await counts(), first)
    assert.deepEqual(fingerprint(lib), libBefore)
})

test('Scrivener 3 project imports with binder order, synopses, notes, metadata and snapshots', async () => {
    const project = await db.get("SELECT * FROM projects WHERE source_key = 'Harrowgate.scriv'")
    assert.equal(project.title, 'Harrowgate')
    const [draft] = await db.all('SELECT * FROM drafts WHERE project_id = ?', [project.id])
    assert.equal(draft.source_format, 'scrivener3')
    const docs = await db.all('SELECT * FROM documents WHERE draft_id = ? ORDER BY position', [draft.id])
    assert.deepEqual(docs.map((d) => [d.title, Number(d.depth), d.kind]), [['Chapter One', 0, 'chapter'], ['The Arrival', 1, 'scene'], ['The Market', 1, 'scene']])
    assert.equal(docs[1].synopsis, 'Mara reaches the city.')
    assert.equal(docs[1].notes, 'Make the gate taller.')
    assert.deepEqual(JSON.parse(docs[1].meta).keywords, ['market'])
    const snaps = await db.all('SELECT * FROM snapshots WHERE document_id = ?', [docs[1].id])
    assert.equal(snaps.length, 1)
    assert.equal(snaps[0].title, 'Before rewrite')
    assert.equal(fs.readFileSync(path.join(config.libraryDir, project.slug, snaps[0].text_path), 'utf8').trim(), 'An older opening.')

    const items = await db.all('SELECT category, title, flagged, path FROM items WHERE project_id = ? ORDER BY category', [project.id])
    assert.deepEqual(items.map((i) => [i.category, i.title, Number(i.flagged)]), [
        ['characters', 'Mara Vell', 0], ['ideas', 'Old Opening', 1], ['outlines', 'Harrowgate outline', 0],
    ])
    const outline = fs.readFileSync(path.join(config.libraryDir, project.slug, items[2].path), 'utf8')
    assert.match(outline, /The Arrival<\/strong> — Mara reaches the city\./)
    assert.ok(fs.existsSync(path.join(config.libraryDir, project.slug, 'drafts', draft.slug, 'source', 'Harrowgate.scriv', 'Harrowgate.scrivx')))
})

test('re-import adds only new material: a new v3 becomes the next draft and the current one', async () => {
    const d2 = [1, 2, 3, 4].map((k) => ({ title: `Chapter ${k}`, paras: revise(chapterText(100 + k), 0.2, 200 + k - 1) }))
    const v3 = d2.map((c, k) => ({ ...c, paras: revise(c.paras, 0.15, 400 + k) }))
    fs.writeFileSync(path.join(book, 'The Long Road v3.docx'), await makeDocx({ paragraphs: chapterParagraphs(v3), modified: '2022-01-01T00:00:00Z' }))
    fs.writeFileSync(path.join(book, 'Characters', 'Elena.txt'), 'Elena\n\nThe harbor master.\n')

    const before = await counts()
    const result = await planImport({ source: ingest })
    const plan = result.projects.find((p) => p.plan.title === 'The Long Road').plan
    const added = plan.drafts.filter((d) => d.action === 'import')
    assert.deepEqual(added.map((d) => [d.title, d.position, d.slug]), [['The Long Road v3', 4, '04-the-long-road-v3']])
    assert.equal(added[0].closest.title, 'Draft 2') // compared against drafts already in the library
    assert.deepEqual(plan.items.filter((i) => i.action === 'import').map((i) => i.title), ['Elena'])

    await applyImport(result)
    const after = await counts()
    assert.equal(after.projects, before.projects)
    assert.equal(after.drafts, before.drafts + 1)
    assert.equal(after.items, before.items + 1)
    const json = JSON.parse(fs.readFileSync(path.join(config.libraryDir, 'the-long-road', 'project.json'), 'utf8'))
    assert.equal(json.currentDraft, '04-the-long-road-v3')
    assert.ok(fs.existsSync(path.join(config.libraryDir, 'the-long-road', 'drafts', '04-the-long-road-v3', 'manuscript.epub')))
})

test('a failed project leaves nothing behind', async () => {
    const bad = tmpDir('writer-bad-')
    const proj = path.join(bad, 'Broken Book')
    fs.mkdirSync(path.join(proj, 'Draft 1'), { recursive: true })
    fs.writeFileSync(path.join(proj, 'Draft 1', 'book.txt'), `Chapter 1\n\n${chapterText(70, 40).join('\n\n')}\n\nChapter 2\n\n${chapterText(71, 40).join('\n\n')}\n`)
    const result = await planImport({ source: bad })
    // sabotage: the source file disappears between planning and applying
    fs.rmSync(path.join(proj, 'Draft 1', 'book.txt'))
    const before = await counts()
    await assert.rejects(applyImport(result))
    assert.deepEqual(await counts(), before)
    assert.equal(fs.existsSync(path.join(config.libraryDir, 'broken-book')), false)
    const last = await db.get('SELECT status FROM import_runs ORDER BY started_at DESC LIMIT 1')
    assert.equal(last.status, 'failed')
})
