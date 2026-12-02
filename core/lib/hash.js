// Hashing with Web Crypto (built into Node 19+ and every phone WebView), so core needs no polyfill.

const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')

async function sha256(data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    return toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes))
}

// Fast 32-bit FNV-1a for shingle sets (not for identity: collisions are fine there)
function fnv1a(str) {
    let h = 0x811c9dc5
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i)
        h = Math.imul(h, 0x01000193)
    }
    return h >>> 0
}

module.exports = { sha256, fnv1a }
