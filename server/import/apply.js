// Carry out one project's import plan: copy sources, generate manuscripts and text files, write
// database rows and project.json. Source files are only ever read (copied with COPYFILE_EXCL into
// the library, never moved).
//
// Files are written first, then all rows go in one transaction. If anything fails, the files
// this run created are removed again, so a failed import leaves no half-project behind.
const fs = require('fs')
const path = require('path')
const { buildEpub, sha256, text: { slugify, basename } } = require('../../core')
const { batch, newId, now } = require('../db')
const { slugTaken, ownerId, writeProjectJson } = require('./store')

// A name that's safe on Windows, macOS and Linux file systems
function safeName(name, fallback = 'untitled') {
    const cleaned = String(name || '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+|[\s.]+$/g, '')
        .slice(0, 120)
        .trim()
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) || !cleaned ? fallback : cleaned
}

// dir/name.ext, or dir/name (2).ext if taken
function uniquePath(dir, name, ext, taken) {
    for (let k = 1; ; k++) {
        const candidate = path.join(dir, `${name}${k > 1 ? ` (${k})` : ''}${ext}`)
        if (!fs.existsSync(candidate) && !taken.has(candidate.toLowerCase())) {
            taken.add(candidate.toLowerCase())
            return candidate
        }
    }
}

const rel = (from, to) => path.relative(from, to).split(path.sep).join('/')
const uuidFromHash = (h) => `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`

function copyOriginal(src, dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
    const st = fs.statSync(src)
    fs.utimesSync(dest, st.atime, st.mtime) // keep the original's date on the copy
}

function writeNew(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data, { flag: 'wx' })
}

