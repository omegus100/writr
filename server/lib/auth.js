// Owner sign-in: scrypt password hashes + HMAC-signed bearer tokens. Node built-ins only.
//
// Tokens go in the Authorization header (not a cookie) so sign-in works when the site and the
// API are on different domains (Netlify + Render) — Safari blocks those cross-site cookies.
const crypto = require('crypto')
const config = require('../config')
const { users: Users } = require('../db/repos')

const b64url = (buf) => Buffer.from(buf).toString('base64url')

async function hashPassword(password) {
    const salt = crypto.randomBytes(16)
    const hash = await new Promise((resolve, reject) =>
        crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))))
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

async function verifyPassword(password, stored) {
    const [scheme, saltHex, hashHex] = String(stored || '').split('$')
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
    const expected = Buffer.from(hashHex, 'hex')
    const actual = await new Promise((resolve, reject) =>
        crypto.scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, (err, key) => (err ? reject(err) : resolve(key))))
    return crypto.timingSafeEqual(actual, expected)
}

const sign = (payload) => b64url(crypto.createHmac('sha256', config.sessionSecret).update(payload).digest())

function signToken(user) {
    const body = b64url(JSON.stringify({
        sub: String(user._id),
        v: user.tokenVersion || 0,
        exp: Date.now() + config.sessionDays * 24 * 60 * 60 * 1000,
    }))
    return `${body}.${sign(body)}`
}

function readToken(token) {
    const [body, signature] = String(token || '').split('.')
    if (!body || !signature) return null
    const expected = sign(body)
    if (signature.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null
    try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
        return payload.exp > Date.now() ? payload : null
    } catch {
        return null
    }
}

// /api/projects/<slug>/files/... and /api/projects/<slug>/drafts/<draft>/epub/...
const FILE_PATH = /^\/api\/projects\/[^/]+\/(files|drafts\/[^/]+\/epub)\//

// ---------- local mode ----------
// Until an owner account exists, someone using the app on this same computer is the owner: no
// sign-in needed to try it. "This computer" means the TCP connection itself comes from loopback
// and no proxy forwarded it (proxies add X-Forwarded-For / Forwarded), so nothing on the network,
// a NAS reverse proxy included, gets in this way. Creating an account turns local mode off.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
let accountExists = false // once true it stays true (accounts aren't deleted while running)

async function localModeAllowed(req) {
    if (process.env.LOCAL_MODE === 'off') return false
    if (!LOOPBACK.has(req.socket?.remoteAddress)) return false
    if (forwarded(req)) return false
    if (accountExists) return false
    try {
        accountExists = (await Users.count()) > 0
    } catch { return false }
    return !accountExists
}

const LOCAL_USER = { id: 'local', email: 'local', name: 'This computer', role: 'owner', local: true }

// ---------- home network mode (TRUST_HOME_NETWORK=on, the NAS default) ----------
// Anyone reaching the app straight from a private address (your home network: 192.168.x.x, 10.x,
// 172.16-31.x, link-local, IPv6 fc00::/7 and fe80::/10) is the owner, account or not. Requests that
// came through a reverse proxy (X-Forwarded-For / Forwarded / X-Real-IP), which is how access from
// outside the home is set up, and connections from public addresses still need to sign in.
const homeNetworkOn = () => /^(on|true|1|yes)$/i.test(process.env.TRUST_HOME_NETWORK || '')

function isPrivateAddress(raw) {
    const ip = String(raw || '').toLowerCase().replace(/^::ffff:/, '')
    const v4 = ip.split('.').map(Number)
    if (v4.length === 4 && v4.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
        const [a, b] = v4
        return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
    }
    return ip === '::1' || /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip)
}

const forwarded = (req) => Boolean(req.get('x-forwarded-for') || req.get('forwarded') || req.get('x-real-ip'))

function homeNetworkAllowed(req) {
    return homeNetworkOn() && !forwarded(req) && isPrivateAddress(req.socket?.remoteAddress)
}

const HOME_USER = { id: 'local', email: 'local', name: 'Home network', role: 'owner', local: true, homeNetwork: true }

// Attaches req.user when a valid token is present (or in local mode). Never blocks.
async function attachUser(req, res, next) {
    const header = req.get('authorization') || ''
    // Library files and EPUB images may carry the token in the URL: an <img> or a file opened in a
    // new tab can't send an Authorization header. Only for GETs of those paths.
    const fromQuery = req.method === 'GET' && typeof req.query.token === 'string' &&
        FILE_PATH.test(req.path) ? req.query.token : ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : fromQuery
    const payload = token && readToken(token)
    if (payload) {
        try {
            const user = await Users.byId(payload.sub)
            if (user && (user.tokenVersion || 0) === payload.v) {
                req.user = { id: String(user._id), email: user.email, name: user.name, role: user.role }
            }
        } catch { /* invalid id: treat as signed out */ }
    }
    if (!req.user && homeNetworkAllowed(req)) req.user = HOME_USER
    if (!req.user && (await localModeAllowed(req))) req.user = LOCAL_USER
    next()
}

// Blocks writes unless the owner is signed in
function requireOwner(req, res, next) {
    if (!req.user) return res.status(401).json({ message: 'Sign in to make changes.' })
    if (req.user.role !== 'owner') return res.status(403).json({ message: 'Only the owner can make changes.' })
    next()
}

// Very small in-memory limiter for login attempts (per IP)
const attempts = new Map()
function loginRateLimit(req, res, next) {
    const key = req.ip
    const now = Date.now()
    const entry = attempts.get(key) || { count: 0, reset: now + 15 * 60 * 1000 }
    if (now > entry.reset) { entry.count = 0; entry.reset = now + 15 * 60 * 1000 }
    if (entry.count >= 10) {
        return res.status(429).json({ message: 'Too many sign-in attempts. Try again in 15 minutes.' })
    }
    entry.count += 1
    attempts.set(key, entry)
    res.on('finish', () => { if (res.statusCode < 400) attempts.delete(key) })
    next()
}

module.exports = { homeNetworkOn, isPrivateAddress, hashPassword, verifyPassword, signToken, readToken, attachUser, requireOwner, loginRateLimit }
