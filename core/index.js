// @writer/core: import, parsing and comparison logic shared by the server and (later) the phone
// app. Pure: no Express, no DOM, no file system. Callers pass bytes in and get data back.
const { analyzeProject, finalizePlan, contentHash } = require('./analyze')
const { DEFAULT_RULES, DEFAULT_CATEGORIES, compileRules, classifyPath, groupProject, matchName } = require('./classify')
const { parseManuscript, formatOf, MANUSCRIPT_FORMATS } = require('./manuscript')
const { parseScrivener } = require('./scrivener')
const { compareDrafts } = require('./compare')
const { splitChapters } = require('./chapters')
const { buildEpub, readEpub, epubEntry, resolve: resolveHref } = require('./formats/epub')
const { mdToHtml, txtToHtml } = require('./formats/text')
const { docxToHtml, docxProperties } = require('./formats/docx')
const { readPdf } = require('./formats/pdf')
const { rtfToHtml } = require('./lib/rtf')
const { sha256 } = require('./lib/hash')
const text = require('./lib/text')
const html = require('./lib/html')

module.exports = {
    analyzeProject, finalizePlan, contentHash,
    DEFAULT_RULES, DEFAULT_CATEGORIES, compileRules, classifyPath, groupProject, matchName,
    parseManuscript, formatOf, MANUSCRIPT_FORMATS,
    parseScrivener, compareDrafts, splitChapters,
    buildEpub, readEpub, epubEntry, resolveHref, mdToHtml, txtToHtml, docxToHtml, docxProperties, readPdf, rtfToHtml,
    sha256, text, html,
}