// project: one scanned project ({ key, prefix, ... }); plan/payload from analyzeProject
// considered: every source file the plan looked at; the ones not imported are remembered as
// 'seen', so an unchanged backup isn't offered again on the next run
async function applyProject({ project, plan, payload, considered = [], knownHashes = new Set(), libraryDir }) {
    const created = [] // paths to remove if this fails
    const statements = []
    const sql = (s, args) => statements.push({ sql: s, args })
    const stamp = now()
    const isNew = !plan.existingProjectId
    const sourcePath = (p) => `${project.prefix}${p}`

    try {
        // ----- project -----
        let projectId = plan.existingProjectId
        let slug = plan.existingSlug
        if (isNew) {
            const base = slugify(plan.title, 'project')
            slug = base
            for (let k = 2; await slugTaken(slug, libraryDir); k++) slug = `${base}-${k}`
            projectId = newId()
        }
        const projectDir = path.join(libraryDir, slug)
        if (isNew) {
            fs.mkdirSync(projectDir, { recursive: false })
            created.push(projectDir)
            for (const dir of ['drafts', ...plan.categories]) fs.mkdirSync(path.join(projectDir, dir), { recursive: true })
        }

        // ----- drafts -----
        const draftIds = new Map(plan.existingDrafts.map((d) => [d.id, d.id]))
        const hashRows = []
        const imported = plan.drafts.filter((d) => d.action === 'import')
        for (const d of imported) draftIds.set(d.id, newId())
        for (const d of imported) {
            const data = payload.get(d.id)
            const draftId = draftIds.get(d.id)
            let draftSlug = d.slug
            for (let k = 2; fs.existsSync(path.join(projectDir, 'drafts', draftSlug)); k++) draftSlug = `${d.slug}-${k}`
            const draftDir = path.join(projectDir, 'drafts', draftSlug)
            fs.mkdirSync(draftDir, { recursive: true })
            if (!isNew) created.push(draftDir)

            // originals, keeping their folder structure (relative to the draft folder's parent)
            const parent = d.sourceRoot && d.sourceRoot.includes('/') ? d.sourceRoot.slice(0, d.sourceRoot.lastIndexOf('/') + 1) : ''
            for (const f of data.files) {
                // sourceRoot '' = the project folder itself is the Scrivener project: keep full paths
                const inside = d.sourceRoot != null ? f.path.slice(parent.length) : basename(f.path)
                copyOriginal(f.abs, path.join(draftDir, 'source', ...inside.split('/')))
                hashRows.push([f.hash, sourcePath(f.path)])
            }

            // the manuscript the reader opens
            let manuscript
            if (data.keepOriginal) {
                manuscript = path.join(draftDir, `manuscript${path.extname(data.keepOriginal.path).toLowerCase()}`)
                copyOriginal(data.keepOriginal.abs, manuscript)
            } else {
                manuscript = path.join(draftDir, 'manuscript.epub')
                const epub = await buildEpub({
                    title: plan.title,
                    author: data.author || undefined,
                    identifier: uuidFromHash(d.contentHash),
                    modified: d.date,
                    chapters: data.chapters,
                    images: data.images,
                })
                writeNew(manuscript, epub)
            }

            sql(`INSERT INTO drafts (id, project_id, slug, title, position, kind, base_draft_id, word_count, internal_date, date_source,
                    source_format, source_path, manuscript_path, content_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [draftId, projectId, draftSlug, d.title, d.position, d.kind, null, d.words, d.date, d.dateSource,
                d.format, sourcePath(d.sourceRoot || (d.sourceRoot === "" ? "" : d.source[0])), rel(projectDir, manuscript), d.contentHash, stamp])

            // documents (chapters, or Scrivener binder items) with their text, synopsis, notes, snapshots
            const docs = data.scrivener || data.chapters.map((c) => ({ ...c, depth: 0 }))
            let position = 0
            for (const doc of docs) {
                position++
                const docId = newId()
                let textPath = null
                if (doc.text) {
                    const file = path.join(draftDir, 'text', `${String(position).padStart(3, '0')}.txt`)
                    writeNew(file, `${doc.text}\n`)
                    textPath = rel(projectDir, file)
                }
                sql(`INSERT INTO documents (id, draft_id, position, depth, title, kind, word_count, text_path, synopsis, notes, meta)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
                [docId, draftId, position, doc.depth || 0, doc.title || null, doc.kind || 'chapter', doc.words || 0, textPath,
                    doc.synopsis || null, doc.notes || null, JSON.stringify(doc.meta || {})])
                ;(doc.snapshots || []).forEach((snap, k) => {
                    const file = path.join(draftDir, 'snapshots', `${String(position).padStart(3, '0')}-${String(k + 1).padStart(2, '0')}.txt`)
                    writeNew(file, `${snap.text || ''}\n`)
                    sql('INSERT INTO snapshots (id, document_id, taken_at, title, text_path) VALUES (?,?,?,?,?)',
                        [newId(), docId, snap.date || null, snap.title || null, rel(projectDir, file)])
                })
            }
        }
        // partial revisions point at their base (which may be new in this run or imported before)
        for (const d of imported) {
            if (d.baseDraft && draftIds.has(d.baseDraft)) sql('UPDATE drafts SET base_draft_id = ? WHERE id = ?', [draftIds.get(d.baseDraft), draftIds.get(d.id)])
        }

        // ----- items -----
        const taken = new Set()
        for (const it of plan.items.filter((i) => i.action === 'import')) {
            const data = payload.get(it.id)
            const dir = path.join(projectDir, it.category)
            let file
            let hash
            if (data.type === 'file') {
                const ext = data.ext || path.extname(data.file.path)
                const name = data.ext ? it.title : path.basename(data.file.path, path.extname(data.file.path))
                file = uniquePath(dir, safeName(name), ext.toLowerCase(), taken)
                copyOriginal(data.file.abs, file)
                hash = data.file.hash
                hashRows.push([data.file.hash, sourcePath(data.file.path)])
            } else {
                file = uniquePath(dir, safeName(it.title), data.ext, taken)
                writeNew(file, data.content)
                hash = await sha256(data.content)
            }
            if (!isNew) created.push(file)
            sql('INSERT INTO items (id, project_id, category, title, path, source_path, hash, flagged, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
                [newId(), projectId, it.category, it.title, rel(projectDir, file), it.generated ? it.source : sourcePath(it.source), hash, it.flagged ? 1 : 0, it.reason || it.note || null, stamp])
        }
        // Scrivener files are recorded once per file even when several items came from them
        const seenRows = new Set()
        for (const [hash, p] of hashRows) {
            const k = `${hash}|${p}`
            if (seenRows.has(k)) continue
            seenRows.add(k)
            // a file skipped before ('seen') and imported now becomes 'imported'
            sql("INSERT INTO file_hashes (hash, path, project_id, status) VALUES (?,?,?,'imported') ON CONFLICT (project_id, hash, path) DO UPDATE SET status = 'imported'", [hash, p, projectId])
        }
        const known = new Set(hashRows.map(([h]) => h))
        for (const f of considered) {
            if (known.has(f.hash) || knownHashes.has(f.hash)) continue
            const k = `${f.hash}|${sourcePath(f.path)}`
            if (seenRows.has(k)) continue
            seenRows.add(k)
            sql("INSERT OR IGNORE INTO file_hashes (hash, path, project_id, status) VALUES (?,?,?,'seen')", [f.hash, sourcePath(f.path), projectId])
        }

        // ----- project row (inserted first: drafts reference it) -----
        const currentDraftId = plan.currentDraft ? draftIds.get(plan.currentDraft) || null : null
        if (isNew) {
            statements.unshift({
                sql: `INSERT INTO projects (id, slug, title, status, current_draft_id, collections, categories, source_key, created_at, updated_at, owner)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
                args: [projectId, slug, plan.title, plan.status, null, '[]', JSON.stringify(plan.categories), project.key, stamp, stamp, await ownerId()],
            })
        }
        // review-screen edits to a project imported before (new projects get them in the INSERT)
        if (!isNew && plan.edits?.title) sql('UPDATE projects SET title = ? WHERE id = ?', [plan.edits.title, projectId])
        if (!isNew && plan.edits?.status) sql('UPDATE projects SET status = ? WHERE id = ?', [plan.edits.status, projectId])
        if (statements.length > (isNew ? 1 : 0)) {
            if (currentDraftId) sql('UPDATE projects SET current_draft_id = ?, current_draft_pinned = ? WHERE id = ?', [currentDraftId, plan.currentDraftPinned ? 1 : 0, projectId])
            sql('UPDATE projects SET updated_at = ? WHERE id = ?', [stamp, projectId])
        }

        if (!isNew && statements.length === 0) return { projectId, slug, changed: false }
        await batch(statements)
        await writeProjectJson(projectId, libraryDir)
        return { projectId, slug, changed: true, drafts: imported.length, items: plan.items.filter((i) => i.action === 'import').length }
    } catch (err) {
        for (const p of created.reverse()) fs.rmSync(p, { recursive: true, force: true })
        throw err
    }
}

module.exports = { applyProject, safeName }
