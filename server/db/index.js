// SQLite storage (libSQL): a local file in Docker, or a hosted Turso database. Same code for both.
const fs = require('fs')
const crypto = require('crypto')
const { fileURLToPath } = require('url')
const { createClient } = require('@libsql/client')
const config = require('../config')

let client

// Schema. Additive changes only: add a new numbered step to MIGRATIONS, never edit an old one.
// JSON columns hold arrays/objects as text. Paths are relative to the library folder (or to the
// ingest folder for source paths), so a library can be moved to another disk.
const MIGRATIONS = [
    [
        `CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            name TEXT,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'owner',
            token_version INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data TEXT NOT NULL DEFAULT '{}'
        )`,
        // source_key: the ingest folder (or loose file) the project came from, so re-imports find it
        `CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'writing',
            current_draft_id TEXT,
            current_draft_pinned INTEGER NOT NULL DEFAULT 0,
            collections TEXT NOT NULL DEFAULT '[]',
            categories TEXT NOT NULL DEFAULT '[]',
            source_key TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            owner TEXT
        )`,
        `CREATE INDEX IF NOT EXISTS projects_source ON projects(source_key)`,
        `CREATE TABLE IF NOT EXISTS drafts (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            slug TEXT NOT NULL,
            title TEXT NOT NULL,
            position INTEGER NOT NULL,
            kind TEXT NOT NULL DEFAULT 'full',
            base_draft_id TEXT REFERENCES drafts(id) ON DELETE SET NULL,
            word_count INTEGER NOT NULL DEFAULT 0,
            internal_date TEXT,
            date_source TEXT,
            source_format TEXT,
            source_path TEXT,
            manuscript_path TEXT,
            content_hash TEXT,
            created_at TEXT NOT NULL,
            UNIQUE (project_id, slug)
        )`,
        `CREATE INDEX IF NOT EXISTS drafts_project ON drafts(project_id, position)`,
        // Chapters/scenes in reading order. depth: nesting in a Scrivener binder (0 = top level).
        // meta: Scrivener labels, status, keywords, include-in-compile.
        `CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            depth INTEGER NOT NULL DEFAULT 0,
            title TEXT,
            kind TEXT NOT NULL DEFAULT 'chapter',
            word_count INTEGER NOT NULL DEFAULT 0,
            text_path TEXT,
            synopsis TEXT,
            notes TEXT,
            meta TEXT NOT NULL DEFAULT '{}'
        )`,
        `CREATE INDEX IF NOT EXISTS documents_draft ON documents(draft_id, position)`,
        // Non-draft material: outlines, characters, world, ideas, research, misc (or custom categories)
        `CREATE TABLE IF NOT EXISTS items (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            path TEXT NOT NULL,
            source_path TEXT,
            hash TEXT,
            flagged INTEGER NOT NULL DEFAULT 0,
            note TEXT,
            created_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS items_project ON items(project_id, category)`,
        `CREATE TABLE IF NOT EXISTS snapshots (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            taken_at TEXT,
            title TEXT,
            text_path TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS snapshots_document ON snapshots(document_id)`,
        `CREATE TABLE IF NOT EXISTS import_runs (
            id TEXT PRIMARY KEY,
            started_at TEXT NOT NULL,
            finished_at TEXT,
            source_path TEXT NOT NULL,
            status TEXT NOT NULL,
            report TEXT NOT NULL DEFAULT '{}'
        )`,
        // Every imported source file, by content. Re-imports skip files already seen in that project.
        `CREATE TABLE IF NOT EXISTS file_hashes (
            hash TEXT NOT NULL,
            path TEXT NOT NULL,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            PRIMARY KEY (project_id, hash, path)
        )`,
        `CREATE INDEX IF NOT EXISTS file_hashes_hash ON file_hashes(hash)`,
    ],
    // 2: remember files that were looked at but not imported (backups, copies), so re-imports skip them
    [
        `ALTER TABLE file_hashes ADD COLUMN status TEXT NOT NULL DEFAULT 'imported'`,
    ],
    // 3: a writer's note on a draft ("Camp NaNoWriMo 2013: just get the words down")
    [
        `ALTER TABLE drafts ADD COLUMN note TEXT`,
    ],
]

async function migrate(c) {
    await c.execute('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
    const rows = (await c.execute('SELECT version FROM schema_version')).rows
    let version = rows.length ? Number(rows[0].version) : 0
    if (!rows.length) await c.execute('INSERT INTO schema_version (version) VALUES (0)')
    for (let i = version; i < MIGRATIONS.length; i++) {
        await c.batch([...MIGRATIONS[i], { sql: 'UPDATE schema_version SET version = ?', args: [i + 1] }], 'write')
        version = i + 1
    }
    return version
}

// Open the database (creating the folder and tables if needed). Safe to call more than once.
async function init() {
    if (client) return client
    if (config.databaseUrl.startsWith('file:')) {
        const file = config.databaseUrl.startsWith('file://') ? fileURLToPath(config.databaseUrl) : config.databaseUrl.slice(5)
        fs.mkdirSync(require('path').dirname(file), { recursive: true })
    }
    client = createClient({ url: config.databaseUrl, authToken: config.databaseAuthToken })
    if (config.databaseUrl.startsWith('file:')) {
        await client.execute('PRAGMA foreign_keys = ON')
        await client.execute('PRAGMA journal_mode = WAL')
    }
    await migrate(client)
    return client
}

const db = () => {
    if (!client) throw new Error('Database not initialised: call init() first')
    return client
}

// Rows come back as array-like objects; turn them into plain objects
const plain = (row) => (row ? Object.fromEntries(Object.entries(row).filter(([k]) => Number.isNaN(Number(k)))) : null)

const all = async (sql, args = []) => (await db().execute({ sql, args })).rows.map(plain)
const get = async (sql, args = []) => plain((await db().execute({ sql, args })).rows[0])
const run = async (sql, args = []) => db().execute({ sql, args })
const batch = async (statements) => db().batch(statements, 'write')

// 24-hex random ids (short, URL-safe, no ordering leaks)
const newId = () => crypto.randomBytes(12).toString('hex')
const now = () => new Date().toISOString()

async function ping() {
    try { await db().execute('SELECT 1'); return true } catch { return false }
}

function close() {
    if (client) { client.close(); client = undefined }
}

module.exports = { init, db, all, get, run, batch, newId, now, ping, close }
