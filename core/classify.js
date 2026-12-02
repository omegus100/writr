// Classify files by their path, and group a project's files into draft units and items.
//
// Rules come from /data/config/import-rules.json (DEFAULT_RULES below is written there on first
// --apply so the writer can edit it). Matching is on whole words of a file or folder name,
// case-insensitive, with simple plurals ("character" matches "Characters").
const { nameTokens, extname, naturalCompare, basename } = require('./lib/text')
const { MANUSCRIPT_FORMATS, UNSUPPORTED_DOCS } = require('./manuscript')

const DEFAULT_CATEGORIES = ['outlines', 'characters', 'world', 'ideas', 'research', 'misc']

// Order matters: the first rule that matches a name wins. Specific categories come before "draft"
// so "Final outline" is an outline and "Cut scenes from draft 2" is ideas.
const DEFAULT_RULES = {
    version: 1,
    rules: [
        { category: 'outlines', words: ['outline', 'synopsis', 'synopses', 'beat sheet', 'treatment'] },
        { category: 'characters', words: ['character', 'cast'] },
        { category: 'world', words: ['world', 'worldbuilding', 'setting', 'places', 'lore', 'timeline'] },
        { category: 'ideas', words: ['idea', 'brainstorm', 'scraps', 'cut', 'deleted'] },
        { category: 'research', words: ['research', 'reference'] },
        { category: 'draft', words: ['draft', 'final', 'revision', 'rewrite', 'rewritten', 'manuscript'], patterns: ['^v\\d+$'] },
        // "notes" is a guess: usually world notes, so it's flagged for review
        { category: 'world', words: ['notes'], flag: true, reason: 'notes folder: guessed world' },
        { category: 'misc', words: ['misc'] },
    ],
    // Files with these extensions are research unless a name rule says otherwise
    extensions: {
        research: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.heic', '.svg',
            '.url', '.webloc', '.desktop', '.html', '.htm', '.mht', '.mhtml', '.webarchive'],
    },
    // Never imported: OS and editor junk
    ignore: ['.ds_store', 'thumbs.db', 'desktop.ini', '~$*', '._*', '*.tmp', '*.bak~', '.~lock.*', '*.uploading'],
}

// Rules config -> matchers. "beat sheet" -> ['beat', 'sheet']; plurals are handled in tokenMatches.
// baseCategories: the writer's default categories (config/categories.json); rule categories are added.
function compileRules(config = DEFAULT_RULES, baseCategories = DEFAULT_CATEGORIES) {
    const rules = (config.rules || []).map((r) => ({
        category: r.category,
        flag: Boolean(r.flag),
        reason: r.reason || null,
        words: (r.words || []).map((w) => nameTokens(w)).filter((t) => t.length),
        patterns: (r.patterns || []).map((p) => new RegExp(p, 'i')),
    }))
    const extensions = new Map()
    for (const [category, exts] of Object.entries(config.extensions || {})) {
        for (const e of exts) extensions.set(e.toLowerCase(), category)
    }
    const ignore = (config.ignore || []).map((g) => new RegExp(`^${g.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`))
    const categories = [...new Set([...baseCategories, ...rules.map((r) => r.category).filter((c) => c !== 'draft')])]
    return { rules, extensions, ignore, categories }
}

// token "characters" matches word "character"; "draft2" matches "draft"
const tokenMatches = (token, word) =>
    token === word || token === `${word}s` || token === `${word}es` || new RegExp(`^${word}\\d+$`).test(token)

function matchName(name, compiled) {
    const tokens = nameTokens(name)
    for (const rule of compiled.rules) {
        const hit = rule.words.some((w) => tokens.some((_, i) => w.every((part, k) => tokens[i + k] && tokenMatches(tokens[i + k], part))))
            || rule.patterns.some((re) => tokens.some((t) => re.test(t)))
        if (hit) return rule
    }
    return null
}

const isIgnored = (path, compiled) => path.split('/').some((seg) => compiled.ignore.some((re) => re.test(seg.toLowerCase())))
const isScrivFolder = (seg) => /\.scriv$/i.test(seg)
const isManuscriptFile = (name) => Boolean(MANUSCRIPT_FORMATS[extname(name)])
const looksLikeChapter = (name) => /\b(chapter|ch|prologue|epilogue|part|scene)\b|^\d+\b/i.test(basename(name))
const CONTAINER_NAMES = new Set(['drafts', 'manuscripts', 'versions', 'draft', 'manuscript'])

