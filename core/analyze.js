// Build the import plan for one project: classify -> group into drafts -> parse -> compare.
//
//   analyzeProject({ key, title, files, compiled, known })
//     files:  [{ path, size, mtime, hash, read() }]   paths relative to the project root; read()
//             returns the bytes (Uint8Array). The caller does all file I/O.
//     known:  for a project imported before: { hashes: Set, drafts: [...], pinned }
//   -> { plan, payload }
//     plan:    plain JSON (printed, saved, later edited on the review screen)
//     payload: Map(id -> parsed content) used by apply; never serialized
//
// Nothing here writes anything.
const { groupProject, isManuscriptFile } = require('./classify')
const { parseManuscript, formatOf } = require('./manuscript')
const { parseScrivener } = require('./scrivener')
const { compareDrafts, shingles, containment } = require('./compare')
const { sha256 } = require('./lib/hash')
const { escapeHtml } = require('./lib/html')
const { words: toWords, naturalCompare, basename, titleFromName, slugify } = require('./lib/text')

const contentHash = (chapters) => sha256(chapters.map((c) => toWords(c.text).join(' ')).join('\n'))

// A Scrivener draft's binder documents -> EPUB chapters: each top-level item with everything
// nested under it. Sub-folders become sub-headings; scenes are separated by scene breaks.
function scrivenerChapters(documents) {
    const chapters = []
    let current = null
    for (const doc of documents) {
        if (doc.depth === 0 || !current) {
            current = { title: doc.title, parts: [], kind: 'chapter' }
            chapters.push(current)
            if (doc.html) current.parts.push(doc.html)
            continue
        }
        if (doc.kind === 'chapter' && doc.title) current.parts.push(`<h3>${escapeHtml(doc.title)}</h3>`)
        else if (current.parts.length && doc.html) current.parts.push('<hr/>')
        if (doc.html) current.parts.push(doc.html)
    }
    return chapters.map((c, k) => {
        const docs = documents.filter((d) => d.chapterIndex === k)
        return { title: c.title, kind: c.kind, html: c.parts.join('\n'), text: docs.map((d) => d.text).filter(Boolean).join('\n\n'), words: docs.reduce((n, d) => n + d.words, 0) }
    })
}

