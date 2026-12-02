// First-run setup on a NAS: while no account exists, the server prints a one-time setup code in its
// log. Whoever can read the container's log (the NAS admin) can create the owner account from the
// sign-in page with it; someone else on the network can't. The code changes on every restart and
// stops working once an account exists.
const crypto = require('crypto')

// No 0/O/1/I/L: easy to read off a log and type
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
let code = null

function newCode() {
    const chars = Array.from(crypto.randomBytes(12), (b) => ALPHABET[b % ALPHABET.length]).join('')
    return chars.match(/.{4}/g).join('-')
}

// Called at startup when there are no accounts: make a code and print it
function announce() {
    code = newCode()
    const line = '='.repeat(64)
    console.log(`\n${line}\n  No account yet. Open the app's sign-in page and use this setup code:\n\n      ${code}\n\n  (It changes when the server restarts.)\n${line}\n`)
    return code
}

const normalize = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

function check(input) {
    if (!code) return false
    const a = Buffer.from(normalize(input))
    const b = Buffer.from(normalize(code))
    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function clear() { code = null }

module.exports = { announce, check, clear }
