// Read-only scan of an ingest folder: which projects it holds, their files, sizes, dates and hashes.
// Never writes, renames or touches a source file (originals are never modified).
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const toPosix = (p) => p.split(path.sep).join('/')

// All regular files under dir (symlinks are skipped: they could point outside the folder)
function walk(dir, base = dir, out = []) {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (err) {
        out.unreadable = (out.unreadable || []).concat(`${toPosix(path.relative(base, dir)) || '.'}: ${err.code || err.message}`)
        return out
    }
    for (const e of entries) {
        const abs = path.join(dir, e.name)
        if (e.isSymbolicLink()) continue
        if (e.isDirectory()) walk(abs, base, out)
        else if (e.isFile()) {
            const st = fs.statSync(abs)
            out.push({ path: toPosix(path.relative(base, abs)), abs, size: st.size, mtime: st.mtimeMs })
        }
    }
    return out
}

function hashFile(abs) {
    return new Promise((resolve, reject) => {
        const h = crypto.createHash('sha256')
        fs.createReadStream(abs).on('error', reject).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex')))
    })
}

// Attach a hash and a lazy reader to each file (core reads bytes only when it needs them)
async function prepare(files) {
    for (const f of files) {
        f.hash = await hashFile(f.abs)
        f.read = async () => new Uint8Array(await fs.promises.readFile(f.abs))
    }
    return files
}

const HIDDEN = (name) => name.startsWith('.') || /^(thumbs\.db|desktop\.ini|\$recycle\.bin|#recycle|@eadir)$/i.test(name) || name.endsWith('.uploading')

// source: an ingest folder (each top-level folder or loose file = one project), or with
// single: true, one project folder.
// -> [{ key, title, root, prefix, files }]
//   key:    the top-level name, which identifies the project on re-import
//   prefix: prepended to file paths to make them relative to the scanned folder (source paths)
async function scanSource(source, { single = false } = {}) {
    const root = path.resolve(source)
    const st = fs.statSync(root)
    if (!st.isDirectory()) {
        // a single loose file passed directly
        const file = { path: path.basename(root), abs: root, size: st.size, mtime: st.mtimeMs }
        return [{ key: path.basename(root), title: titleOf(path.basename(root), false), root: path.dirname(root), prefix: '', files: await prepare([file]) }]
    }
    if (single) {
        const files = walk(root)
        return [{ key: path.basename(root), title: path.basename(root), root, prefix: `${path.basename(root)}/`, files: await prepare(files), unreadable: files.unreadable }]
    }
    const projects = []
    for (const e of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
        if (HIDDEN(e.name) || e.isSymbolicLink()) continue
        const abs = path.join(root, e.name)
        if (e.isFile()) {
            const s = fs.statSync(abs)
            projects.push({ key: e.name, title: titleOf(e.name, false), root, prefix: '', files: await prepare([{ path: e.name, abs, size: s.size, mtime: s.mtimeMs }]) })
        } else if (e.isDirectory()) {
            // A top-level .scriv is a project of its own; keep "<name>.scriv/" in its paths so the
            // grouping step sees it as one Scrivener unit.
            const isScriv = /\.scriv$/i.test(e.name)
            const files = isScriv ? walk(abs, root) : walk(abs)
            projects.push({ key: e.name, title: titleOf(e.name, true), root: isScriv ? root : abs, prefix: isScriv ? '' : `${e.name}/`, files: await prepare(files), unreadable: files.unreadable })
        }
    }
    return projects
}

const titleOf = (name, isDir) => (isDir ? name.replace(/\.scriv$/i, '') : name.replace(/\.[^.]+$/, '')).replace(/_+/g, ' ').trim() || name

module.exports = { scanSource, hashFile, walk }
