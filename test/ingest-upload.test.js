// Streaming uploads into the ingest drop zone
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { tmpDir } = require('./fixtures/builders')

process.env.DATA_DIR = tmpDir('writer-upload-')
process.env.SESSION_SECRET = 'test-secret-for-upload-tests-only'
const db = require('../server/db')
const app = require('../server/app')
const config = require('../server/config')
const { users } = require('../server/db/repos')
const { hashPassword, signToken } = require('../server/lib/auth')

let server
let base
let token

test.before(async () => {
    await db.init()
    const user = await users.create({ email: 'owner@example.test', passwordHash: await hashPassword('correct horse battery') })
    token = signToken(user)
    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${server.address().port}/api/ingest`
})
test.after(() => { server.close(); db.close() })

const put = (rel, body, auth = true) => fetch(`${base}/files/${rel}`, {
    method: 'PUT',
    headers: { ...(auth ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/octet-stream' },
    body,
})

test('a file streams into ingest/ keeping its folder path', async () => {
    const data = Buffer.alloc(256 * 1024, 7)
    const res = await put('The%20Long%20Road/Draft%201/ch1.docx', data)
    assert.equal(res.status, 201)
    assert.deepEqual(await res.json(), { path: 'The Long Road/Draft 1/ch1.docx', size: data.length })
    assert.deepEqual(fs.readFileSync(path.join(config.ingestDir, 'The Long Road', 'Draft 1', 'ch1.docx')), data)
    const list = await (await fetch(base, { headers: { Authorization: `Bearer ${token}` } })).json()
    assert.deepEqual(list.entries, [{ name: 'The Long Road', type: 'folder' }])
})

test('existing files are never overwritten', async () => {
    const res = await put('The%20Long%20Road/Draft%201/ch1.docx', 'other')
    assert.equal(res.status, 409)
    assert.equal(fs.statSync(path.join(config.ingestDir, 'The Long Road', 'Draft 1', 'ch1.docx')).size, 256 * 1024)
})

test('paths cannot escape the drop zone, and uploads need the owner', async () => {
    assert.equal((await put('..%2Fescape.txt', 'x')).status, 400)
    assert.equal((await put('a/..%2F..%2Fescape.txt', 'x')).status, 400)
    assert.equal(fs.existsSync(path.join(config.dataDir, 'escape.txt')), false)
    assert.equal((await put('x.txt', 'x', false)).status, 401)
})