// HTML page for a generated item (Scrivener character sheet, outline...)
const itemPage = (title, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body></html>
`

function outlinePage(title, documents) {
    const rows = documents.filter((d) => d.synopsis || d.kind === 'chapter').map((d) =>
        `<li style="margin-left:${d.depth * 1.5}em"><strong>${escapeHtml(d.title)}</strong>${d.synopsis ? ` — ${escapeHtml(d.synopsis)}` : ''}</li>`)
    return itemPage(title, `<ul>\n${rows.join('\n')}\n</ul>`)
}

function entryPage(entry) {
    const extra = []
    if (entry.synopsis) extra.push(`<h2>Synopsis</h2>\n<p>${escapeHtml(entry.synopsis)}</p>`)
    if (entry.notes) extra.push(`<h2>Notes</h2>\n${entry.notes.split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}`)
    return itemPage(entry.title, [entry.html, ...extra].filter(Boolean).join('\n'))
}

const minDate = (a, b) => (!a ? b : !b ? a : a < b ? a : b)
const maxDate = (a, b) => (!a ? b : !b ? a : a > b ? a : b)

async function analyzeProject({ key, title, files, compiled, known = null }) {
    const warnings = []
    const knownHashes = known?.hashes || new Set()
    const payload = new Map()
    const plan = {
        key,
        title: title || titleFromName(key),
        existingProjectId: known?.projectId || null,
        status: 'writing',
        categories: compiled.categories,
        drafts: [],
        existingDrafts: (known?.drafts || []).map((d) => ({ id: d.id, title: d.title, slug: d.slug, kind: d.kind, words: d.words, date: d.date, position: d.position })),
        currentDraft: null,
        items: [],
        ignored: 0,
        alreadyImported: 0,
        warnings,
    }

    const groups = groupProject(files, compiled, { title: plan.title })
    plan.ignored = groups.ignored.length
    const isKnown = (fs) => fs.length > 0 && fs.every((f) => knownHashes.has(f.hash))

    let n = 0
    const nextDraftId = () => `d${++n}`
    let m = 0
    const nextItemId = () => `i${++m}`
    const drafts = [] // { plan entry, chapters for comparison }
    const itemSeen = new Map() // content key -> where it was first seen (generated items)
    // items already in the library count as seen, so a backup's copy isn't added on a re-import
    for (const it of known?.items || []) {
        itemSeen.set(`page:${it.category}:${it.hash}`, 'the library')
        itemSeen.set(`file:${it.hash}`, 'the library')
    }

    // A draft made of parsed manuscript files
    async function addDraft({ title, unitKey, parsed, files, folder, extraWarnings = [] }) {
        const id = nextDraftId()
        const single = parsed.length === 1 // one file, alone or in its own folder: an EPUB/PDF is kept as-is
        const unitWarnings = [...extraWarnings]
        const chapters = parsed.flatMap(({ out, file }) => (out.chapters.length ? out.chapters : [{ title: titleFromName(file.path), html: '', text: '', words: 0, kind: 'chapter' }]))
        const formats = [...new Set(parsed.map((p) => p.out.format))]
        let date = null
        let dateSource = null
        for (const p of parsed) if (p.out.date && p.out.date === maxDate(date, p.out.date)) { date = p.out.date; dateSource = p.out.dateSource }
        if (!single && parsed.some((p) => p.out.keepOriginal)) unitWarnings.push(`${unitKey}: EPUB/PDF files inside a multi-file draft are merged as text`)
        for (const p of parsed) unitWarnings.push(...p.out.warnings)
        const entry = {
            id,
            title,
            unitKey,
            source: files.map((f) => f.path),
            sourceRoot: folder || null,
            format: formats.length === 1 ? formats[0] : 'mixed',
            words: chapters.reduce((sum, c) => sum + c.words, 0),
            chapters: chapters.length,
            date,
            dateSource,
            warnings: unitWarnings,
        }
        payload.set(id, {
            type: 'draft',
            chapters,
            images: parsed.flatMap((p) => p.out.images),
            keepOriginal: single && parsed[0].out.keepOriginal ? parsed[0].file : null,
            files,
            author: parsed.find((p) => p.out.meta?.author)?.out.meta.author || null,
        })
        drafts.push({ entry, chapters, hash: await contentHash(chapters) })
    }

    // A whole book rather than a chapter: an EPUB/PDF, or a file with several chapters or many words
    const isWhole = ({ out }) => out.keepOriginal || out.chapters.length >= 3 || out.words >= 20000

    // ----- plain draft units (a file, or a folder of chapter files) -----
    for (const unit of groups.drafts) {
        if (isKnown(unit.files)) { plan.alreadyImported += unit.files.length; continue }
        const parsed = []
        const unitWarnings = []
        for (const f of unit.files) {
            if (!isManuscriptFile(f.path)) continue
            try {
                parsed.push({ file: f, out: await parseManuscript({ name: basename(f.path), bytes: await f.read(), mtime: f.mtime }) })
            } catch (err) {
                unitWarnings.push(`${f.path}: couldn’t read (${err.message})`)
            }
        }
        if (!parsed.length) { warnings.push(...unitWarnings); continue }
        if (!unit.folder || parsed.length === 1) {
            await addDraft({ title: unit.folder ? basename(unit.folder) : titleFromName(unit.key), unitKey: unit.key, parsed, files: unit.files, folder: unit.folder, extraWarnings: unitWarnings })
            continue
        }
        // A folder with whole manuscripts in it ("Draft 1/Book One.docx" next to
        // "First Draft (Courier).rtf", or a compiled EPUB next to its chapter files): each whole
        // manuscript is a draft of its own; any chapter files left over make one more draft.
        const wholes = parsed.filter(isWhole)
        const rest = parsed.filter((p) => !isWhole(p))
        if (!wholes.length || (wholes.length === 1 && !rest.length)) {
            await addDraft({ title: basename(unit.folder), unitKey: unit.key, parsed, files: unit.files, folder: unit.folder, extraWarnings: unitWarnings })
            continue
        }
        for (const w of wholes) {
            await addDraft({ title: titleFromName(w.file.path), unitKey: w.file.path, parsed: [w], files: [w.file], folder: null })
        }
        if (rest.length) {
            const restFiles = rest.map((p) => p.file)
            const title = rest.length === 1 ? titleFromName(rest[0].file.path) : basename(unit.folder)
            await addDraft({ title, unitKey: unit.key, parsed: rest, files: restFiles, folder: unit.folder, extraWarnings: unitWarnings })
        } else {
            warnings.push(...unitWarnings)
        }
    }

    // ----- Scrivener projects -----
    // Newest project first: when backups repeat the same character sheets, the copy kept is the
    // one from the project you worked in last
    const newest = (u) => Math.max(0, ...u.files.map((f) => f.mtime || 0))
    groups.scrivener.sort((a, b) => newest(b) - newest(a))
    for (const unit of groups.scrivener) {
        const relFiles = unit.files.map((f) => ({ ...f, path: unit.root ? `${unit.root}/${f.path}` : f.path }))
        const label = unit.root || unit.title
        if (isKnown(relFiles)) { plan.alreadyImported += relFiles.length; continue }
        let parsed
        try {
            parsed = await parseScrivener({ files: unit.files, compiled })
        } catch (err) {
            warnings.push(`${label}: couldn’t read the Scrivener project (${err.message})`)
            continue
        }
        for (const w of parsed.warnings) warnings.push(`${label}: ${w}`)
        if (!parsed.version) continue

        const draftWords = parsed.draft ? parsed.draft.documents.reduce((sum, d) => sum + d.words, 0) : 0
        if (parsed.draft && parsed.draft.documents.length && !draftWords) {
            warnings.push(`${label}: the binder lists ${parsed.draft.documents.length} manuscript documents but their text isn’t in this copy; only its chapter list is imported (as an outline)`)
            // the structure is still worth keeping: chapter titles (and any synopses) as an outline
            const itemId = nextItemId()
            const outlineTitle = `${unit.title} outline`
            plan.items.push({ id: itemId, category: 'outlines', title: outlineTitle, source: label, generated: true, flagged: true, reason: 'Scrivener binder without its text', action: 'import' })
            payload.set(itemId, { type: 'generated', ext: '.html', content: outlinePage(outlineTitle, parsed.draft.documents.map((d) => ({ ...d, kind: 'chapter' }))) })
        }
        if (parsed.draft && draftWords) {
            const id = nextDraftId()
            // which EPUB chapter each binder document lands in
            let k = -1
            for (const d of parsed.draft.documents) { if (d.depth === 0 || k < 0) k++; d.chapterIndex = k }
            const chapters = scrivenerChapters(parsed.draft.documents)
            const entry = {
                id,
                title: unit.title,
                unitKey: unit.key,
                source: [unit.root || '.'],
                sourceRoot: unit.root, // '' when the project folder itself is the Scrivener project
                format: `scrivener${parsed.version}`,
                words: parsed.draft.documents.reduce((s, d) => s + d.words, 0),
                chapters: chapters.length,
                documents: parsed.draft.documents.length,
                snapshots: parsed.draft.documents.reduce((s, d) => s + d.snapshots.length, 0),
                date: parsed.draft.date,
                dateSource: parsed.draft.dateSource,
                warnings: [],
            }
            payload.set(id, { type: 'draft', chapters, images: [], keepOriginal: null, files: relFiles, scrivener: parsed.draft.documents })
            drafts.push({ entry, chapters, hash: await contentHash(chapters) })

            if (parsed.draft.documents.some((d) => d.synopsis) && !parsed.draft.untitled) {
                const itemId = nextItemId()
                const outlineTitle = `${unit.title} outline`
                plan.items.push({ id: itemId, category: 'outlines', title: outlineTitle, source: label, generated: true, flagged: false, reason: 'from Scrivener synopses', action: 'import' })
                payload.set(itemId, { type: 'generated', ext: '.html', content: outlinePage(outlineTitle, parsed.draft.documents) })
            }
        }
        for (const section of parsed.sections) {
            for (const e of section.entries) {
                const itemId = nextItemId()
                const source = `${label} › ${section.title}`
                const content = e.file ? null : entryPage(e)
                // backup copies of a Scrivener project repeat the same character sheets: keep one
                const key = e.file ? `file:${e.file.hash}` : `page:${section.category}:${await sha256(content)}`
                const dupOf = itemSeen.get(key)
                if (!dupOf) itemSeen.set(key, source)
                plan.items.push({ id: itemId, category: section.category, title: e.title, source, generated: !e.file, flagged: section.flagged, reason: section.reason, action: dupOf ? 'skip' : 'import', note: dupOf ? `same as in ${dupOf}` : null })
                payload.set(itemId, e.file
                    ? { type: 'file', file: { ...e.file, path: unit.root ? `${unit.root}/${e.file.path}` : e.file.path }, ext: e.ext }
                    : { type: 'generated', ext: '.html', content, text: e.text || '', trash: section.reason === 'Scrivener Trash (cut scenes)' })
            }
        }
    }

    // ----- everything else is an item -----
    const seen = new Map() // hash -> title, to skip duplicate copies of the same file
    for (const d of payload.values()) for (const f of d.files || []) seen.set(f.hash, f.path)
    const itemFiles = []
    for (const it of groups.items) {
        if (knownHashes.has(it.file.hash)) { plan.alreadyImported++; continue }
        itemFiles.push(it)
    }

    // No draft anywhere? Then the main manuscript is the biggest readable document with no other
    // category, plus any others of similar size (copies are sorted out by the comparison).
    if (!drafts.length && !plan.existingDrafts.length) {
        const candidates = []
        for (const it of itemFiles) {
            if (it.category !== 'misc' || !formatOf(it.file.path)) continue
            try {
                const out = await parseManuscript({ name: basename(it.file.path), bytes: await it.file.read(), mtime: it.file.mtime })
                if (out.words) candidates.push({ it, out })
            } catch (err) {
                warnings.push(`${it.file.path}: couldn’t read (${err.message})`)
            }
        }
        const largest = Math.max(0, ...candidates.map((c) => c.out.words))
        for (const { it, out } of candidates.filter((c) => c.out.words === largest || c.out.words >= Math.max(1000, largest * 0.3))) {
            itemFiles.splice(itemFiles.indexOf(it), 1)
            const id = nextDraftId()
            const entry = {
                id,
                title: titleFromName(it.file.path),
                source: [it.file.path],
                sourceRoot: null,
                format: out.format,
                words: out.words,
                chapters: out.chapters.length,
                date: out.date,
                dateSource: out.dateSource,
                warnings: ['Chosen as the main manuscript (no draft clue in the name)', ...out.warnings],
            }
            payload.set(id, { type: 'draft', chapters: out.chapters, images: out.images, keepOriginal: out.keepOriginal ? it.file : null, files: [it.file], author: out.meta?.author || null })
            drafts.push({ entry, chapters: out.chapters, hash: await contentHash(out.chapters) })
            seen.set(it.file.hash, it.file.path)
        }
    }

    for (const it of itemFiles) {
        const id = nextItemId()
        const dupOf = seen.get(it.file.hash)
        plan.items.push({
            id,
            category: it.category,
            title: titleFromName(it.file.path),
            source: it.file.path,
            generated: false,
            flagged: it.flagged,
            reason: it.reason,
            action: dupOf ? 'skip' : 'import',
            note: dupOf ? `same file as ${dupOf}` : null,
        })
        if (!dupOf) seen.set(it.file.hash, it.file.path)
        payload.set(id, { type: 'file', file: it.file })
    }

    // ----- titles: two drafts both called "Draft 1" get told apart: a Scrivener project is marked
    // as such, then the parent folder's name is added, then a number -----
    const parentName = (key) => { const segs = String(key || '').split('/'); return segs.length > 1 ? segs[segs.length - 2] : '' }
    const dupGroups = () => {
        const byTitle = new Map()
        for (const d of drafts) byTitle.set(d.entry.title.toLowerCase(), [...(byTitle.get(d.entry.title.toLowerCase()) || []), d.entry])
        return [...byTitle.values()].filter((g) => g.length > 1)
    }
    for (const d of drafts) d.entry.plainTitle = d.entry.title
    for (const same of dupGroups()) {
        if (same.some((e) => !/^scrivener/.test(e.format))) for (const e of same) if (/^scrivener/.test(e.format)) e.title = `${e.title} (Scrivener)`
    }
    for (const same of dupGroups()) for (const e of same) { const p = parentName(e.unitKey); if (p) e.title = `${e.title} (in ${p})` }
    for (const same of dupGroups()) same.forEach((e, k) => { if (k) e.title = `${e.title} (${k + 1})` })

    // ----- compare -----
    const existing = (known?.drafts || []).map((d) => ({ id: d.id, title: d.title, words: d.words, date: d.date, dateSource: d.dateSource, contentHash: d.contentHash, chapters: d.chapters || [], existing: true, kind: d.kind }))
    const results = compareDrafts([
        ...drafts.map((d) => ({ id: d.entry.id, title: d.entry.title, words: d.entry.words, date: d.entry.date, dateSource: d.entry.dateSource, format: d.entry.format, untitled: Boolean(payload.get(d.entry.id).scrivener && /^Document /.test(d.chapters[0]?.title || '')), contentHash: d.hash, chapters: d.chapters })),
        ...existing,
    ])
    const titleOf = (id) => drafts.find((d) => d.entry.id === id)?.entry.title || existing.find((d) => d.id === id)?.title || null
    // A partial whose base was skipped as a copy points at the draft that copy was kept for
    const baseOf = (id) => {
        for (let hops = 0; id && hops < 10; hops++) {
            const r = results.get(id)
            if (!r || r.action !== 'skip' || !r.closestId) return id
            id = r.closestId
        }
        return id
    }
    for (const d of drafts) {
        const r = results.get(d.entry.id)
        Object.assign(d.entry, {
            contentHash: d.hash,
            kind: r.kind,
            baseDraft: baseOf(r.partialOf),
            baseTitle: titleOf(baseOf(r.partialOf)),
            closest: r.closestId ? { id: r.closestId, title: titleOf(r.closestId) } : null,
            similarity: r.similarity,
            changes: r.chapterChanges,
            suggestion: r.suggestion,
            action: r.action,
        })
    }

    // ----- Trash items whose text is already in an imported draft aren't cut scenes -----
    // (writers often move a whole old draft into the Trash when they start a revision)
    const imported = drafts.filter((d) => results.get(d.entry.id).action === 'import' && !results.get(d.entry.id).unrelated)
    if (imported.length || known?.drafts?.length) {
        const inDrafts = new Set()
        for (const d of imported) for (const h of shingles(d.chapters.map((c) => c.text).join(' '))) inDrafts.add(h)
        for (const d of known?.drafts || []) for (const h of shingles((d.chapters || []).map((c) => c.text).join(' '))) inDrafts.add(h)
        for (const it of plan.items) {
            const data = payload.get(it.id)
            if (it.action !== 'import' || !data?.trash || !data.text) continue
            const share = containment(shingles(data.text), inDrafts)
            if (share >= 0.95) {
                it.action = 'skip'
                it.note = `its text is already in an imported draft (${Math.round(share * 100)}%)`
            }
        }
    }

    // ----- drafts that aren't versions of this book become ideas (flagged), file by file -----
    for (const d of [...drafts]) {
        const r = results.get(d.entry.id)
        if (!r.unrelated || d.entry.action !== 'import') continue
        drafts.splice(drafts.indexOf(d), 1)
        for (const file of payload.get(d.entry.id).files) {
            const itemId = nextItemId()
            plan.items.push({ id: itemId, category: 'ideas', title: titleFromName(file.path), source: file.path, generated: false, flagged: true, reason: 'shares almost no text with this project’s drafts: material from elsewhere?', action: 'import' })
            payload.set(itemId, { type: 'file', file })
        }
        payload.delete(d.entry.id)
        warnings.push(`“${d.entry.title}” shares almost no text with the other drafts, so it’s imported under ideas instead of as a draft`)
    }
    for (const d of drafts) {
        const r = results.get(d.entry.id)
        if (r.unrelated && d.entry.action === 'skip') d.entry.suggestion = `${d.entry.suggestion} (not a version of this book)`
    }

    // ----- titles again: a "(in Draft 1)" suffix is only kept if another imported draft shares the name -----
    const kept = drafts.filter((d) => d.entry.action === 'import')
    for (const d of kept) {
        const e = d.entry
        if (e.plainTitle && e.title !== e.plainTitle && !kept.some((o) => o !== d && o.entry.plainTitle.toLowerCase() === e.plainTitle.toLowerCase())) e.title = e.plainTitle
    }
    for (const d of drafts) {
        delete d.entry.plainTitle
        if (d.entry.baseDraft) d.entry.baseTitle = titleOf(d.entry.baseDraft)
        if (d.entry.closest) d.entry.closest.title = titleOf(d.entry.closest.id)
    }

    // ----- order, positions, current draft -----
    plan.drafts = drafts.map((d) => d.entry)
    plan.projectPinned = Boolean(known?.pinned)
    finalizePlan(plan)

    // ----- warnings about dates -----
    const counts = new Map()
    const live = files.filter((f) => !groups.ignored.includes(f))
    for (const f of live) {
        if (!f.mtime) continue
        const s = Math.floor(f.mtime / 1000)
        counts.set(s, (counts.get(s) || 0) + 1)
    }
    for (const [s, count] of counts) {
        if (count >= 3 && count >= live.length * 0.3) {
            warnings.push(`${count} of ${live.length} files share the modified time ${new Date(s * 1000).toISOString().replace('.000Z', 'Z')}: they were probably copied, so file dates may not reflect writing order`)
        }
    }
    const fileDated = plan.drafts.filter((d) => d.dateSource === 'file')
    for (let i = 1; i < fileDated.length; i++) {
        if (fileDated[i].date && fileDated[i].date === fileDated[i - 1].date) {
            warnings.push(`“${fileDated[i - 1].title}” and “${fileDated[i].title}” have the same date and no date inside the file: check their order`)
        }
    }
    // every file that was looked at (imported or not), so a re-import can skip the unchanged ones
    return { plan, payload, considered: live }
}

// Order drafts by date, give the imported ones positions and folder names, and pick the current
// draft. Runs after analysis and again after the review screen edits a plan (actions, titles,
// kinds, a chosen current draft), so the plan always stays consistent.
//   plan.currentDraftPinned: the writer chose plan.currentDraft; keep it if it's still imported
//   plan.projectPinned: the project already has a pinned current draft; leave it alone
function finalizePlan(plan) {
    // same date (copies of one file): keep the order from the first pass, so renaming can't reshuffle
    const dateOrder = (a, b) => String(a.date || '').localeCompare(String(b.date || ''))
    if (plan.drafts.some((d) => d.order == null)) {
        plan.drafts.sort((a, b) => dateOrder(a, b) || naturalCompare(a.title, b.title))
        plan.drafts.forEach((d, i) => { d.order = i })
    }
    const byDate = (a, b) => dateOrder(a, b) || a.order - b.order
    plan.drafts.sort(byDate)
    let position = Math.max(0, ...plan.existingDrafts.map((d) => d.position || 0))
    for (const d of plan.drafts) {
        d.position = d.action === 'import' ? ++position : null
        d.slug = d.position ? `${String(d.position).padStart(2, '0')}-${slugify(d.title, 'draft')}` : null
    }
    const imported = new Set(plan.drafts.filter((d) => d.action === 'import').map((d) => d.id))
    for (const d of plan.drafts) {
        // a partial needs a base that will exist; otherwise it stands on its own
        if (d.kind === 'partial' && d.baseDraft && !imported.has(d.baseDraft) && !plan.existingDrafts.some((e) => e.id === d.baseDraft)) d.baseDraft = null
        if (d.kind === 'partial' && !d.baseDraft) d.kind = 'full'
        d.baseTitle = d.baseDraft ? (plan.drafts.find((x) => x.id === d.baseDraft) || plan.existingDrafts.find((x) => x.id === d.baseDraft))?.title || null : null
    }
    const valid = (id) => imported.has(id) || plan.existingDrafts.some((e) => e.id === id)
    if (plan.currentDraftPinned && valid(plan.currentDraft)) return plan
    plan.currentDraftPinned = false
    if (plan.projectPinned) { plan.currentDraft = null; return plan }
    const full = [...plan.existingDrafts.filter((d) => d.kind !== 'partial'), ...plan.drafts.filter((d) => d.action === 'import' && d.kind === 'full')]
    const newest = full.sort(byDate).pop() || plan.drafts.filter((d) => d.action === 'import').sort(byDate).pop()
    plan.currentDraft = newest ? newest.id : null
    return plan
}

module.exports = { analyzeProject, finalizePlan, contentHash, minDate, maxDate }