// One path (relative to the project root) -> { category, flagged, reason, draftFolder }
// draftFolder: the folder that makes this file part of a multi-file draft, if any.
function classifyPath(path, compiled) {
    const segs = path.split('/')
    const file = segs[segs.length - 1]
    const folders = segs.slice(0, -1)

    let draftFolder = null
    for (let k = 0; k < folders.length; k++) {
        const rule = matchName(folders[k], compiled)
        if (!rule) continue
        if (rule.category === 'draft') {
            draftFolder = folders.slice(0, k + 1).join('/')
            continue // a deeper folder ("Draft 2/Notes") can still say otherwise
        }
        return { category: rule.category, flagged: rule.flag, reason: rule.reason || `folder “${folders[k]}”`, draftFolder: null }
    }

    const fileRule = matchName(file, compiled)
    if (fileRule && fileRule.category !== 'draft') {
        return { category: fileRule.category, flagged: fileRule.flag, reason: fileRule.reason || 'file name', draftFolder: null }
    }
    if (isManuscriptFile(file) && (draftFolder || fileRule)) {
        return { category: 'draft', flagged: false, reason: draftFolder ? `folder “${basename(draftFolder)}”` : 'file name', draftFolder }
    }
    const extCategory = compiled.extensions.get(extname(file))
    if (extCategory) return { category: extCategory, flagged: false, reason: 'file type', draftFolder: null }
    if (fileRule?.category === 'draft' || draftFolder) {
        // a draft-named file we can't read (old .doc, .pages) or a stray file inside a draft folder
        const unreadable = UNSUPPORTED_DOCS.has(extname(file))
        return { category: 'misc', flagged: true, reason: unreadable ? `can’t read ${extname(file)} files yet` : 'non-manuscript file in a draft folder', draftFolder: null }
    }
    return { category: 'misc', flagged: true, reason: 'no clue in the name', draftFolder: null }
}

// Group a project's files.
//   files: [{ path, ... }] relative to the project root
// -> {
//   drafts:    [{ key, title, files: [file], folder }]   one per draft file or draft folder
//   scrivener: [{ key, title, root, files: [file with path relative to the .scriv] }]
//   items:     [{ file, category, flagged, reason }]
//   ignored:   [file]
// }
function groupProject(files, compiled) {
    const out = { drafts: [], scrivener: [], items: [], ignored: [] }
    const scrivs = new Map()
    const draftFiles = []

    for (const file of [...files].sort((a, b) => naturalCompare(a.path, b.path))) {
        if (isIgnored(file.path, compiled)) { out.ignored.push(file); continue }
        const segs = file.path.split('/')
        const scrivAt = segs.findIndex(isScrivFolder)
        if (scrivAt >= 0) {
            // a .scriv is one unit: never walked like normal folders
            const root = segs.slice(0, scrivAt + 1).join('/')
            if (!scrivs.has(root)) scrivs.set(root, { key: root, title: segs[scrivAt].replace(/\.scriv$/i, ''), root, files: [] })
            scrivs.get(root).files.push({ ...file, path: segs.slice(scrivAt + 1).join('/') })
            continue
        }
        const c = classifyPath(file.path, compiled)
        if (c.category === 'draft') draftFiles.push({ file, folder: c.draftFolder })
        else out.items.push({ file, category: c.category, flagged: c.flagged, reason: c.reason })
    }
    out.scrivener = [...scrivs.values()]

    // Draft folders: one draft per folder, unless the folder is a container of drafts
    // ("Drafts/v1.docx, Drafts/v2.docx"), in which case each child is its own draft.
    const byFolder = new Map()
    for (const d of draftFiles) {
        if (!d.folder) { out.drafts.push({ key: d.file.path, title: d.file.path, files: [d.file], folder: null }); continue }
        if (!byFolder.has(d.folder)) byFolder.set(d.folder, [])
        byFolder.get(d.folder).push(d.file)
    }
    for (const [folder, list] of byFolder) {
        const depth = folder.split('/').length
        // direct children of the folder: files, and first-level subfolders
        const childNames = [...new Set(list.map((f) => f.path.split('/')[depth]))]
        // "Draft 1/Draft 1 - Chapter 3.docx" is a chapter, not a nested draft
        const draftNamed = childNames.filter((n) => matchName(n, compiled)?.category === 'draft' && !looksLikeChapter(n))
        const container = draftNamed.length >= 2
            || (CONTAINER_NAMES.has(basename(folder).toLowerCase()) && childNames.length >= 2 && !childNames.some(looksLikeChapter))
        if (!container) {
            out.drafts.push({ key: folder, title: folder, files: list, folder })
            continue
        }
        for (const name of childNames) {
            const key = `${folder}/${name}`
            const members = list.filter((f) => f.path === key || f.path.startsWith(`${key}/`))
            out.drafts.push({ key, title: key, files: members, folder: members.length === 1 && members[0].path === key ? null : key })
        }
    }
    out.drafts.sort((a, b) => naturalCompare(a.key, b.key))
    return out
}

module.exports = { DEFAULT_RULES, DEFAULT_CATEGORIES, compileRules, matchName, classifyPath, groupProject, isIgnored, isManuscriptFile }
