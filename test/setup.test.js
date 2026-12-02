// First-run setup: the owner account is created from the sign-in page with the code from the server log
const test = require('node:test')
const assert = require('node:assert/strict')
const { tmpDir } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writer-setup-')
process.env.SESSION_SECRET = 'test-secret-for-setup-only'
process.env.LOCAL_MODE = 'off'
const db = require('../server/db')
const app = require('../server/app')
const setup = require('../server/lib/setup')

let server
let base
let code
const post = (body) => fetch(`${base}/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

test.before(async () => {
    await db.init()
    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api`
    const log = console.log
    console.log = () => {}
    code = setup.announce()
    console.log = log
})
test.after(() => { server.close(); db.close(); delete process.env.LOCAL_MODE })

test('setup is offered while there is no account', async () => {
    assert.deepEqual(await (await fetch(`${base}/auth/status`)).json(), { setupNeeded: true })
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
})

test('a wrong or missing code is refused', async () => {
    assert.equal((await post({ code: 'AAAA-BBBB-CCCC', email: 'me@example.test', password: 'long enough password' })).status, 401)
    assert.equal((await post({ email: 'me@example.test', password: 'long enough password' })).status, 401)
})

test('a short password is refused', async () => {
    assert.equal((await post({ code, email: 'me@example.test', password: 'short' })).status, 400)
})

test('the right code creates the owner and signs in', async () => {
    // lower case and without dashes still counts
    const res = await post({ code: code.toLowerCase().replace(/-/g, ' '), email: 'Me@Example.test', password: 'long enough password' })
    assert.equal(res.status, 201)
    const { token, user } = await res.json()
    assert.equal(user.email, 'me@example.test')
    assert.equal(user.role, 'owner')
    const me = await (await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()
    assert.equal(me.user.email, 'me@example.test')
})

test('after that, setup is closed', async () => {
    assert.deepEqual(await (await fetch(`${base}/auth/status`)).json(), { setupNeeded: false })
    assert.equal((await post({ code, email: 'other@example.test', password: 'long enough password' })).status, 409)
})
