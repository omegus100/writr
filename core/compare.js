// Compare a project's drafts: duplicates, backups, similarity, partial revisions, changed chapters.
//
// Similarity uses 3-word shingles (every run of three consecutive words, hashed). Two texts'
// similarity is the Jaccard overlap of their shingle sets. It's fast on full novels, insensitive
// to formatting, and drops sharply when sentences are rewritten — which is what "how different is
// this draft" means to a writer. Partial revisions are found by containment instead: how much of a
// small draft's text also appears in a big one, chapter by chapter.
//
//   compareDrafts(drafts) -> Map(id -> result)
//   drafts: [{ id, title, words, date, contentHash, chapters: [{ title, text }], existing }]
//   result: { closestId, similarity, identicalTo, partialOf, chapterChanges, suggestion, action, kind }
const { words: toWords, naturalCompare } = require('./lib/text')
const { fnv1a } = require('./lib/hash')

const K = 3

function shingles(text) {
    const w = toWords(text)
    const set = new Set()
    if (w.length < K) { if (w.length) set.add(fnv1a(w.join(' '))); return set }
    for (let i = 0; i + K <= w.length; i++) set.add(fnv1a(`${w[i]} ${w[i + 1]} ${w[i + 2]}`))
    return set
}

function overlap(a, b) {
    let n = 0
    const [small, big] = a.size <= b.size ? [a, b] : [b, a]
    for (const x of small) if (big.has(x)) n++
    return n
}
const jaccard = (a, b) => (a.size + b.size ? overlap(a, b) / (a.size + b.size - overlap(a, b)) : 1)
const containment = (a, b) => (a.size ? overlap(a, b) / a.size : 0) // share of a found in b

const BACKUP = /\b(backup|back up|bak|copy|old|autosave|archive|duplicate)\b/i
const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const pct = (x) => Math.round(x * 100)

const SAME = 0.95 // chapter is unchanged
const RELATED = 0.25 // chapter is a revision of the other (3-gram containment)
const BACKUP_SIMILAR = 0.85
const NEAR_COPY = 0.95
const MIN_DRAFT_WORDS = 200
const RELATED_DRAFT = 0.1 // below this similarity (and 20% containment) drafts aren't versions of each other
const PARTIAL_WORDS = 0.6 // a partial has under 60% of the base draft's words...
const PARTIAL_MATCH = 0.6 // ...and at least 60% of its chapters match the base's chapters

// Chapter-level changes of `a` relative to `b`
function chapterChanges(a, b) {
    const used = new Set()
    const rows = a.chapters.map((ch) => {
        let best = -1
        let bestScore = 0
        b.chapters.forEach((other, j) => {
            const score = jaccard(ch.set, other.set)
            if (score > bestScore) { bestScore = score; best = j }
        })
        const titleTwin = b.chapters.findIndex((o) => normTitle(o.title) && normTitle(o.title) === normTitle(ch.title))
        if (bestScore < RELATED && titleTwin >= 0) { best = titleTwin; bestScore = jaccard(ch.set, b.chapters[titleTwin].set) }
        const related = bestScore >= RELATED || (best >= 0 && best === titleTwin)
        if (related) used.add(best)
        return {
            title: ch.title,
            status: !related ? 'new' : bestScore >= SAME ? 'same' : 'changed',
            similarity: pct(bestScore),
            matches: related ? b.chapters[best].title : null,
        }
    })
    const removed = b.chapters.filter((_, j) => !used.has(j)).map((c) => c.title)
    return {
        same: rows.filter((r) => r.status === 'same').length,
        changed: rows.filter((r) => r.status === 'changed').map((r) => ({ title: r.title, similarity: r.similarity, matches: r.matches })),
        added: rows.filter((r) => r.status === 'new').map((r) => r.title),
        removed,
    }
}

// Share of a's chapters that closely match some chapter of b (by text, or by title + some text)
function chapterMatchRatio(a, b) {
    if (!a.chapters.length) return { ratio: 0, mean: 0 }
    let matched = 0
    let total = 0
    for (const ch of a.chapters) {
        let best = 0
        for (const o of b.chapters) best = Math.max(best, containment(ch.set, o.set))
        const titled = b.chapters.some((o) => normTitle(o.title) && normTitle(o.title) === normTitle(ch.title))
        if (best >= RELATED || (titled && best >= RELATED / 2)) matched++
        total += best
    }
    return { ratio: matched / a.chapters.length, mean: total / a.chapters.length }
}

