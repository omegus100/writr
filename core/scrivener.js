// Scrivener projects (.scriv folders), versions 2 and 3.
//
//   Scrivener 3:  <name>.scrivx + Files/Data/<UUID>/content.rtf (notes.rtf, synopsis.txt)
//                 Snapshots/<UUID>.snapshots/ or Snapshots/<UUID>/  (index.xml + one .rtf per snapshot)
//   Scrivener 2:  project.scrivx + Files/Docs/<ID>.rtf (<ID>_notes.rtf, <ID>_synopsis.txt)
//                 Snapshots/<ID>.snapshots/
//
// The .scrivx binder gives order, titles and folder structure. Input is a list of files with lazy
// readers, so nothing is loaded that isn't needed (research PDFs can be large).
//
//   parseScrivener({ files: [{ path, read(), mtime }], compiled })  (paths relative to the .scriv)
//   -> { version, draft, sections, warnings }
//      draft:    { title, date, documents: [{ title, depth, kind, html, text, words, synopsis, notes, meta, snapshots }] } | null
//      sections: [{ title, category, flagged, reason, entries: [{ title, html?, text?, file?, ext? }] }]
const { parseXml, children, child, descendants, textOf, attr } = require('./lib/xml')
const { rtfToHtml } = require('./lib/rtf')
const { decodeText, countWords, extname, naturalCompare } = require('./lib/text')
const { matchName } = require('./classify')
const JSZip = require('jszip')

// "2019-01-05 10:22:31 +0000" (Scrivener) -> ISO
function scrivDate(value) {
    if (!value) return null
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-]\d{2}):?(\d{2})?/.exec(String(value).trim())
    const t = m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4] || '00'}`) : Date.parse(value)
    return Number.isNaN(t) ? null : new Date(t).toISOString()
}

// Snapshot file names in Scrivener 3: "2019-01-05-10-22-31-0000.rtf"
function dateFromSnapshotName(name) {
    const m = /(\d{4})-(\d{2})-(\d{2})[-_ ](\d{2})[-.](\d{2})[-.](\d{2})(?:[-_ ]?([+-]?\d{4}))?/.exec(name)
    if (!m) return null
    const [, y, mo, d, h, mi, s, tz] = m
    const offset = tz ? `${tz.startsWith('-') ? '-' : '+'}${tz.replace(/^[+-]/, '').slice(0, 2)}:${tz.slice(-2)}` : 'Z'
    const t = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`)
    return Number.isNaN(t) ? null : new Date(t).toISOString()
}

const SKIP_FOLDER = /^(template sheets?|templates?)$/i
// Scrivener 2 files that sit next to a document but aren't its content
const SIDECAR = /(_notes|_synopsis)\.|\.(links|comments|footnotes|indexes|checksum|styles|xml|ini|txt)$/i

// The binder XML: the .scrivx file, or, when a copy lost it, the zipped copy Scrivener keeps in
// Files/binder.autosave or Files/binder.backup. -> { text, file, restoredFrom } | null
async function findBinder(files) {
    const scrivx = files.find((f) => !f.path.includes('/') && /\.scrivx$/i.test(f.path))
    if (scrivx) return { text: decodeText(await scrivx.read()), file: scrivx, restoredFrom: null }
    const backups = files.filter((f) => /^files\/binder\.(autosave|backup)$/i.test(f.path)).sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
    for (const backup of backups) {
        try {
            const zip = await JSZip.loadAsync(await backup.read())
            const name = Object.keys(zip.files).find((n) => /\.scrivx$/i.test(n))
            if (name) return { text: await zip.file(name).async('string'), file: backup, restoredFrom: backup.path }
        } catch { /* not a zip (older Scrivener): try the next one */ }
    }
    return null
}

