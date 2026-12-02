// Database reads/writes for the importer, and the project.json sidecar.
const fs = require('fs')
const path = require('path')
const { all, get } = require('../db')

const json = (v, fallback) => { try { return JSON.parse(v) ?? fallback } catch { return fallback } }

const findProjectBySource = (sourceKey) => get('SELECT * FROM projects WHERE source_key = ?', [sourceKey])

// What an earlier import already brought in for this project: file hashes (so they're skipped),
// and its drafts with their text (so new drafts are compared against them).
// includeSeen: also offer files that an earlier import looked at and skipped (status 'seen')
async function loadKnown(project, libraryDir, { includeSeen = false } = {}) {
    const hashes = new Set((await all(`SELECT hash FROM file_hashes WHERE project_id = ?${includeSeen ? " AND status = 'imported'" : ''}`, [project.id])).map((r) => r.hash))
    const drafts = []
    for (const d of await all('SELECT * FROM drafts WHERE project_id = ? ORDER BY position', [project.id])) {
        const docs = await all('SELECT title, text_path FROM documents WHERE draft_id = ? ORDER BY position', [d.id])
        const chapters = docs.map((doc) => {
            let text = ''
            if (doc.text_path) {
                try { text = fs.readFileSync(path.join(libraryDir, project.slug, doc.text_path), 'utf8') } catch { /* missing text file: compare without it */ }
            }
            return { title: doc.title, text }
        })
        drafts.push({ id: d.id, slug: d.slug, title: d.title, kind: d.kind, words: Number(d.word_count), date: d.internal_date, dateSource: d.date_source, position: Number(d.position), contentHash: d.content_hash, chapters })
    }
    const items = await all('SELECT category, hash FROM items WHERE project_id = ?', [project.id])
    return { projectId: project.id, slug: project.slug, pinned: Boolean(Number(project.current_draft_pinned)), hashes, drafts, items }
}

async function slugTaken(slug, libraryDir) {
    return Boolean(await get('SELECT 1 FROM projects WHERE slug = ?', [slug])) || fs.existsSync(path.join(libraryDir, slug))
}

async function ownerId() {
    return (await get("SELECT id FROM users WHERE role = 'owner' ORDER BY created_at LIMIT 1"))?.id || null
}

// The project.json sidecar: everything in the database about this project, with paths relative
// to the project folder, so the folder can be moved or the database rebuilt from it.
async function writeProjectJson(projectId, libraryDir) {
    const p = await get('SELECT * FROM projects WHERE id = ?', [projectId])
    const drafts = await all('SELECT * FROM drafts WHERE project_id = ? ORDER BY position', [projectId])
    const slugOf = (id) => drafts.find((d) => d.id === id)?.slug || null
    const out = {
        format: 'writer-project',
        version: 1,
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        currentDraft: slugOf(p.current_draft_id),
        currentDraftPinned: Boolean(Number(p.current_draft_pinned)),
        collections: json(p.collections, []),
        categories: json(p.categories, []),
        sourceKey: p.source_key,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        drafts: [],
        items: [],
        files: [],
    }
    for (const d of drafts) {
        const documents = []
        for (const doc of await all('SELECT * FROM documents WHERE draft_id = ? ORDER BY position', [d.id])) {
            const snaps = await all('SELECT taken_at, title, text_path FROM snapshots WHERE document_id = ? ORDER BY taken_at', [doc.id])
            documents.push({
                position: Number(doc.position),
                depth: Number(doc.depth),
                title: doc.title,
                kind: doc.kind,
                wordCount: Number(doc.word_count),
                text: doc.text_path,
                synopsis: doc.synopsis,
                notes: doc.notes,
                meta: json(doc.meta, {}),
                snapshots: snaps.map((s) => ({ takenAt: s.taken_at, title: s.title, text: s.text_path })),
            })
        }
        out.drafts.push({
            slug: d.slug,
            title: d.title,
            position: Number(d.position),
            kind: d.kind,
            baseDraft: slugOf(d.base_draft_id),
            wordCount: Number(d.word_count),
            internalDate: d.internal_date,
            dateSource: d.date_source,
            sourceFormat: d.source_format,
            sourcePath: d.source_path,
            manuscript: d.manuscript_path,
            contentHash: d.content_hash,
            note: d.note || null,
            createdAt: d.created_at,
            documents,
        })
    }
    out.items = (await all('SELECT * FROM items WHERE project_id = ? ORDER BY category, title', [projectId])).map((it) => ({
        category: it.category, title: it.title, path: it.path, sourcePath: it.source_path, hash: it.hash,
        flagged: Boolean(Number(it.flagged)), note: it.note, createdAt: it.created_at,
    }))
    out.files = (await all('SELECT hash, path, status FROM file_hashes WHERE project_id = ? ORDER BY path', [projectId])).map((f) => ({ hash: f.hash, path: f.path, status: f.status }))
    const file = path.join(libraryDir, p.slug, 'project.json')
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(out, null, 2)}\n`)
    fs.renameSync(`${file}.tmp`, file)
    return out
}

module.exports = { findProjectBySource, loadKnown, slugTaken, ownerId, writeProjectJson }
