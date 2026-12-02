// Make manuscript HTML safe to show inside the app. The content is the owner's own writing, but
// imported EPUBs and web clippings can carry scripts, so anything active is removed: script and
// embed elements, event handlers, javascript: links, inline styles that could overlay the page.

const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|svg:script|form|select|textarea|button|head|title)\b[\s\S]*?<\/\1\s*>/gi
const DROP_TAGS = /<\/?(script|style|iframe|object|embed|link|meta|base|form|input|select|textarea|button|frame|frameset|applet|html|body|head|title)\b[^>]*>/gi

function cleanAttributes(tag) {
    return tag
        // event handlers: onclick, onload...
        .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        // inline styles (could cover the app or hide text)
        .replace(/\s+style\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        // javascript:, vbscript: and data: (except images) in links and sources
        .replace(/\s+(href|src|xlink:href|action|formaction)\s*=\s*("|')\s*(javascript|vbscript|data(?!:image\/(png|jpe?g|gif|webp)))[^"']*\2/gi, '')
}

function sanitizeHtml(html) {
    return String(html || '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .replace(/<!DOCTYPE[^>]*>/gi, '')
        .replace(DROP_WITH_CONTENT, '')
        .replace(DROP_TAGS, '')
        .replace(/<[a-z][^>]*>/gi, cleanAttributes)
        .trim()
}

// The <body> of a full HTML document, or the fragment as-is
const bodyOf = (html) => (/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(String(html || '')) || [null, html])[1]

module.exports = { sanitizeHtml, bodyOf }