// No binder at all (a partial copy): the document files are still readable, in file-number order
// (v2) or file-date order (v3), but without titles or structure.
async function withoutBinder(files, warnings) {
    const v2 = files.map((f) => ({ f, m: /^files\/docs\/(\d+)\.rtf$/i.exec(f.path) })).filter((x) => x.m)
        .sort((a, b) => Number(a.m[1]) - Number(b.m[1])).map((x) => ({ file: x.f, key: x.m[1], dir: 'files/docs/', v: 2 }))
    const v3 = files.map((f) => ({ f, m: /^files\/data\/([^/]+)\/content\.rtf$/i.exec(f.path) })).filter((x) => x.m)
        .sort((a, b) => (a.f.mtime || 0) - (b.f.mtime || 0)).map((x) => ({ file: x.f, key: x.m[1], dir: `files/data/${x.m[1].toLowerCase()}/`, v: 3 }))
    const found = v2.length ? v2 : v3
    const version = v2.length ? 2 : v3.length ? 3 : files.some((f) => /^files\/data\//i.test(f.path)) ? 3 : 2
    if (!found.length) {
        warnings.push('No binder file, no backup copy of it, and no document text: nothing to import from this Scrivener project')
        return { version, draft: null, sections: [], warnings }
    }
    const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]))
    const documents = []
    let latest = null
    for (const { file, key, dir, v } of found) {
        const body = rtfToHtml(decodeText(await file.read()))
        const syn = byPath.get(v === 2 ? `${dir}${key}_synopsis.txt` : `${dir}synopsis.txt`)
        const notesFile = byPath.get(v === 2 ? `${dir}${key}_notes.rtf` : `${dir}notes.rtf`)
        const notes = notesFile ? rtfToHtml(decodeText(await notesFile.read())).text : ''
        const date = file.mtime ? new Date(file.mtime).toISOString() : null
        if (date && (!latest || date > latest)) latest = date
        documents.push({
            key, title: `Document ${key.length > 8 ? documents.length + 1 : key}`, depth: 0, kind: 'chapter',
            html: body.html, text: body.text, words: countWords(body.text),
            synopsis: syn ? decodeText(await syn.read()).trim() || null : null, notes: notes || null,
            meta: {}, snapshots: [],
        })
    }
    warnings.push(`No binder file and no backup copy of it: ${documents.length} document${documents.length === 1 ? '' : 's'} imported in file order, without titles (this looks like an incomplete copy of a Scrivener project)`)
    return { version, draft: { title: 'Manuscript', date: latest, dateSource: 'file', documents, untitled: true }, sections: [], warnings }
}

