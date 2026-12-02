// The library, read-only (Phase 3). Everything here is private: manuscripts need the owner.
//
//   GET /api/projects                                   home shelf
//   GET /api/projects/:slug                             project page (current draft, drafts, items)
//   GET /api/projects/:slug/drafts/:draft               a draft and its documents
//   GET /api/projects/:slug/drafts/:draft/chapters      reader: chapter HTML from the EPUB (or the PDF's URL)
//   GET /api/projects/:slug/drafts/:draft/epub/<path>   an image inside the EPUB
//   GET /api/projects/:slug/compare?a=<draft>&b=<draft> how two drafts differ
//   GET /api/projects/:slug/items/:id                   an item, as HTML when it's text
//   GET /api/projects/:slug/files/<path>                any file in the project folder
//
// Files and EPUB images may pass the sign-in token as ?token= (an <img> or a new tab can't send headers).
const fs = require('fs')
const path = require('path')
const express = require('express')
const { readEpub, epubEntry, resolveHref, compareDrafts, mdToHtml, txtToHtml, html: { escapeHtml } } = require('../../core')
const { requireOwner } = require('../lib/auth')
const { sanitizeHtml, bodyOf } = require('../lib/sanitize')
const lib = require('../lib/library')
const { writeProjectJson } = require('../import/store')
const config = require('../config')

const router = express.Router()
router.use(requireOwner)

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next)
const notFound = (res, what = 'That project') => res.status(404).json({ message: `${what} doesn’t exist.` })

