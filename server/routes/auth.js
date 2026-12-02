const express = require('express')
const { users: Users } = require('../db/repos')
const setup = require('../lib/setup')
const { verifyPassword, hashPassword, signToken, requireOwner, loginRateLimit } = require('../lib/auth')

const router = express.Router()

const publicUser = (u) => ({ id: u._id, email: u.email, name: u.name, role: u.role })

// POST /api/auth/login { email, password } -> { token, user }
router.post('/login', loginRateLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase()
    const password = String(req.body?.password || '')
    if (!email || !password) return res.status(400).json({ message: 'Enter your email and password.' })

    try {
        const user = await Users.byEmail(email, true)
        const ok = user && (await verifyPassword(password, user.passwordHash))
        if (!ok) return res.status(401).json({ message: 'That email and password don’t match.' })
        res.json({ token: signToken(user), user: publicUser(user) })
    } catch (err) {
        console.error('Login error:', err)
        res.status(500).json({ message: 'Sign-in failed. Try again.' })
    }
})

// GET /api/auth/me -> the signed-in user, or 401
router.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ message: 'Not signed in.' })
    res.json({ user: req.user })
})

// GET /api/auth/status -> { setupNeeded } (true when no owner account exists yet)
router.get('/status', async (req, res) => {
    try {
        res.json({ setupNeeded: (await Users.count()) === 0 })
    } catch {
        res.json({ setupNeeded: false })
    }
})

// POST /api/auth/setup { code, email, password } -> { token, user }
// Creates the first (owner) account with the setup code from the server log. Only while no account exists.
router.post('/setup', loginRateLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase()
    const password = String(req.body?.password || '')
    try {
        if ((await Users.count()) > 0) return res.status(409).json({ message: 'An account already exists. Sign in instead.' })
        if (!setup.check(req.body?.code)) return res.status(401).json({ message: 'That setup code is wrong. Copy it from the server’s log (it changes on every restart).' })
        if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ message: 'Enter an email address.' })
        if (password.length < 10) return res.status(400).json({ message: 'Use at least 10 characters for the password.' })
        const user = await Users.create({ email, passwordHash: await hashPassword(password), role: 'owner' })
        setup.clear()
        res.status(201).json({ token: signToken(user), user: publicUser(user) })
    } catch (err) {
        console.error('Setup error:', err)
        res.status(500).json({ message: 'Couldn’t create the account. Try again.' })
    }
})

// POST /api/auth/password { currentPassword, newPassword } (signed in) -> new token; signs out other devices
router.post('/password', requireOwner, async (req, res) => {
    const { currentPassword = '', newPassword = '' } = req.body || {}
    if (String(newPassword).length < 10) return res.status(400).json({ message: 'Use at least 10 characters.' })
    try {
        const user = await Users.byEmail(req.user.email, true)
        if (!user || !(await verifyPassword(String(currentPassword), user.passwordHash))) {
            return res.status(401).json({ message: 'Your current password is wrong.' })
        }
        await Users.setPassword(user._id, await hashPassword(String(newPassword)))
        res.json({ token: signToken(await Users.byId(user._id)) })
    } catch (err) {
        console.error('Password change error:', err)
        res.status(500).json({ message: 'Couldn’t change the password. Try again.' })
    }
})

// POST /api/auth/logout-everywhere (signed in) -> invalidates every token for this account
router.post('/logout-everywhere', requireOwner, async (req, res) => {
    await Users.bumpTokenVersion(req.user.id)
    res.json({ ok: true })
})

module.exports = router
