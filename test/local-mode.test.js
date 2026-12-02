// Local mode: before any account exists, requests from this same computer are the owner
const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDir } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writer-local-')
process.env.SESSION_SECRET = 'test-secret-for-local-mode-only'
const db = require('../server/db')
const app = require('../server/app')
const { users } = require('../server/db/repos')
const { hashPassword } = require('../server/lib/auth')

let server
let base
test.before(async () => {
    await db.init()
    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api`
})
test.after(() => { server.close(); db.close() })

test('with no account, this computer is the owner', async () => {
    const me = await (await fetch(`${base}/auth/me`)).json()
    assert.equal(me.user.local, true)
    assert.equal(me.user.role, 'owner')
    assert.equal((await fetch(`${base}/projects`)).status, 200)
})

test('anything forwarded by a proxy is not local', async () => {
    assert.equal((await fetch(`${base}/projects`, { headers: { 'X-Forwarded-For': '192.168.1.20' } })).status, 401)
    assert.equal((await fetch(`${base}/projects`, { headers: { Forwarded: 'for=192.168.1.20' } })).status, 401)
    // spoofing loopback through the header doesn't help either: any forwarding header ends local mode
    assert.equal((await fetch(`${base}/projects`, { headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 401)
})

test('once an account exists, sign-in is required here too', async () => {
    await users.create({ email: 'owner@example.test', passwordHash: await hashPassword('correct horse battery') })
    assert.equal((await fetch(`${base}/projects`)).status, 401)
    assert.equal((await fetch(`${base}/auth/me`)).status, 401)
})
