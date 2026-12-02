// All server configuration comes from environment variables (Docker/NAS friendly).
require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true })
const crypto = require('crypto')
const path = require('path')
const { pathToFileURL } = require('url')

const list = (value, fallback) =>
  (value || fallback).split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)

let sessionSecret = process.env.SESSION_SECRET
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex')
  // Only the web server cares; the import CLI never signs anyone in
  if (require.main && /index\.js$/.test(require.main.filename)) {
    console.warn('SESSION_SECRET is not set: using a random one. Sign-ins will reset when the server restarts.')
  }
}

// Where app data lives. Docker mounts a volume here. Layout:
//   ingest/    drop zone (one top-level folder = one project)
//   library/   app-managed project folders (never edited by hand)
//   config/    import rules, category defaults
//   library.db
const dataDir = path.resolve(__dirname, process.env.DATA_DIR || './data')

module.exports = {
  port: Number(process.env.PORT) || 5000,
  dataDir,
  ingestDir: path.join(dataDir, 'ingest'),
  libraryDir: path.join(dataDir, 'library'),
  configDir: path.join(dataDir, 'config'),
  // Your manuscripts folder, mounted read-only (Docker: MANUSCRIPTS_PATH on the NAS -> /manuscripts).
  // When set and not empty, the Import page scans it by default.
  manuscriptsDir: process.env.MANUSCRIPTS_DIR ? path.resolve(process.env.MANUSCRIPTS_DIR) : '',
  // SQLite database: a local file (default, Docker) or a hosted Turso database
  //   file:/data/library.db            local file
  //   libsql://your-db.turso.io        Turso (also set DATABASE_AUTH_TOKEN)
  databaseUrl: process.env.DATABASE_URL || pathToFileURL(path.join(dataDir, 'library.db')).href,
  databaseAuthToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  clientOrigins: list(process.env.CLIENT_ORIGIN, 'http://localhost:3000'),
  sessionSecret,
  sessionDays: Number(process.env.SESSION_DAYS) || 30,
  // Largest single upload into ingest/ (bytes). Manuscripts are small; Scrivener research folders can be big.
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024,
  // When set (Docker), Express also serves the built client from this folder
  clientDist: process.env.CLIENT_DIST ? path.resolve(__dirname, process.env.CLIENT_DIST) : '',
}