const TYPES = {
    epub: 'application/epub+zip', pdf: 'application/pdf', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
    txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
}
const typeOf = (p) => TYPES[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream'

// Parsed EPUBs, keyed by file and modification time (a book is parsed once, not on every page turn)
const epubCache = new Map()
async function loadEpub(file) {
    const stat = fs.statSync(file)
    const key = `${file}|${stat.mtimeMs}`
    if (!epubCache.has(key)) {
        if (epubCache.size > 8) epubCache.delete(epubCache.keys().next().value)
        const bytes = fs.readFileSync(file)
        epubCache.set(key, { bytes, book: await readEpub(bytes) })
    }
    return epubCache.get(key)
}

async function findDraft(req, res) {
    const project = await lib.projectBySlug(req.params.slug)
    if (!project) { notFound(res); return {} }
    const draft = await lib.draftBySlug(project.id, req.params.draft)
    if (!draft) { notFound(res, 'That draft'); return {} }
    return { project, draft }
}

router.get('/', wrap(async (req, res) => {
    res.json({ projects: await lib.listProjects() })
}))

router.get('/:slug', wrap(async (req, res) => {
    const detail = await lib.projectDetail(req.params.slug)
    if (!detail) return notFound(res)
    res.json(detail)
}))

// ---------- edits (Phase 4): metadata only, files never move ----------
// PATCH /api/projects/:slug { title?, status?, collections? }
// PUT   /api/projects/:slug/current-draft { draft: "<slug>" | null }   null = back to the newest full draft
// PATCH /api/projects/:slug/drafts/:draft { title?, note? }
const sendError = (res, err) => res.status(err.status || 500).json({ message: err.status ? err.message : 'Couldn’t save that.' })

router.patch('/:slug', express.json(), wrap(async (req, res) => {
    const project = await lib.projectBySlug(req.params.slug)
    if (!project) return notFound(res)
    try { await lib.updateProject(project, req.body || {}) } catch (err) { return sendError(res, err) }
    await writeProjectJson(project.id, config.libraryDir)
    res.json(await lib.projectDetail(project.slug))
}))

router.put('/:slug/current-draft', express.json(), wrap(async (req, res) => {
    const project = await lib.projectBySlug(req.params.slug)
    if (!project) return notFound(res)
    try { await lib.setCurrentDraft(project, req.body?.draft || null) } catch (err) { return sendError(res, err) }
    await writeProjectJson(project.id, config.libraryDir)
    res.json(await lib.projectDetail(project.slug))
}))

router.patch('/:slug/drafts/:draft', express.json(), wrap(async (req, res) => {
    const { project, draft } = await findDraft(req, res)
    if (!draft) return
    try { await lib.updateDraft(project, draft, req.body || {}) } catch (err) { return sendError(res, err) }
    await writeProjectJson(project.id, config.libraryDir)
    res.json(await lib.projectDetail(project.slug))
}))

router.get('/:slug/drafts/:draft', wrap(async (req, res) => {
    const { project, draft } = await findDraft(req, res)
    if (!draft) return
    res.json({ project: { slug: project.slug, title: project.title }, draft, documents: await lib.documents(draft.id) })
}))

router.get('/:slug/drafts/:draft/chapters', wrap(async (req, res) => {
    const { project, draft } = await findDraft(req, res)
    if (!draft) return
    const meta = { project: { slug: project.slug, title: project.title }, draft }
    const fileUrl = `/api/projects/${encodeURIComponent(project.slug)}/files/${draft.manuscript.split('/').map(encodeURIComponent).join('/')}`
    if (draft.reader === 'pdf') return res.json({ ...meta, format: 'pdf', url: fileUrl })

    const file = lib.projectFile(project.slug, draft.manuscript)
    if (!file || !fs.existsSync(file)) return notFound(res, 'That manuscript')
    const { book } = await loadEpub(file)
    const imageBase = `/api/projects/${encodeURIComponent(project.slug)}/drafts/${encodeURIComponent(draft.slug)}/epub/`
    const chapters = book.chapters.map((c) => {
        const dir = c.href.includes('/') ? c.href.slice(0, c.href.lastIndexOf('/') + 1) : ''
        // images point back at the EPUB through the API; links between chapters are dropped
        const html = sanitizeHtml(c.html)
            .replace(/(<img\b[^>]*?\ssrc\s*=\s*)("|')([^"']+)\2/gi, (m, pre, q, src) => (/^(data:|https?:)/i.test(src) ? m : `${pre}${q}${imageBase}${resolveHref(dir, src).split('/').map(encodeURIComponent).join('/')}${q}`))
            .replace(/(<a\b[^>]*?)\shref\s*=\s*("|')(?!https?:)[^"']*\2/gi, '$1')
        return { title: c.title, kind: c.kind, words: c.words, html }
    })
    res.json({ ...meta, format: 'epub', url: fileUrl, chapters })
}))

router.get('/:slug/drafts/:draft/epub/{*rel}', wrap(async (req, res) => {
    const { project, draft } = await findDraft(req, res)
    if (!draft) return
    const file = draft.reader === 'epub' && lib.projectFile(project.slug, draft.manuscript)
    if (!file || !fs.existsSync(file)) return notFound(res, 'That manuscript')
    const rel = [].concat(req.params.rel || []).join('/')
    const { bytes } = await loadEpub(file)
    const data = await epubEntry(bytes, rel)
    if (!data || !/^image\//.test(typeOf(rel))) return notFound(res, 'That image')
    res.type(typeOf(rel)).set('Cache-Control', 'private, max-age=3600').send(Buffer.from(data))
}))

router.get('/:slug/compare', wrap(async (req, res) => {
    const project = await lib.projectBySlug(req.params.slug)
    if (!project) return notFound(res)
    const [a, b] = await Promise.all([lib.draftBySlug(project.id, String(req.query.a || '')), lib.draftBySlug(project.id, String(req.query.b || ''))])
    if (!a || !b) return notFound(res, 'That draft')
    const [ca, cb] = await Promise.all([lib.draftTexts(project, a.id), lib.draftTexts(project, b.id)])
    const results = compareDrafts([
        { id: a.id, title: a.title, words: a.wordCount, date: a.internalDate, chapters: ca, existing: true },
        { id: b.id, title: b.title, words: b.wordCount, date: b.internalDate, chapters: cb, existing: true },
    ])
    const r = results.get(a.id)
    res.json({
        a: { slug: a.slug, title: a.title, wordCount: a.wordCount, internalDate: a.internalDate, chapters: ca.length },
        b: { slug: b.slug, title: b.title, wordCount: b.wordCount, internalDate: b.internalDate, chapters: cb.length },
        similarity: r.similarity,
        changes: r.chapterChanges, // a's chapters relative to b: same, changed, added, removed
    })
}))

router.get('/:slug/items/:id', wrap(async (req, res) => {
    const detail = await lib.projectDetail(req.params.slug)
    if (!detail) return notFound(res)
    const item = Object.values(detail.items).flat().find((i) => i.id === req.params.id)
    if (!item) return notFound(res, 'That item')
    const url = `/api/projects/${encodeURIComponent(req.params.slug)}/files/${item.path.split('/').map(encodeURIComponent).join('/')}`
    let html = null
    if (['html', 'htm', 'txt', 'md', 'markdown'].includes(item.type)) {
        const text = lib.readProjectText(req.params.slug, item.path)
        if (item.type === 'html' || item.type === 'htm') {
            // generated pages repeat the title as an <h1>; the viewer shows its own heading
            html = sanitizeHtml(bodyOf(text)).replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>\s*/i, '')
        } else if (item.type === 'txt') html = txtToHtml(text)
        else html = mdToHtml(text)
    }
    res.json({ item, url, html, kind: html != null ? 'text' : /^image\//.test(typeOf(item.path)) ? 'image' : item.type === 'pdf' ? 'pdf' : 'file' })
}))

router.get('/:slug/files/{*rel}', wrap(async (req, res) => {
    const project = await lib.projectBySlug(req.params.slug)
    if (!project) return notFound(res)
    const rel = [].concat(req.params.rel || []).join('/')
    const file = lib.projectFile(project.slug, rel)
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return notFound(res, 'That file')
    const type = typeOf(file)
    // HTML from the library is shown sanitized, never served raw (it could run scripts on this site)
    if (type.startsWith('text/html')) {
        const page = sanitizeHtml(bodyOf(fs.readFileSync(file, 'utf8')))
        return res.type('html').set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
            .send(`<!DOCTYPE html><meta charset="utf-8"><title>${escapeHtml(path.basename(file))}</title><body style="font-family:serif;max-width:40em;margin:2em auto;line-height:1.6">${page}</body>`)
    }
    res.type(type)
    if (req.query.download) res.attachment(path.basename(file))
    else res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`)
    res.set('Cache-Control', 'private, max-age=300').set('X-Content-Type-Options', 'nosniff')
    fs.createReadStream(file).pipe(res)
}))

module.exports = router
