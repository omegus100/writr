// XML reading (.scrivx binders, EPUB OPF/NCX/nav, DOCX core.xml) via @xmldom/xmldom, which runs
// the same in Node and in a phone WebView. Helpers match on local names so namespace prefixes
// (dc:, opf:, dcterms:) don't matter.
const { DOMParser } = require('@xmldom/xmldom')

function parseXml(text) {
    let fatal = null
    const doc = new DOMParser({
        errorHandler: {
            warning() {},
            error() {},
            fatalError(msg) { fatal = msg },
        },
    }).parseFromString(String(text).replace(/^﻿/, ''), 'text/xml')
    if (fatal || !doc || !doc.documentElement) throw new Error(`Invalid XML: ${fatal || 'no root element'}`)
    return doc
}

const localName = (node) => node.localName || String(node.nodeName || '').split(':').pop()

// Direct element children, optionally only those with this local name
function children(el, name) {
    const out = []
    if (!el) return out
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (!name || localName(n) === name)) out.push(n)
    }
    return out
}

const child = (el, name) => children(el, name)[0] || null

// All descendant elements with this local name, in document order
function descendants(el, name) {
    const out = []
    const walk = (node) => {
        for (let n = node.firstChild; n; n = n.nextSibling) {
            if (n.nodeType !== 1) continue
            if (localName(n) === name) out.push(n)
            walk(n)
        }
    }
    if (el) walk(el)
    return out
}

const textOf = (el) => (el ? String(el.textContent || '').trim() : '')
const attr = (el, name) => {
    if (!el || !el.attributes) return null
    for (let i = 0; i < el.attributes.length; i++) {
        const a = el.attributes[i]
        if (a.name === name || localName(a) === name) return a.value
    }
    return null
}

module.exports = { parseXml, children, child, descendants, textOf, attr, localName }
