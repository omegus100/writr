// Import review (Phase 4): plan an import in the browser, change any decision, then apply it.
//
//   GET    /api/imports/defaults            -> { ingestDir, manuscriptsDir, defaultSource }
//   POST   /api/imports/plan                { source?, single?, includeSeen? } -> { id, projects, hint, source }
//   POST   /api/imports/:id/apply           { projects: [edits] } -> { outcomes }
//   DELETE /api/imports/:id                 forget a plan
//
// A plan holds parsed manuscripts (too big and not serializable), so it lives in server memory for
// 30 minutes. The source folder is only read; nothing is written until apply.
//
// Edits, one per project (by key):
//   { key, title?, status?, currentDraft?: <draft id> | null,
//     drafts: { <id>: { action?: 'import'|'skip', title?, kind?: 'full'|'partial', baseDraft? } },
//     items:  { <id>: { action?: 'import'|'skip', title?, category? } } }
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const express = require('express')
const config = require('../config')
const { requireOwner } = require('../lib/auth')
const { finalizePlan } = require('../../core')
const { planImport, applyImport, planJson } = require('../import')

const router = express.Router()
router.use(requireOwner)

const TTL = 30 * 60 * 1000
const plans = new Map() // id -> { result, createdAt }
let applying = false

const sweep = () => { for (const [id, p] of plans) if (Date.now() - p.createdAt > TTL) plans.delete(id) }
const bad = (res, message, status = 400) => res.status(status).json({ message })
const STATUSES = ['writing', 'shelved', 'finished', 'idea']
const CATEGORY = /^[a-z0-9][a-z0-9 _-]{0,31}$/i

// The mounted manuscripts folder when there is one with something in it, else the drop zone
function defaultSource() {
    const dir = config.manuscriptsDir
    try { if (dir && fs.readdirSync(dir).length) return dir } catch { /* not mounted */ }
    return config.ingestDir
}

router.get('/defaults', (req, res) => {
    const source = defaultSource()
    res.json({ ingestDir: config.ingestDir, manuscriptsDir: source === config.ingestDir ? null : source, defaultSource: source })
})

router.post('/plan', express.json(), async (req, res, next) => {
    try {
        sweep()
        const source = path.resolve(String(req.body?.source || defaultSource()))
        let stat
        try { stat = fs.statSync(source) } catch { return bad(res, `Can’t find ${source}.`) }
        if (!stat.isDirectory()) return bad(res, 'Pick a folder, not a file.')
        // the library itself is never a source
        if ((source + path.sep).startsWith(path.resolve(config.dataDir) + path.sep) && !(source + path.sep).startsWith(path.resolve(config.ingestDir) + path.sep)) {
            return bad(res, 'That’s the app’s own data folder. Pick the folder your manuscripts are in.')
        }
        const result = await planImport({ source, single: Boolean(req.body?.single), includeSeen: Boolean(req.body?.includeSeen) })
        const id = crypto.randomBytes(12).toString('hex')
        plans.set(id, { result, createdAt: Date.now() })
        res.json({ id, hint: result.hint, ...planJson(result) })
    } catch (err) { next(err) }
})

// Apply the writer's edits onto the stored plan. Returns an error message, or null.
function applyEdits(result, edits) {
    for (const e of edits || []) {
        const entry = result.projects.find((p) => p.plan.key === e.key)
        if (!entry) return `Unknown project ${e.key}.`
        const plan = entry.plan
        if (e.skip === true) entry.skip = true
        if (e.title !== undefined) {
            const t = String(e.title).replace(/\s+/g, ' ').trim()
            if (!t || t.length > 200) return 'A project title is empty or too long.'
            plan.title = t
            if (plan.existingProjectId) plan.edits = { ...plan.edits, title: t }
        }
        if (e.status !== undefined) {
            if (!STATUSES.includes(e.status)) return 'Unknown status.'
            plan.status = e.status
            if (plan.existingProjectId) plan.edits = { ...plan.edits, status: e.status }
        }
        for (const [id, d] of Object.entries(e.drafts || {})) {
            const draft = plan.drafts.find((x) => x.id === id)
            if (!draft) return `Unknown draft ${id}.`
            if (d.action !== undefined) {
                if (!['import', 'skip'].includes(d.action)) return 'A draft can only be imported or skipped.'
                draft.action = d.action
            }
            if (d.title !== undefined) {
                const t = String(d.title).replace(/\s+/g, ' ').trim()
                if (!t || t.length > 200) return 'A draft name is empty or too long.'
                draft.title = t
            }
            if (d.kind !== undefined) {
                if (!['full', 'partial'].includes(d.kind)) return 'A draft is full or partial.'
                draft.kind = d.kind
                if (d.kind === 'full') draft.baseDraft = null
            }
            if (d.baseDraft !== undefined) draft.baseDraft = d.baseDraft || null
        }
        for (const [id, i] of Object.entries(e.items || {})) {
            const item = plan.items.find((x) => x.id === id)
            if (!item) return `Unknown item ${id}.`
            if (i.action !== undefined) {
                if (!['import', 'skip'].includes(i.action)) return 'An item can only be imported or skipped.'
                item.action = i.action
            }
            if (i.title !== undefined) {
                const t = String(i.title).replace(/\s+/g, ' ').trim()
                if (!t || t.length > 200) return 'An item name is empty or too long.'
                item.title = t
            }
            if (i.category !== undefined) {
                const c = String(i.category).trim().toLowerCase()
                if (!CATEGORY.test(c)) return 'Categories are short names: letters, numbers, spaces and dashes.'
                item.category = c
                if (!plan.categories.includes(c)) plan.categories.push(c)
                item.flagged = false // the writer decided
            }
        }
        if (e.currentDraft !== undefined) {
            plan.currentDraft = e.currentDraft || null
            plan.currentDraftPinned = Boolean(e.currentDraft)
        }
        finalizePlan(plan)
    }
    return null
}

router.post('/:id/apply', express.json({ limit: '2mb' }), async (req, res, next) => {
    const stored = plans.get(req.params.id)
    if (!stored) return bad(res, 'This plan has expired. Scan the folder again.', 404)
    if (applying) return bad(res, 'Another import is running. Try again in a moment.', 409)
    applying = true
    try {
        const message = applyEdits(stored.result, req.body?.projects)
        if (message) return bad(res, message)
        const result = { ...stored.result, projects: stored.result.projects.filter((p) => !p.skip) }
        const { outcomes } = await applyImport(result)
        plans.delete(req.params.id)
        res.json({ outcomes })
    } catch (err) {
        // Projects before the failure are in; retrying this plan would add them twice, so it's
        // dropped and a fresh scan (which sees them as imported) is the way to continue
        if (err.outcomes) {
            plans.delete(req.params.id)
            return res.status(500).json({ message: `Import failed: ${err.message}. Scan again to continue.`, outcomes: err.outcomes })
        }
        next(err)
    } finally {
        applying = false
    }
})

router.delete('/:id', (req, res) => {
    plans.delete(req.params.id)
    res.json({ ok: true })
})

module.exports = router
module.exports.applyEdits = applyEdits
