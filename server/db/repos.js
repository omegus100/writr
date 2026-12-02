// Users and settings. Plain objects in, plain objects out (API shape: _id, camelCase).
// Project/draft storage lives in server/import/store.js (written by the importer).
const { get, run, newId, now } = require('./index')

// ---------- users ----------

const toUser = (r, withHash = false) => r && ({
    _id: r.id,
    email: r.email,
    name: r.name || undefined,
    role: r.role,
    tokenVersion: Number(r.token_version) || 0,
    createdAt: r.created_at,
    ...(withHash ? { passwordHash: r.password_hash } : {}),
})

const users = {
    count: async () => Number((await get('SELECT COUNT(*) n FROM users')).n),
    byId: async (id) => toUser(await get('SELECT * FROM users WHERE id = ?', [id])),
    byEmail: async (email, withHash = false) => toUser(await get('SELECT * FROM users WHERE email = ?', [String(email).trim().toLowerCase()]), withHash),
    async create({ email, passwordHash, role = 'owner', name, id, createdAt, tokenVersion = 0 }) {
        const row = [id || newId(), String(email).trim().toLowerCase(), name || null, passwordHash, role, tokenVersion, createdAt || now()]
        await run('INSERT INTO users (id, email, name, password_hash, role, token_version, created_at) VALUES (?,?,?,?,?,?,?)', row)
        return users.byId(row[0])
    },
    setPassword: (id, passwordHash) => run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [passwordHash, id]),
    bumpTokenVersion: (id) => run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [id]),
    remove: (email) => run('DELETE FROM users WHERE email = ?', [String(email).toLowerCase()]),
}

// ---------- settings (one row, a JSON object) ----------

const settings = {
    async get() {
        const r = await get('SELECT data FROM settings WHERE id = 1')
        try { return JSON.parse(r?.data || '{}') || {} } catch { return {} }
    },
    // Shallow-merge `patch` into the settings and return the result
    async update(patch) {
        const data = { ...(await settings.get()), ...patch }
        await run('INSERT INTO settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', [JSON.stringify(data)])
        return data
    },
}

module.exports = { users, settings }
