// Reading the library for the web UI: projects, drafts, documents, items. Database rows in,
// API-shaped objects out (camelCase). Files are resolved inside the project folder only.
const fs = require('fs')
const path = require('path')
const config = require('../config')
const { all, get } = require('../db')

const json = (v, fallback) => { try { return JSON.parse(v) ?? fallback } catch { return fallback } }
const num = (v) => Number(v || 0)

const toDraft = (d) => d && ({
    id: d.id,
    slug: d.slug,
    title: d.title,
    position: num(d.position),
    kind: d.kind,
    baseDraftId: d.base_draft_id || null,
    wordCount: num(d.word_count),
    internalDate: d.internal_date,
    dateSource: d.date_source,
    format: d.source_format,
    manuscript: d.manuscript_path,
    reader: /\.pdf$/i.test(d.manuscript_path || '') ? 'pdf' : 'epub',
    createdAt: d.created_at,
})

const toProject = (p) => p && ({
    id: p.id,
    slug: p.slug,
    title: p.title,
    status: p.status,
    currentDraftId: p.current_draft_id,
    currentDraftPinned: Boolean(num(p.current_draft_pinned)),
    collections: json(p.collections, []),
    categories: json(p.categories, []),
    createdAt: p.created_at,
    updatedAt: p.updated_at,
})

const ext = (p) => (path.extname(p || '').slice(1) || '').toLowerCase()

// All projects for the home shelf, each with its current draft and when it was last written in
async function listProjects() {
    const projects = (await all('SELECT * FROM projects ORDER BY title COLLATE NOCASE')).map(toProject)
    const drafts = (await all('SELECT * FROM drafts ORDER BY position')).map(toDraft)
    const counts = await all('SELECT project_id, category, COUNT(*) n FROM items GROUP BY project_id, category')
    const projectOf = new Map((await all('SELECT id, project_id FROM drafts')).map((r) => [r.id, r.project_id]))
    return projects.map((p) => {
        const own = drafts.filter((d) => projectOf.get(d.id) === p.id)
        const current = own.find((d) => d.id === p.currentDraftId) || own[own.length - 1] || null
        const lastWritten = own.map((d) => d.internalDate).filter(Boolean).sort().pop() || null
        return {
            ...p,
            currentDraft: current && { slug: current.slug, title: current.title, wordCount: current.wordCount, internalDate: current.internalDate, reader: current.reader },
            draftCount: own.length,
            wordCount: current ? current.wordCount : 0,
            // "last edited" is when the writing happened (dates inside the files), not the import
            lastEdited: lastWritten || p.updatedAt,
            itemCounts: Object.fromEntries(counts.filter((c) => c.project_id === p.id).map((c) => [c.category, num(c.n)])),
        }
    })
}

async function projectBySlug(slug) {
    return toProject(await get('SELECT * FROM projects WHERE slug = ?', [slug]))
}

async function projectDetail(slug) {
    const project = await projectBySlug(slug)
    if (!project) return null
    const drafts = (await all('SELECT * FROM drafts WHERE project_id = ? ORDER BY position', [project.id])).map(toDraft)
    const docCounts = new Map((await all('SELECT draft_id, COUNT(*) n FROM documents WHERE draft_id IN (SELECT id FROM drafts WHERE project_id = ?) GROUP BY draft_id', [project.id])).map((r) => [r.draft_id, num(r.n)]))
    for (const d of drafts) d.documentCount = docCounts.get(d.id) || 0
    const current = drafts.find((d) => d.id === project.currentDraftId) || drafts[drafts.length - 1] || null
    const items = (await all('SELECT * FROM items WHERE project_id = ? ORDER BY title COLLATE NOCASE', [project.id])).map((it) => ({
        id: it.id,
        category: it.category,
        title: it.title,
        path: it.path,
        type: ext(it.path),
        sourcePath: it.source_path,
        flagged: Boolean(num(it.flagged)),
        note: it.note,
    }))
    const byCategory = {}
    for (const c of project.categories) byCategory[c] = []
    for (const it of items) (byCategory[it.category] ||= []).push(it)
    return {
        project,
        currentDraft: current ? { ...current, documents: await documents(current.id) } : null,
        drafts,
        items: byCategory,
    }
}

async function draftBySlug(projectId, draftSlug) {
    return toDraft(await get('SELECT * FROM drafts WHERE project_id = ? AND slug = ?', [projectId, draftSlug]))
}

async function documents(draftId) {
    const snaps = new Map((await all('SELECT document_id, COUNT(*) n FROM snapshots WHERE document_id IN (SELECT id FROM documents WHERE draft_id = ?) GROUP BY document_id', [draftId])).map((r) => [r.document_id, num(r.n)]))
    return (await all('SELECT * FROM documents WHERE draft_id = ? ORDER BY position', [draftId])).map((d) => ({
        id: d.id,
        position: num(d.position),
        depth: num(d.depth),
        title: d.title,
        kind: d.kind,
        wordCount: num(d.word_count),
        hasText: Boolean(d.text_path),
        synopsis: d.synopsis,
        notes: d.notes,
        meta: json(d.meta, {}),
        snapshotCount: snaps.get(d.id) || 0,
    }))
}

// Plain text of a draft's documents (for comparing drafts)
async function draftTexts(project, draftId) {
    const docs = await all('SELECT title, text_path FROM documents WHERE draft_id = ? ORDER BY position', [draftId])
    return docs.map((d) => ({ title: d.title, text: d.text_path ? readProjectText(project.slug, d.text_path) : '' }))
}

const projectDir = (slug) => path.join(config.libraryDir, slug)

// A path inside a project folder, or null if it would escape it
function projectFile(slug, rel) {
    const root = path.resolve(projectDir(slug))
    const target = path.resolve(root, ...String(rel || '').split('/').filter(Boolean))
    return target.startsWith(root + path.sep) ? target : null
}

function readProjectText(slug, rel) {
    const file = projectFile(slug, rel)
    try { return file ? fs.readFileSync(file, 'utf8') : '' } catch { return '' }
}

module.exports = { listProjects, projectBySlug, projectDetail, draftBySlug, documents, draftTexts, projectFile, readProjectText }
