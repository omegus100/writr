// Uploads into the ingest drop zone. Files stream straight to disk (never JSON, never held in
// memory), so a 300 MB Scrivener research folder uploads as easily as a DOCX.
//
//   PUT /api/ingest/files/<relative/path>   body = raw file bytes       (owner)
//       -> 201 { path, size }; 409 if that file already exists (ingest files are never overwritten)
//   GET /api/ingest                                                      (owner)
//       -> { entries: [{ name, type: 'folder'|'file' }] }  top level of the drop zone
//
// A folder upload is one PUT per file, keeping its relative path ("The Long Road/Draft 1/ch1.docx").
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { pipeline } = require('stream/promises')
const { Transform } = require('stream')
const express = require('express')
const config = require('../config')
const { requireOwner } = require('../lib/auth')

const router = express.Router()

// "a/b/c.docx" -> safe absolute path inside ingest/, or null. Rejects "..", absolute paths, drive
// letters, NUL bytes and hidden-system junk, so an upload can never escape the drop zone.
function safeTarget(rel) {
    const parts = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean)
    if (!parts.length) return null
    for (const p of parts) {
        if (p === '.' || p === '..' || p.includes('\0') || /^[a-zA-Z]:$/.test(p)) return null
    }
    const target = path.resolve(config.ingestDir, ...parts)
    const root = path.resolve(config.ingestDir) + path.sep
    return target.startsWith(root) ? target : null
}

// Counts bytes and aborts the stream past the limit
function sizeLimit(max) {
    let seen = 0
    return new Transform({
        transform(chunk, enc, done) {
            seen += chunk.length
            if (seen > max) return done(Object.assign(new Error('Upload too large'), { status: 413 }))
            done(null, chunk)
        },
    })
}

router.put('/files/{*rel}', requireOwner, async (req, res) => {
    const rel = [].concat(req.params.rel || []).join('/')
    const target = safeTarget(rel)
    if (!target) return res.status(400).json({ message: 'That file path isn’t allowed.' })
    if (fs.existsSync(target)) return res.status(409).json({ message: 'A file with that name is already in the drop zone.' })

    // Write to a temp name first and rename at the end: a cancelled upload never leaves half a file
    // where the importer would pick it up.
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temp = `${target}.${crypto.randomBytes(4).toString('hex')}.uploading`
    try {
        await pipeline(req, sizeLimit(config.maxUploadBytes), fs.createWriteStream(temp, { flags: 'wx' }))
        if (fs.existsSync(target)) throw Object.assign(new Error('exists'), { status: 409 })
        fs.renameSync(temp, target)
        res.status(201).json({ path: path.relative(config.ingestDir, target).split(path.sep).join('/'), size: fs.statSync(target).size })
    } catch (err) {
        fs.rmSync(temp, { force: true })
        if (err.status === 413) return res.status(413).json({ message: 'That upload is too large.' })
        if (err.status === 409) return res.status(409).json({ message: 'A file with that name is already in the drop zone.' })
        if (!res.headersSent && !req.destroyed) {
            console.error('Upload failed:', err)
            res.status(500).json({ message: 'Upload failed.' })
        }
    }
})

router.get('/', requireOwner, (req, res) => {
    let entries = []
    try {
        entries = fs.readdirSync(config.ingestDir, { withFileTypes: true })
            .filter((d) => !d.name.startsWith('.') && !d.name.endsWith('.uploading'))
            .map((d) => ({ name: d.name, type: d.isDirectory() ? 'folder' : 'file' }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    } catch { /* no drop zone yet */ }
    res.json({ entries })
})

module.exports = router
