// Phase 4: review an import in the browser, and edit projects after import
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { tmpDir, makeBookFolder } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writer-review-')
process.env.SESSION_SECRET = 'test-secret-for-review-tests-only'
const db = require('../server/db')
const app = require('../server/app')
const config = require('../server/config')
const { users } = require('../server/db/repos')
const { hashPassword, signToken } = require('../server/lib/auth')

let server
let base
let token
let ingest

test.before(async () => {
    ingest = tmpDir('writer-review-ingest-')
    await makeBookFolder(ingest)
    await db.init()
    token = signToken(await users.create({ email: 'owner@example.test', passwordHash: await hashPassword('correct horse battery') }))
    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api`
})
test.after(() => { server.close(); db.close() })

const call = async (method, url, body) => {
    const res = await fetch(`${base}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
}
const projectJson = () => JSON.parse(fs.readFileSync(path.join(config.libraryDir, 'the-long-road', 'project.json'), 'utf8'))

test('plan in the browser, change decisions, apply', async () => {
    const { status, body: plan } = await call('POST', '/imports/plan', { source: ingest })
    assert.equal(status, 200)
    const p = plan.projects[0]
    const d = Object.fromEntries(p.drafts.map((x) => [x.title, x]))
    const it = Object.fromEntries(p.items.map((x) => [x.title, x]))
    assert.equal(d['Draft 1 Backup'].action, 'skip')

    const { status: applied, body } = await call('POST', `/imports/${plan.id}/apply`, {
        projects: [{
            key: p.key,
            title: 'The Long Road (series one)',
            status: 'shelved',
            currentDraft: d['Draft 1'].id, // pin an older draft as current
            drafts: {
                [d['Draft 1 Backup'].id]: { action: 'import', title: 'Backup of draft one' },
                [d['Draft 2'].id]: { title: 'Second Draft' },
            },
            items: {
                [it['random stuff'].id]: { category: 'research' },
                [it.Bram.id]: { action: 'skip' },
            },
        }],
    })
    assert.equal(applied, 200, JSON.stringify(body))
    const json = JSON.parse(fs.readFileSync(path.join(config.libraryDir, 'the-long-road-series-one', 'project.json'), 'utf8'))
    assert.equal(json.title, 'The Long Road (series one)')
    assert.equal(json.status, 'shelved')
    assert.equal(json.currentDraft, '01-draft-1')
    assert.equal(json.currentDraftPinned, true)
    assert.deepEqual(json.drafts.map((x) => x.title), ['Draft 1', 'Backup of draft one', 'Second Draft', 'Draft 2 (Rewritten Chapters)'])
    assert.equal(json.drafts[3].baseDraft, json.drafts[2].slug) // the partial still points at its base
    assert.ok(json.items.some((i) => i.category === 'research' && i.title === 'random stuff' && !i.flagged))
    assert.ok(!json.items.some((i) => i.title === 'Bram'))
    // the plan is used up
    assert.equal((await call('POST', `/imports/${plan.id}/apply`, { projects: [] })).status, 404)
})

test('bad edits are refused and change nothing', async () => {
    const { body: plan } = await call('POST', '/imports/plan', { source: ingest, includeSeen: true })
    const p = plan.projects[0]
    const r = await call('POST', `/imports/${plan.id}/apply`, { projects: [{ key: p.key, status: 'abandoned' }] })
    assert.equal(r.status, 400)
    assert.equal((await call('POST', '/imports/plan', { source: path.join(ingest, 'nope') })).status, 400)
    assert.equal((await call('POST', '/imports/plan', { source: config.libraryDir })).status, 400)
})

test('skipped files are remembered, but can be offered again', async () => {
    const quiet = (await call('POST', '/imports/plan', { source: ingest })).body.projects[0]
    assert.equal(quiet.drafts.length, 0) // Backup.scriv was seen and skipped last time
    const again = (await call('POST', '/imports/plan', { source: ingest, includeSeen: true })).body.projects[0]
    assert.deepEqual(again.drafts.map((x) => x.title), ['Backup'])
    // Bram (skipped in review) is offered again too
    assert.ok(again.items.some((i) => i.title === 'Bram'))
})

test('after import: status, title, pin/unpin the current draft, rename and annotate drafts', async () => {
    const slug = 'the-long-road-series-one'
    let r = await call('PATCH', `/projects/${slug}`, { status: 'writing', collections: ['Road books', ' Road books '] })
    assert.equal(r.status, 200)
    assert.equal(r.body.project.status, 'writing')
    assert.deepEqual(r.body.project.collections, ['Road books'])
    assert.equal((await call('PATCH', `/projects/${slug}`, { status: 'lost' })).status, 400)
    assert.equal((await call('PATCH', `/projects/${slug}`, { title: '   ' })).status, 400)

    r = await call('PUT', `/projects/${slug}/current-draft`, { draft: null }) // unpin: newest full draft
    assert.equal(r.body.currentDraft.slug, '03-second-draft')
    assert.equal(r.body.project.currentDraftPinned, false)
    r = await call('PUT', `/projects/${slug}/current-draft`, { draft: '02-backup-of-draft-one' })
    assert.equal(r.body.currentDraft.slug, '02-backup-of-draft-one')
    assert.equal((await call('PUT', `/projects/${slug}/current-draft`, { draft: 'nope' })).status, 404)

    r = await call('PATCH', `/projects/${slug}/drafts/01-draft-1`, { title: 'Draft 1 (Camp NaNoWriMo)', note: 'Just getting the words down.' })
    assert.equal(r.status, 200)
    const first = r.body.drafts.find((x) => x.slug === '01-draft-1')
    assert.equal(first.title, 'Draft 1 (Camp NaNoWriMo)')
    assert.equal(first.note, 'Just getting the words down.')
    // files never move: the folder keeps its name, and project.json mirrors the change
    assert.ok(fs.existsSync(path.join(config.libraryDir, slug, 'drafts', '01-draft-1', 'manuscript.epub')))
    const json = JSON.parse(fs.readFileSync(path.join(config.libraryDir, slug, 'project.json'), 'utf8'))
    assert.equal(json.drafts[0].title, 'Draft 1 (Camp NaNoWriMo)')
    assert.equal(json.drafts[0].note, 'Just getting the words down.')
    assert.equal(json.currentDraft, '02-backup-of-draft-one')
})
