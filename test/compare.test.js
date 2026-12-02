// Draft comparison, including the real-world case from the spec:
//   Backup.scriv, Draft 1, Draft 1 Backup, Draft 2, Draft 2 (Rewritten Chapters)
const test = require('node:test')
const assert = require('node:assert/strict')
const { analyzeProject, compileRules, compareDrafts } = require('../core')
const { scanSource } = require('../server/import/scan')
const { makeBookFolder, chapterText, revise, tmpDir } = require('./fixtures/builders')

test('real case: backups are duplicates, drafts in date order, rewritten chapters are a partial of Draft 2', async () => {
    const dir = tmpDir()
    await makeBookFolder(dir)
    const [project] = await scanSource(dir)
    const { plan } = await analyzeProject({ key: project.key, title: project.title, files: project.files, compiled: compileRules() })

    const d = Object.fromEntries(plan.drafts.map((x) => [x.title, x]))
    assert.deepEqual(plan.drafts.map((x) => x.title), ['Draft 1', 'Draft 1 Backup', 'Draft 2', 'Draft 2 (Rewritten Chapters)', 'Backup'])

    assert.equal(d['Draft 1 Backup'].action, 'skip')
    assert.match(d['Draft 1 Backup'].suggestion, /Identical to “Draft 1”/)
    assert.equal(d.Backup.format, 'scrivener3')
    assert.equal(d.Backup.action, 'skip')
    assert.match(d.Backup.suggestion, /Backup of “Draft 1”/)

    assert.equal(d['Draft 1'].action, 'import')
    assert.equal(d['Draft 2'].action, 'import')
    assert.equal(d['Draft 2'].kind, 'full')
    assert.equal(d['Draft 2'].changes.changed.length, 4)

    const partial = d['Draft 2 (Rewritten Chapters)']
    assert.equal(partial.kind, 'partial')
    assert.equal(partial.baseDraft, d['Draft 2'].id)
    assert.deepEqual(partial.changes.changed.map((c) => c.title), ['Chapter 2', 'Chapter 3'])

    assert.deepEqual(plan.drafts.filter((x) => x.action === 'import').map((x) => [x.position, x.slug]), [
        [1, '01-draft-1'], [2, '02-draft-2'], [3, '03-draft-2-rewritten-chapters'],
    ])
    assert.equal(plan.currentDraft, d['Draft 2'].id) // newest full draft, not the partial
    assert.ok(plan.warnings.some((w) => /share the modified time/.test(w))) // the backup copy's identical timestamps

    const items = Object.fromEntries(plan.items.map((i) => [i.title, i]))
    assert.equal(items.Mara.category, 'characters')
    assert.equal(items['harbor-map'].category, 'research')
    assert.equal(items['random stuff'].flagged, true)
})

test('similarity and chapter changes', () => {
    const base = [1, 2, 3].map((k) => ({ title: `Chapter ${k}`, text: chapterText(k, 80).join('\n\n') }))
    const light = base.map((c, k) => ({ ...c, text: k === 1 ? revise(c.text.split('\n\n'), 0.3, 9).join('\n\n') : c.text }))
    const added = [...light, { title: 'Chapter 4', text: chapterText(44, 80).join('\n\n') }]
    const r = compareDrafts([
        { id: 'a', title: 'v1', words: 3000, date: '2020-01-01', contentHash: 'h1', chapters: base },
        { id: 'b', title: 'v2', words: 4000, date: '2021-01-01', contentHash: 'h2', chapters: added },
    ])
    const b = r.get('b')
    assert.equal(b.closestId, 'a')
    assert.ok(b.similarity > 50 && b.similarity < 95, `similarity ${b.similarity}`)
    assert.equal(b.chapterChanges.same, 2)
    assert.deepEqual(b.chapterChanges.changed.map((c) => c.title), ['Chapter 2'])
    assert.deepEqual(b.chapterChanges.added, ['Chapter 4'])
    assert.equal(b.action, 'import')
})

test('an older near-identical copy is suggested as a skip, an unrelated draft is not', () => {
    const text = chapterText(5, 200).join('\n\n')
    const r = compareDrafts([
        { id: 'old', title: 'Book', words: 2000, date: '2020-01-01', contentHash: 'x', chapters: [{ title: 'All', text }] },
        { id: 'new', title: 'Book (2)', words: 2000, date: '2020-02-01', contentHash: 'y', chapters: [{ title: 'All', text: `${text} One more line at the end.` }] },
        { id: 'other', title: 'Another book', words: 2000, date: '2020-03-01', contentHash: 'z', chapters: [{ title: 'All', text: chapterText(77, 200).join('\n\n') }] },
    ])
    assert.equal(r.get('old').action, 'skip')
    assert.equal(r.get('new').action, 'import')
    assert.equal(r.get('other').action, 'import')
    assert.ok(r.get('other').similarity < 20)
})
