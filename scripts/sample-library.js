#!/usr/bin/env node
// Build a sample library from synthetic test material, for trying the UI without real manuscripts.
//
//   node scripts/sample-library.js          builds server/data-sample (replacing it) and prints the login
//   node scripts/sample-library.js --serve  ...then starts the API on PORT (default 5000) using it
//
// The sample owner's login is random and written to server/data-sample/LOGIN.txt (git-ignored).
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const dataDir = path.join(__dirname, '..', 'server', 'data-sample')
process.env.DATA_DIR = dataDir
process.env.SESSION_SECRET ||= crypto.createHash('sha256').update(`writer-sample:${dataDir}`).digest('hex') // stable: sign-ins survive restarts

async function build() {
    const { tmpDir, makeBookFolder, makeScrivener, chapterText, makePdf } = require('../test/fixtures/builders')
    fs.rmSync(dataDir, { recursive: true, force: true })
    const ingest = tmpDir('writer-sample-ingest-')
    await makeBookFolder(ingest)
    makeScrivener(ingest, {
        name: 'Harrowgate',
        chapters: [
            { title: 'Chapter One', scenes: [
                { title: 'The Arrival', paras: chapterText(11, 40), synopsis: 'Mara reaches the walled city at dusk.', notes: 'Make the gate taller.', label: true,
                    snapshots: [{ date: '2021-03-01 08:00:00 +0000', title: 'Before rewrite', paras: chapterText(12, 10) }] },
                { title: 'The Market', paras: chapterText(13, 40), synopsis: 'She sells the stolen map.' },
            ] },
            { title: 'Chapter Two', scenes: [{ title: 'Night Watch', paras: chapterText(14, 50), synopsis: 'Bram finds the letter.' }] },
        ],
        extra: [
            { title: 'Characters', docs: [{ title: 'Mara Vell', paras: ['Courier from the harbor city.', 'Keeps every letter she carries.'], synopsis: 'Protagonist' }, { title: 'Bram', paras: ['Captain of the night watch.'] }] },
            { title: 'Places', docs: [{ title: 'Harrowgate', paras: ['A walled harbor city with a tall gate.'] }] },
            { title: 'Trash', type: 'TrashFolder', docs: [{ title: 'Old Opening', paras: chapterText(15, 12) }] },
        ],
    })
    const lines = (paras) => paras.join(' ').match(/(\S+\s*){1,10}/g)
    fs.mkdirSync(path.join(ingest, 'Fog Book', 'Draft 1'), { recursive: true })
    fs.writeFileSync(path.join(ingest, 'Fog Book', 'Draft 1', 'Fog Book.pdf'), makePdf([['Chapter 1', '', ...lines(chapterText(16, 40))], ['Chapter 2', '', ...lines(chapterText(17, 40))]]))
    fs.writeFileSync(path.join(ingest, 'Lighthouse Idea.md'), `# The Lighthouse\n\n${chapterText(18, 30).join('\n\n')}\n`)

    const db = require('../server/db')
    const { planImport, applyImport } = require('../server/import')
    await applyImport(await planImport({ source: ingest }))
    // a spread of statuses, so every shelf row shows
    await db.run("UPDATE projects SET status = 'finished' WHERE slug = 'fog-book'")
    await db.run("UPDATE projects SET status = 'idea' WHERE slug = 'lighthouse-idea'")
    await db.run("UPDATE projects SET status = 'shelved' WHERE slug = 'harrowgate'")

    const { users } = require('../server/db/repos')
    const { hashPassword } = require('../server/lib/auth')
    const email = 'sample@writer.test'
    const password = crypto.randomBytes(9).toString('base64url')
    await users.create({ email, passwordHash: await hashPassword(password) })
    fs.writeFileSync(path.join(dataDir, 'LOGIN.txt'), `Sample library login (test data only)\nemail: ${email}\npassword: ${password}\n`)
    fs.rmSync(ingest, { recursive: true, force: true })
    console.log(`Sample library built in ${dataDir}\nLogin: see ${path.join(dataDir, 'LOGIN.txt')}`)
}

async function main() {
    const serve = process.argv.includes('--serve')
    if (!serve || !fs.existsSync(path.join(dataDir, 'LOGIN.txt'))) await build()
    if (serve) require('../server/index.js')
    else require('../server/db').close()
}

main().catch((err) => { console.error(err); process.exit(1) })
