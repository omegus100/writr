// Home network mode (TRUST_HOME_NETWORK=on, the NAS default): no sign-in from private addresses
const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDir } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writr-home-')
process.env.SESSION_SECRET = 'test-secret-for-home-network-only'
process.env.LOCAL_MODE = 'off'
process.env.TRUST_HOME_NETWORK = 'on'
const db = require('../server/db')
const app = require('../server/app')
const { users } = require('../server/db/repos')
const { hashPassword, isPrivateAddress } = require('../server/lib/auth')

let server
let base
test.before(async () => {
    await db.init()
    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api`
})
test.after(() => {
    server.close(); db.close()
    delete process.env.LOCAL_MODE
    delete process.env.TRUST_HOME_NETWORK
})

test('private addresses are home; public ones are not', () => {
    for (const ip of ['192.168.1.20', '::ffff:192.168.1.20', '10.0.0.5', '172.17.0.1', '172.31.255.255', '127.0.0.1', '::1', '169.254.3.4', 'fd12:3456::1', 'fe80::1']) {
        assert.equal(isPrivateAddress(ip), true, ip)
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '2001:4860::8888', '', undefined, 'nonsense']) {
        assert.equal(isPrivateAddress(ip), false, String(ip))
    }
})

test('from the home network: the owner, no sign-in', async () => {
    const me = await (await fetch(`${base}/auth/me`)).json()
    assert.equal(me.user.role, 'owner')
    assert.equal(me.user.homeNetwork, true)
    assert.equal((await fetch(`${base}/projects`)).status, 200)
})

test('still no sign-in after an account exists', async () => {
    await users.create({ email: 'owner@example.test', passwordHash: await hashPassword('correct horse battery') })
    assert.equal((await fetch(`${base}/projects`)).status, 200)
})

test('through a reverse proxy (from outside): sign-in required', async () => {
    assert.equal((await fetch(`${base}/projects`, { headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 401)
    assert.equal((await fetch(`${base}/projects`, { headers: { 'X-Real-IP': '192.168.1.20' } })).status, 401)
    assert.equal((await fetch(`${base}/projects`, { headers: { Forwarded: 'for=192.168.1.20' } })).status, 401)
})

test('turned off: sign-in required', async () => {
    process.env.TRUST_HOME_NETWORK = 'off'
    try {
        assert.equal((await fetch(`${base}/projects`)).status, 401)
    } finally {
        process.env.TRUST_HOME_NETWORK = 'on'
    }
})