async function parseScrivener({ files, compiled }) {
    const warnings = []
    const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]))
    const found = await findBinder(files)
    if (!found) return withoutBinder(files, warnings)
    if (found.restoredFrom) warnings.push(`No .scrivx binder file: restored it from Scrivener’s own backup copy (${found.restoredFrom})`)
    const scrivx = found.file

    const doc = parseXml(found.text)
    const root = doc.documentElement
    const version = files.some((f) => /^files\/data\//i.test(f.path)) ? 3 : files.some((f) => /^files\/docs\//i.test(f.path)) ? 2 : (/^[2-9]/.test(attr(root, 'Version') || '') ? 3 : 2)

    // Labels, status and keyword names, so document metadata reads as words rather than ids
    const names = (container, itemName) => {
        const map = new Map()
        for (const el of descendants(container, itemName)) {
            const id = attr(el, 'ID')
            if (id != null) map.set(id, textOf(child(el, 'Title')) || textOf(el))
        }
        return map
    }
    const labels = names(child(root, 'LabelSettings'), 'Label')
    const statuses = names(child(root, 'StatusSettings'), 'Status')
    const keywordNames = names(child(root, 'Keywords') || child(root, 'ProjectKeywords'), 'Keyword')

    // Files belonging to one binder item
    const keyOf = (item) => (version === 3 ? attr(item, 'UUID') : attr(item, 'ID'))
    const fileFor = (key, kind) => {
        if (!key) return null
        if (version === 3) {
            const dir = `files/data/${key.toLowerCase()}/`
            if (kind === 'content') return files.find((f) => f.path.toLowerCase().startsWith(dir) && /^content\./i.test(f.path.slice(dir.length)))
            return byPath.get(`${dir}${kind === 'notes' ? 'notes.rtf' : 'synopsis.txt'}`)
        }
        const base = `files/docs/${key.toLowerCase()}`
        // 12.rtf, or 12.pdf / 12.jpg for research; never the sidecar files (12.links, 12.comments...)
        if (kind === 'content') return byPath.get(`${base}.rtf`) || files.find((f) => f.path.toLowerCase().startsWith(`${base}.`) && !SIDECAR.test(f.path))
        return byPath.get(kind === 'notes' ? `${base}_notes.rtf` : `${base}_synopsis.txt`)
    }
    const snapshotFiles = (key) => {
        if (!key) return []
        const k = key.toLowerCase()
        return files.filter((f) => {
            const p = f.path.toLowerCase()
            if (!p.startsWith('snapshots/')) return false
            const dir = p.split('/')[1] || ''
            return dir === k || dir === `${k}.snapshots`
        })
    }

    const rtf = async (file) => (file ? rtfToHtml(decodeText(await file.read())) : null)

    async function readSnapshots(key) {
        const list = snapshotFiles(key)
        if (!list.length) return []
        // index.xml (when present) has the dates and titles
        const info = new Map()
        const index = list.find((f) => /index\.xml$/i.test(f.path))
        if (index) {
            try {
                const x = parseXml(decodeText(await index.read()))
                for (const el of descendants(x, 'Snapshot')) {
                    const fileName = attr(el, 'File') || textOf(child(el, 'File')) || textOf(child(el, 'Path'))
                    const date = scrivDate(attr(el, 'Date') || textOf(child(el, 'Date')))
                    const title = attr(el, 'Title') || textOf(child(el, 'Title')) || null
                    if (fileName) info.set(fileName.toLowerCase(), { date, title })
                }
            } catch { warnings.push(`Snapshot index for ${key} is unreadable; using file names for dates`) }
        }
        const snaps = []
        for (const f of list.filter((x) => /\.rtf$/i.test(x.path)).sort((a, b) => naturalCompare(a.path, b.path))) {
            const name = f.path.split('/').pop()
            const meta = info.get(name.toLowerCase()) || {}
            const out = await rtf(f)
            snaps.push({ date: meta.date || dateFromSnapshotName(name), title: meta.title || null, html: out.html, text: out.text, words: countWords(out.text) })
        }
        return snaps.sort((a, b) => String(a.date).localeCompare(String(b.date)))
    }

    const metaOf = (item) => {
        const md = child(item, 'MetaData')
        const label = labels.get(textOf(child(md, 'LabelID')))
        const status = statuses.get(textOf(child(md, 'StatusID')))
        const keywords = children(child(item, 'Keywords'), 'KeywordID').map((k) => keywordNames.get(textOf(k)) || textOf(k))
        const include = textOf(child(md, 'IncludeInCompile'))
        const meta = { type: attr(item, 'Type') }
        if (label && label !== 'No Label') meta.label = label
        if (status && status !== 'No Status') meta.status = status
        if (keywords.length) meta.keywords = keywords
        if (include) meta.includeInCompile = /^yes$/i.test(include)
        const created = scrivDate(attr(item, 'Created'))
        const modified = scrivDate(attr(item, 'Modified'))
        if (created) meta.created = created
        if (modified) meta.modified = modified
        return meta
    }

    // Walk a binder subtree in order: [{ item, depth, hasChildren }]
    const flatten = (items, depth = 0, out = []) => {
        for (const item of items) {
            const kids = children(child(item, 'Children'), 'BinderItem')
            out.push({ item, depth, hasChildren: kids.length > 0 })
            flatten(kids, depth + 1, out)
        }
        return out
    }

    const binder = child(root, 'Binder')
    const top = children(binder, 'BinderItem')
    const draftRoot = top.find((i) => attr(i, 'Type') === 'DraftFolder')

    // ----- draft (Manuscript folder) -----
    let draft = null
    if (draftRoot) {
        const documents = []
        let latest = scrivDate(attr(draftRoot, 'Modified'))
        for (const { item, depth, hasChildren } of flatten(children(child(draftRoot, 'Children'), 'BinderItem'))) {
            const key = keyOf(item)
            const content = fileFor(key, 'content')
            const isText = !content || /\.rtf$/i.test(content.path)
            const body = isText ? await rtf(content) : null
            const notes = await rtf(fileFor(key, 'notes'))
            const synopsisFile = fileFor(key, 'synopsis')
            const synopsis = synopsisFile ? decodeText(await synopsisFile.read()).trim() : ''
            const meta = metaOf(item)
            if (meta.modified && (!latest || meta.modified > latest)) latest = meta.modified
            if (!isText) warnings.push(`Manuscript item “${textOf(child(item, 'Title'))}” is a ${extname(content.path)} file; not included in the EPUB`)
            documents.push({
                key,
                title: textOf(child(item, 'Title')) || 'Untitled',
                depth,
                kind: hasChildren || attr(item, 'Type') === 'Folder' ? 'chapter' : depth === 0 ? 'chapter' : 'scene',
                html: body?.html || '',
                text: body?.text || '',
                words: countWords(body?.text || ''),
                synopsis: synopsis || null,
                notes: notes?.text ? notes.text : null,
                meta,
                snapshots: await readSnapshots(key),
            })
        }
        draft = {
            title: textOf(child(draftRoot, 'Title')) || 'Manuscript',
            date: latest || (scrivx.mtime ? new Date(scrivx.mtime).toISOString() : null),
            dateSource: latest ? 'scrivener' : 'file',
            documents,
        }
    } else {
        warnings.push('No Manuscript/Draft folder in the binder')
    }

    // ----- everything else: research, trash, characters, places... -----
    const sections = []
    for (const item of top) {
        if (item === draftRoot) continue
        const type = attr(item, 'Type')
        const title = textOf(child(item, 'Title')) || 'Untitled'
        if (SKIP_FOLDER.test(title)) continue
        let category
        let flagged = false
        let reason
        if (type === 'ResearchFolder') { category = 'research'; reason = 'Scrivener Research folder' } else if (type === 'TrashFolder') { category = 'ideas'; flagged = true; reason = 'Scrivener Trash (cut scenes)' } else {
            const rule = matchName(title, compiled)
            if (rule && rule.category !== 'draft') { category = rule.category; flagged = rule.flag; reason = `Scrivener folder “${title}”` } else { category = 'misc'; flagged = true; reason = `Scrivener folder “${title}”: no matching category` }
        }
        const entries = []
        for (const { item: it, depth } of flatten([item])) {
            if (depth === 0 && children(child(item, 'Children'), 'BinderItem').length && !fileFor(keyOf(it), 'content')) continue // the folder itself, no text
            const key = keyOf(it)
            const content = fileFor(key, 'content')
            const entryTitle = textOf(child(it, 'Title')) || 'Untitled'
            const notes = await rtf(fileFor(key, 'notes'))
            const synopsisFile = fileFor(key, 'synopsis')
            const synopsis = synopsisFile ? decodeText(await synopsisFile.read()).trim() : ''
            if (content && !/\.rtf$/i.test(content.path)) {
                entries.push({ title: entryTitle, file: content, ext: extname(content.path), notes: notes?.text || null, synopsis: synopsis || null })
            } else {
                const body = await rtf(content)
                if (!body?.text && !notes?.text && !synopsis) continue
                entries.push({ title: entryTitle, html: body?.html || '', text: body?.text || '', notes: notes?.text || null, synopsis: synopsis || null })
            }
        }
        if (entries.length) sections.push({ title, category, flagged, reason, entries })
    }

    return { version, draft, sections, warnings }
}

module.exports = { parseScrivener, scrivDate, dateFromSnapshotName }