function compareDrafts(input) {
    const drafts = input.map((d) => ({
        ...d,
        set: shingles(d.chapters.map((c) => c.text).join('\n')),
        chapters: d.chapters.filter((c) => c.text && c.text.trim()).map((c) => ({ title: c.title, set: shingles(c.text) })),
    }))
    const byDate = (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || naturalCompare(a.title, b.title)
    drafts.sort(byDate)
    const results = new Map(drafts.map((d) => [d.id, { kind: 'full', action: d.existing ? 'existing' : 'import', identicalTo: null, partialOf: null, closestId: null, similarity: null, chapterChanges: null, suggestion: null }]))

    // 1. Identical text: keep one per group (an already-imported draft, else a non-backup name, else the earliest)
    const groups = new Map()
    for (const d of drafts) {
        if (!d.contentHash || !d.words) continue
        if (!groups.has(d.contentHash)) groups.set(d.contentHash, [])
        groups.get(d.contentHash).push(d)
    }
    for (const group of groups.values()) {
        if (group.length < 2) continue
        const keep = group.find((d) => d.existing) || group.find((d) => !BACKUP.test(d.title)) || group[0]
        for (const d of group) {
            if (d === keep || d.existing) continue
            Object.assign(results.get(d.id), { identicalTo: keep.id, closestId: keep.id, similarity: 100, action: 'skip', suggestion: `Identical to “${keep.title}”: skip as a duplicate` })
        }
    }
    const live = drafts.filter((d) => !results.get(d.id).identicalTo)

    // 2. Closest other draft by similarity
    const sim = new Map()
    const simOf = (a, b) => {
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
        if (!sim.has(key)) sim.set(key, jaccard(a.set, b.set))
        return sim.get(key)
    }
    for (const d of live) {
        let best = null
        let bestScore = -1
        for (const o of live) {
            if (o === d) continue
            const s = simOf(d, o)
            if (s > bestScore) { bestScore = s; best = o }
        }
        if (best) Object.assign(results.get(d.id), { closestId: best.id, similarity: pct(bestScore) })
    }

    // 3. Partial revisions: a much shorter draft whose chapters match a full draft's chapters.
    //    Base = the best-matching full draft; on a near tie, the latest one dated before the partial.
    for (const d of live) {
        if (d.existing && d.kind !== 'partial') continue
        const candidates = live
            .filter((o) => o !== d && o.words && d.words < o.words * PARTIAL_WORDS)
            .map((o) => ({ o, ...chapterMatchRatio(d, o) }))
            .filter((c) => c.ratio >= PARTIAL_MATCH)
        if (!candidates.length) continue
        const top = Math.max(...candidates.map((c) => c.mean))
        const close = candidates.filter((c) => c.mean >= top * 0.9)
        const earlier = close.filter((c) => byDate(c.o, d) <= 0)
        const base = (earlier.length ? earlier : close).sort((a, b) => byDate(b.o, a.o))[0].o
        const r = results.get(d.id)
        // for a partial, "similarity" is how much of its text is also in the base draft
        Object.assign(r, { kind: 'partial', partialOf: base.id, closestId: base.id, similarity: pct(containment(d.set, base.set)) })
        // Nothing in it that the base doesn't already have: an excerpt or incomplete copy, not a revision
        if (!d.existing && r.similarity >= 95) {
            Object.assign(r, { action: 'skip', suggestion: `All of its text is already in “${base.title}” (${r.similarity}%): an excerpt or incomplete copy` })
        }
    }

    // 4. Copies: drafts with (nearly) the same text form a group, and the group keeps one.
    //    Linked when similarity >= NEAR_COPY, or >= BACKUP_SIMILAR when one is named like a backup.
    //    Grouping (not pairs) matters: an RTF, its compiled EPUB, a PDF of it and a backup project
    //    are all one version of the book, whichever pairs happen to be closest.
    //    Keeper: already imported > not named like a backup > richer format (a Scrivener binder
    //    keeps structure; a PDF keeps least) > a date from inside the file > newer.
    const RICHNESS = (d) => (/^scrivener/.test(d.format || '') && !d.untitled ? 3 : /^(docx|rtf|md|txt|mixed)$/.test(d.format || '') ? 2 : d.format === 'epub' ? 1 : 0)
    const trusted = (d) => Boolean(d.dateSource && d.dateSource !== 'file')
    const full = live.filter((d) => results.get(d.id).kind !== 'partial')
    const parent = new Map(full.map((d) => [d.id, d.id]))
    const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)))
    for (let i = 0; i < full.length; i++) {
        for (let j = i + 1; j < full.length; j++) {
            const [x, y] = [full[i], full[j]]
            const s = simOf(x, y)
            if (s >= NEAR_COPY || (s >= BACKUP_SIMILAR && BACKUP.test(x.title) !== BACKUP.test(y.title))) parent.set(find(x.id), find(y.id))
        }
    }
    const clusters = new Map()
    for (const d of full) clusters.set(find(d.id), [...(clusters.get(find(d.id)) || []), d])
    const better = (a, b) => // negative when a should be kept over b
        (Boolean(b.existing) - Boolean(a.existing)) || (BACKUP.test(a.title) - BACKUP.test(b.title)) || (RICHNESS(b) - RICHNESS(a)) ||
        (trusted(b) - trusted(a)) || -byDate(a, b)
    for (const group of clusters.values()) {
        if (group.length < 2) continue
        const keep = [...group].sort(better)[0]
        for (const d of group) {
            if (d === keep || d.existing) continue
            const r = results.get(d.id)
            const s = pct(simOf(d, keep))
            const why = BACKUP.test(d.title) ? 'a backup' : RICHNESS(keep) > RICHNESS(d) ? `a copy (“${keep.title}” keeps more: ${keep.format})` : 'a copy'
            Object.assign(r, { action: 'skip', closestId: keep.id, similarity: s, suggestion: `Same text as “${keep.title}” (${s}%): ${why}` })
        }
    }

    // A few dozen words is a title page or a fragment, not a draft
    for (const d of live) {
        const r = results.get(d.id)
        if (!d.existing && r.action === 'import' && d.words < MIN_DRAFT_WORDS) {
            Object.assign(r, { action: 'skip', suggestion: `Only ${d.words} words: probably a title page or fragment, not a draft` })
        }
    }

    // 5. Chapter changes against the closest draft, and plain-language suggestions
    for (const d of live) {
        const r = results.get(d.id)
        if (!r.closestId) { if (!r.suggestion && !d.existing) r.suggestion = 'Import'; continue }
        const other = drafts.find((o) => o.id === r.closestId)
        r.chapterChanges = chapterChanges(d, other)
        if (r.suggestion || d.existing) continue
        const c = r.chapterChanges
        if (r.kind === 'partial') {
            r.suggestion = `Import as a partial revision of “${other.title}” (${d.chapters.length} chapter${d.chapters.length === 1 ? '' : 's'}${c.changed.length ? `, ${c.changed.length} rewritten` : ''})`
        } else {
            const bits = []
            if (c.changed.length) bits.push(`${c.changed.length} chapter${c.changed.length === 1 ? '' : 's'} changed`)
            if (c.added.length) bits.push(`${c.added.length} new`)
            if (c.removed.length) bits.push(`${c.removed.length} removed`)
            r.suggestion = `Import (${r.similarity}% similar to “${other.title}”${bits.length ? `; ${bits.join(', ')}` : ''})`
        }
    }
    // 6. Is each draft a version of this book at all? Drafts that share text form families; the
    //    family with the most words is the book. A draft outside it ("chapters from another
    //    project" saved in the drafts folder) is marked unrelated, so it isn't treated as a draft.
    const related = (a, b) => simOf(a, b) >= RELATED_DRAFT || containment(a.set, b.set) >= RELATED_DRAFT * 2 || containment(b.set, a.set) >= RELATED_DRAFT * 2
    const fam = new Map(live.map((d) => [d.id, d.id]))
    const root = (id) => (fam.get(id) === id ? id : root(fam.get(id)))
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) if (related(live[i], live[j])) fam.set(root(live[i].id), root(live[j].id))
    const familyWords = new Map()
    for (const d of live) familyWords.set(root(d.id), (familyWords.get(root(d.id)) || 0) + d.words + (d.existing ? 1e9 : 0))
    if (familyWords.size > 1) {
        const book = [...familyWords.entries()].sort((a, b) => b[1] - a[1])[0][0]
        for (const d of live) if (root(d.id) !== book && !d.existing) results.get(d.id).unrelated = true
    }
    return results
}

module.exports = { compareDrafts, shingles, jaccard, containment }
