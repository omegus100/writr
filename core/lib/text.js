// Small text helpers shared by every parser. No I/O.

// A word: letters/digits, allowing inner apostrophes and hyphens ("don't", "well-known").
const WORD = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu

const countWords = (text) => (String(text || '').match(WORD) || []).length

// Lowercased words, with curly apostrophes folded, for comparison
const words = (text) => (String(text || '').toLowerCase().replace(/’/g, "'").match(WORD) || [])

// "Draft 2 (Rewritten Chapters)" -> "draft-2-rewritten-chapters"
function slugify(value, fallback = 'untitled') {
    const slug = String(value || '')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/, '')
    return slug || fallback
}

// "Chapter 2" before "Chapter 10"
const naturalCompare = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' })

const extname = (name) => {
    const base = String(name).split('/').pop()
    const i = base.lastIndexOf('.')
    return i > 0 ? base.slice(i).toLowerCase() : ''
}
const basename = (p) => String(p).split('/').pop()
const stripExt = (name) => {
    const base = basename(name)
    const i = base.lastIndexOf('.')
    return i > 0 ? base.slice(0, i) : base
}

// File name -> display title: "the_long-road v2.docx" -> "the_long-road v2" (underscores to spaces)
const titleFromName = (name) => stripExt(name).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || basename(name)

// Name -> lowercase tokens for rule matching. Splits on punctuation, camelCase and letter/digit
// boundaries except tokens like "v2" (kept whole so the v\d+ rule can see them).
function nameTokens(name) {
    return String(name || '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
}

// Bytes -> string. UTF-8 (with or without BOM), UTF-16 with BOM, else Windows-1252 (old Word/TXT files).
function decodeText(bytes) {
    if (typeof bytes === 'string') return bytes
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2))
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2))
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, '')
    } catch {
        return new TextDecoder('windows-1252').decode(b)
    }
}

module.exports = { countWords, words, slugify, naturalCompare, extname, basename, stripExt, titleFromName, nameTokens, decodeText }
