// The import pipeline: Scan -> Classify -> Group into drafts -> Compare -> (Review) -> Import.
//
//   const result = await planImport({ source, single })   // reads only
//   await applyImport(result)                              // writes library/, database, project.json
const fs = require('fs')
const path = require('path')
const config = require('../config')
const db = require('../db')
const { analyzeProject, compileRules, DEFAULT_RULES, DEFAULT_CATEGORIES, matchName } = require('../../core')
const { scanSource } = require('./scan')
const { findProjectBySource, loadKnown } = require('./store')
const { applyProject } = require('./apply')

const RULES_FILE = 'import-rules.json'
const CATEGORIES_FILE = 'categories.json'

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (err) {
        if (err.code === 'ENOENT') return null
        throw new Error(`${file} isn’t valid JSON: ${err.message}`)
    }
}

// Rules and default categories from config/, or the built-in defaults
function loadConfig(configDir) {
    const rules = readJson(path.join(configDir, RULES_FILE)) || DEFAULT_RULES
    const categories = readJson(path.join(configDir, CATEGORIES_FILE))?.categories || DEFAULT_CATEGORIES
    return { rules, categories, compiled: compileRules(rules, categories) }
}

// First --apply writes the defaults so the writer has files to edit
function writeDefaultConfig(configDir) {
    fs.mkdirSync(configDir, { recursive: true })
    const rulesFile = path.join(configDir, RULES_FILE)
    const catFile = path.join(configDir, CATEGORIES_FILE)
    if (!fs.existsSync(rulesFile)) fs.writeFileSync(rulesFile, `${JSON.stringify(DEFAULT_RULES, null, 2)}\n`)
    if (!fs.existsSync(catFile)) fs.writeFileSync(catFile, `${JSON.stringify({ categories: DEFAULT_CATEGORIES }, null, 2)}\n`)
}

// The database is only opened for a dry run if it already exists (a dry run creates nothing)
function databaseExists() {
    if (!config.databaseUrl.startsWith('file:')) return true
    const { fileURLToPath } = require('url')
    const file = config.databaseUrl.startsWith('file://') ? fileURLToPath(config.databaseUrl) : config.databaseUrl.slice(5)
    return fs.existsSync(file)
}

// Does this ingest folder look like ONE project (its top level is drafts and categories)?
function looksLikeSingleProject(projects, compiled) {
    if (projects.length < 2) return false
    const clued = projects.filter((p) => /\.scriv$/i.test(p.key) || matchName(p.key, compiled))
    return clued.length >= Math.ceil(projects.length * 0.6)
}

async function planImport({ source, single = false, includeSeen = false, libraryDir = config.libraryDir, configDir = config.configDir, useDatabase = true }) {
    const { compiled } = loadConfig(configDir)
    const scanned = await scanSource(source, { single })
    const dbReady = useDatabase && databaseExists()
    if (dbReady) await db.init()

    const projects = []
    for (const project of scanned) {
        const existing = dbReady ? await findProjectBySource(project.key) : null
        const known = existing ? await loadKnown(existing, libraryDir, { includeSeen }) : null
        const { plan, payload, considered } = await analyzeProject({ key: project.key, title: project.title, files: project.files, compiled, known })
        if (existing) {
            plan.existingSlug = existing.slug
            plan.title = existing.title
            plan.categories = JSON.parse(existing.categories || '[]').length ? JSON.parse(existing.categories) : plan.categories
            // categories added to the rules since the first import still get folders
            for (const it of plan.items) if (!plan.categories.includes(it.category)) plan.categories.push(it.category)
        }
        for (const u of project.unreadable || []) plan.warnings.push(`Couldn’t read ${u}`)
        projects.push({ project, plan, payload, considered, knownHashes: known ? known.hashes : new Set() })
    }
    return {
        source: path.resolve(source),
        single,
        libraryDir,
        configDir,
        hint: !single && looksLikeSingleProject(scanned, compiled)
            ? 'The top level of this folder looks like one book (drafts, notes, a .scriv). To import it as a single project, add --project.'
            : null,
        projects,
    }
}

// Serializable plan (what gets printed with --json or saved with --save-plan)
const planJson = (result) => ({
    source: result.source,
    single: result.single,
    createdAt: new Date().toISOString(),
    projects: result.projects.map((p) => p.plan),
})

async function applyImport(result) {
    writeDefaultConfig(result.configDir)
    fs.mkdirSync(result.libraryDir, { recursive: true })
    await db.init()
    const runId = db.newId()
    const startedAt = db.now()
    await db.run('INSERT INTO import_runs (id, started_at, source_path, status) VALUES (?,?,?,?)', [runId, startedAt, result.source, 'running'])

    const outcomes = []
    let failed = null
    for (const { project, plan, payload, considered, knownHashes } of result.projects) {
        try {
            const out = await applyProject({ project, plan, payload, considered, knownHashes, libraryDir: result.libraryDir })
            outcomes.push({ key: project.key, title: plan.title, ...out })
        } catch (err) {
            failed = err
            outcomes.push({ key: project.key, title: plan.title, error: err.message })
            break // stop at the first failure: earlier projects are complete, later ones untouched
        }
    }
    const report = { outcomes, plan: planJson(result) }
    await db.run('UPDATE import_runs SET finished_at = ?, status = ?, report = ? WHERE id = ?',
        [db.now(), failed ? 'failed' : 'applied', JSON.stringify(report), runId])
    if (failed) throw Object.assign(failed, { outcomes })
    return { runId, outcomes }
}

module.exports = { planImport, applyImport, planJson, loadConfig }
