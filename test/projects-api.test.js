// The read-only library API used by the web UI
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { tmpDir, makeBookFolder, makeScrivener, chapterText, makePdf } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writer-api-')
process.env.SESSION_SECRET = 'test-secret-for-api-tests-only'
const db = require('../server/db')
const app = require('../server/app')
const { users } = require('../server/db/repos')
const { hashPassword, signToken } = require('../server/lib/auth')
const { planImport, applyImport } = require('../server/import')

// paragraphs -> short lines, as a real PDF lays text out
const lines = (paras) => paras.join(' ').match(/(\S+\s*){1,10}/g)

let server
let base
let token

test.before(async () => {
    const ingest = tmpDir('writer-api-ingest-')
    await makeBookFolder(ingest)
    makeScrivener(ingest, {
        name: 'Harrowgate',
        chapters: [{ title: 'Chapter One', scenes: [{ title: 'Arrival', paras: chapterText(5, 30), synopsis: 'She arrives.', notes: 'Taller gate.' }] }],
        extra: [{ title: 'Characters', docs: [{ title: 'Mara Vell', paras: ['Courier. <script>alert(1)</script> Keeps letters.'] }] }],
    })
    fs.mkdirSync(path.join(ingest, 'Fog Book', 'Draft 1'), { recursive: true })
    fs.writeFileSync(path.join(ingest, 'Fog Book', 'Draft 1', 'Fog Book.pdf'), makePdf([['Chapter 1', ...lines(chapterText(7, 30))], ['Chapter 2', ...lines(chapterText(8, 30))]]))
    await applyImport(await planImport({ source: ingest }))

    const user = await users.create({ email: 'owner@example.test', passwordHash: await hashPassword('correct horse battery') })
    token = signToken(user)
    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api/projects`
})
test.after(() => { server.close(); db.close() })

const get = async (url, auth = true) => {
    const res = await fetch(url.startsWith('http') ? url : `${base}${url}`, { headers: auth ? { Authorization: `Bearer ${token}` } : {} })
    const body = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text()
    return { status: res.status, body, res }
}

test('everything needs the owner', async () => {
    assert.equal((await get('', false)).status, 401)
    assert.equal((await get('/the-long-road', false)).status, 401)
})

test('home shelf: every project with its current draft and last-written date', async () => {
    const { body } = await get('')
    const byTitle = Object.fromEntries(body.projects.map((p) => [p.title, p]))
    assert.deepEqual(Object.keys(byTitle).sort(), ['Fog Book', 'Harrowgate', 'The Long Road'])
    const book = byTitle['The Long Road']
    assert.equal(book.status, 'writing')
    assert.equal(book.currentDraft.slug, '02-draft-2')
    assert.equal(book.draftCount, 3)
    assert.equal(book.lastEdited.slice(0, 10), '2021-02-01') // the newest date inside a draft, not the import time
    assert.equal(book.itemCounts.characters, 2)
    assert.equal(byTitle['Fog Book'].currentDraft.reader, 'pdf')
})

test('project page: current draft with chapters, all drafts, items by category', async () => {
    const { body } = await get('/the-long-road')
    assert.equal(body.currentDraft.slug, '02-draft-2')
    assert.deepEqual(body.currentDraft.documents.map((d) => d.title), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'])
    assert.deepEqual(body.drafts.map((d) => [d.slug, d.kind]), [['01-draft-1', 'full'], ['02-draft-2', 'full'], ['03-draft-2-rewritten-chapters', 'partial']])
    assert.deepEqual(body.items.characters.map((i) => i.title), ['Bram', 'Mara'])
    assert.ok('world' in body.items && Array.isArray(body.items.world))
    assert.equal((await get('/no-such-book')).status, 404)
})

test('Scrivener documents keep synopses and notes', async () => {
    const { body } = await get('/harrowgate')
    const arrival = body.currentDraft.documents.find((d) => d.title === 'Arrival')
    assert.equal(arrival.synopsis, 'She arrives.')
    assert.equal(arrival.notes, 'Taller gate.')
    assert.equal(arrival.depth, 1)
})

test('reader: EPUB chapters as clean HTML; PDF drafts give their file URL', async () => {
    const { body } = await get('/the-long-road/drafts/02-draft-2/chapters')
    assert.equal(body.format, 'epub')
    assert.deepEqual(body.chapters.map((c) => c.title), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4'])
    assert.match(body.chapters[0].html, /<p>/)
    assert.ok(body.chapters[0].words > 100)

    const fog = (await get('/fog-book')).body
    const pdf = await get(`/fog-book/drafts/${fog.currentDraft.slug}/chapters`)
    assert.equal(pdf.body.format, 'pdf')
    const file = await get(`http://127.0.0.1:${server.address().port}${pdf.body.url}?token=${token}`, false)
    assert.equal(file.status, 200)
    assert.equal(file.res.headers.get('content-type'), 'application/pdf')
})

test('compare two drafts: similarity and chapter changes', async () => {
    const { body } = await get('/the-long-road/compare?a=02-draft-2&b=01-draft-1')
    assert.ok(body.similarity > 40 && body.similarity < 90, `similarity ${body.similarity}`)
    assert.equal(body.changes.changed.length, 4)
    assert.equal(body.a.title, 'Draft 2')
})

test('items: text items come back as sanitized HTML', async () => {
    const { body: project } = await get('/harrowgate')
    const mara = project.items.characters[0]
    const { body } = await get(`/harrowgate/items/${mara.id}`)
    assert.equal(body.kind, 'text')
    assert.match(body.html, /Courier\./)
    assert.doesNotMatch(body.html, /<script/i)
    const { body: book } = await get('/the-long-road')
    const md = book.items.characters.find((i) => i.title === 'Bram')
    assert.match((await get(`/the-long-road/items/${md.id}`)).body.html, /<h1>Bram<\/h1>/)
})

test('files: served from inside the project only, token in the URL works, HTML is never raw', async () => {
    const port = server.address().port
    const ok = await get(`http://127.0.0.1:${port}/api/projects/the-long-road/files/characters/Mara.txt?token=${token}`, false)
    assert.equal(ok.status, 200)
    assert.match(ok.body, /courier/i)
    assert.equal((await get('/the-long-road/files/..%2F..%2Flibrary.db')).status, 404)
    assert.equal((await get(`http://127.0.0.1:${port}/api/projects/the-long-road/files/characters/Mara.txt`, false)).status, 401)
    // the token in the URL only works for file paths, not the JSON API
    assert.equal((await get(`http://127.0.0.1:${port}/api/projects?token=${token}`, false)).status, 401)
    const { body: project } = await get('/harrowgate')
    const page = await get(`/harrowgate/files/${project.items.characters[0].path}`)
    assert.doesNotMatch(page.body, /<script/i)
    assert.match(page.res.headers.get('content-security-policy'), /default-src 'none'/)
})
