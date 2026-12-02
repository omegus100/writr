// RTF -> HTML paragraphs (bold, italic, underline, line breaks), plain text, and the document's
// own dates from its \info group.
//
// Written here rather than taken from npm: the permissively licensed RTF parsers available are
// unmaintained and mishandle \uN escapes, which Scrivener uses for every non-ASCII character. A
// manuscript only needs text and basic emphasis, which is a small, well-defined subset of RTF.

// Windows-1252 bytes 0x80-0x9F (the rest of the code page matches Latin-1)
const CP1252 = {
    0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š',
    0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
    0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
}
const byteChar = (b) => CP1252[b] || String.fromCharCode(b)

// Groups whose content is never document text
const SKIP_DESTINATIONS = new Set([
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'headerl', 'headerr', 'headerf',
    'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation', 'themedata', 'colorschememapping',
    'latentstyles', 'datastore', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl',
    'fldinst', 'mmathPr', 'pgdsctbl', 'revtbl', 'filetbl', 'nonshppict', 'shp', 'shpinst', 'bkmkstart',
    'bkmkend', 'expandedcolortbl', 'listtext', 'pntext', 'pntxta', 'pntxtb', 'atnid', 'atnauthor', 'xe', 'tc',
])

const SYMBOLS = {
    emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•',
    emspace: ' ', enspace: ' ', qmspace: ' ', tab: '\t', line: '\n',
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function rtfToHtml(input) {
    const s = typeof input === 'string' ? input : new TextDecoder('latin1').decode(input)
    const n = s.length
    let i = 0

    let state = { b: false, i: false, u: false, skip: false, uc: 1, date: null }
    const stack = []
    let skipChars = 0 // fallback characters still to skip after a \uN
    let groupStart = false // true right after "{": the next control word may name a destination

    const paragraphs = [] // [[{ text, b, i, u }]]
    let runs = []
    const dates = { creatim: {}, revtim: {} }

    const emit = (text) => {
        if (state.skip || !text) return
        const last = runs[runs.length - 1]
        if (last && last.b === state.b && last.i === state.i && last.u === state.u) last.text += text
        else runs.push({ text, b: state.b, i: state.i, u: state.u })
    }
    const endParagraph = () => { paragraphs.push(runs); runs = [] }

    while (i < n) {
        const c = s[i]
        if (c === '{') {
            stack.push({ ...state })
            state = { ...state, date: null }
            groupStart = true
            i++
            continue
        }
        if (c === '}') {
            state = stack.pop() || state
            groupStart = false
            i++
            continue
        }
        if (c === '\r' || c === '\n') { i++; continue }
        if (c !== '\\') {
            // plain text run up to the next special character
            let j = i
            while (j < n && s[j] !== '\\' && s[j] !== '{' && s[j] !== '}' && s[j] !== '\r' && s[j] !== '\n') j++
            let text = s.slice(i, j)
            if (skipChars > 0) {
                const cut = Math.min(skipChars, text.length)
                text = text.slice(cut)
                skipChars -= cut
            }
            emit(text)
            groupStart = false
            i = j
            continue
        }

        // backslash: control symbol or control word
        const next = s[i + 1]
        if (next === undefined) break
        if (!/[a-zA-Z]/.test(next)) {
            i += 2
            if (next === "'") {
                const byte = parseInt(s.slice(i, i + 2), 16)
                i += 2
                if (skipChars > 0) { skipChars--; continue }
                if (!Number.isNaN(byte)) emit(byteChar(byte))
            } else if (next === '*') {
                if (groupStart) state.skip = true // {\* ...} = optional destination we don't know
            } else if (next === '~') emit(' ')
            else if (next === '_') emit('‑')
            else if (next === '-') { /* optional hyphen */ } else if (next === '\\' || next === '{' || next === '}') emit(next)
            else if (next === '\n' || next === '\r') endParagraph() // "\<newline>" = \par
            groupStart = false
            continue
        }

        const m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(s.slice(i, i + 48))
        i += m[0].length
        const word = m[1]
        const param = m[2] !== undefined ? Number(m[2]) : null
        const wasGroupStart = groupStart
        groupStart = false

        // \info dates are read even though the info group is skipped
        if (word === 'creatim' || word === 'revtim') { state.date = word; continue }
        if (state.date && ['yr', 'mo', 'dy', 'hr', 'min'].includes(word)) { dates[state.date][word] = param; continue }

        if (wasGroupStart && SKIP_DESTINATIONS.has(word)) { state.skip = true; continue }
        if (word === 'bin') { i += Math.max(0, param || 0); continue }
        if (state.skip) continue

        switch (word) {
            case 'par': case 'sect': case 'page': endParagraph(); break
            case 'pard': break
            case 'plain': state.b = state.i = state.u = false; break
            case 'b': state.b = param !== 0; break
            case 'i': state.i = param !== 0; break
            case 'ul': state.u = param !== 0; break
            case 'ulnone': state.u = false; break
            case 'uc': state.uc = param ?? 1; break
            case 'u': {
                const code = param < 0 ? param + 65536 : param
                emit(String.fromCharCode(code))
                skipChars = state.uc
                break
            }
            default:
                if (SYMBOLS[word]) emit(SYMBOLS[word])
        }
    }
    if (runs.length) endParagraph()

    const html = []
    const text = []
    for (const para of paragraphs) {
        const plain = para.map((r) => r.text).join('')
        if (!plain.trim()) continue
        text.push(plain.replace(/\t/g, ' ').replace(/[  ]+\n/g, '\n').trim())
        let out = ''
        for (const r of para) {
            let t = esc(r.text).replace(/\n/g, '<br/>').replace(/\t/g, ' ')
            if (r.u) t = `<u>${t}</u>`
            if (r.i) t = `<em>${t}</em>`
            if (r.b) t = `<strong>${t}</strong>`
            out += t
        }
        html.push(`<p>${out.trim()}</p>`)
    }

    const toIso = (d) => (d.yr ? new Date(Date.UTC(d.yr, (d.mo || 1) - 1, d.dy || 1, d.hr || 0, d.min || 0)).toISOString() : null)
    return {
        html: html.join('\n'),
        text: text.join('\n\n'),
        modified: toIso(dates.revtim),
        created: toIso(dates.creatim),
    }
}

module.exports = { rtfToHtml }
