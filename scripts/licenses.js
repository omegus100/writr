#!/usr/bin/env node
// List every package that ships inside the app (production dependencies of core/ and server/, and
// the client bundle), with its license. Flags anything that isn't plainly permissive.
//
//   node scripts/licenses.js          table
//   node scripts/licenses.js --json
//
// Run after adding a dependency, and update THIRD_PARTY.md.
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const PERMISSIVE = /^(MIT|ISC|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|0BSD|BlueOak-1\.0\.0|CC0-1\.0|Unlicense|Python-2\.0|Zlib)$/
// package.json says less than the LICENSE file does (checked by hand)
const OVERRIDES = { duck: 'BSD-2-Clause' }

// "A OR B": fine if either is permissive (we use that one). "A AND B": all must be.
function permissive(license) {
    const l = license.replace(/[()]/g, '').trim()
    if (/\sOR\s/.test(l)) return l.split(/\s+OR\s+/).some((x) => PERMISSIVE.test(x))
    if (/\sAND\s/.test(l)) return l.split(/\s+AND\s+/).every((x) => PERMISSIVE.test(x))
    return PERMISSIVE.test(l)
}

function readPkg(dir) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return null }
}

// Walk the production dependency tree from a package folder, resolving like Node does
function collect(appDir, out) {
    const seen = new Set()
    const visit = (fromDir, name, via) => {
        let dir = fromDir
        let found = null
        for (;;) {
            const candidate = path.join(dir, 'node_modules', name)
            if (fs.existsSync(path.join(candidate, 'package.json'))) { found = candidate; break }
            const up = path.dirname(dir)
            if (up === dir || !up.startsWith(appDir)) break
            dir = up
        }
        if (!found || seen.has(found)) return
        seen.add(found)
        const pkg = readPkg(found)
        const license = OVERRIDES[pkg.name] || (typeof pkg.license === 'string' ? pkg.license : pkg.license?.type || (pkg.licenses || []).map((l) => l.type || l).join(' OR ') || 'UNKNOWN')
        const key = `${pkg.name}@${pkg.version}`
        if (!out.has(key)) out.set(key, { name: pkg.name, version: pkg.version, license, usedBy: new Set() })
        out.get(key).usedBy.add(via)
        for (const dep of Object.keys(pkg.dependencies || {})) visit(found, dep, via)
        // optional deps are only listed if actually installed
        for (const dep of Object.keys(pkg.optionalDependencies || {})) visit(found, dep, via)
    }
    const app = readPkg(appDir)
    for (const dep of Object.keys(app?.dependencies || {})) visit(appDir, dep, path.basename(appDir))
}

const out = new Map()
for (const app of ['core', 'server', 'client']) collect(path.join(ROOT, app), out)
const rows = [...out.values()].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({
    ...r,
    usedBy: [...r.usedBy].sort().join(', '),
    ok: permissive(r.license),
}))

if (process.argv.includes('--json')) {
    console.log(JSON.stringify(rows, null, 2))
} else {
    for (const r of rows) console.log(`${r.ok ? ' ' : '!'} ${r.name.padEnd(36)} ${r.version.padEnd(12)} ${r.license.padEnd(28)} ${r.usedBy}`)
    const bad = rows.filter((r) => !r.ok)
    console.log(`\n${rows.length} packages, ${bad.length} need a look${bad.length ? `: ${bad.map((r) => r.name).join(', ')}` : ''}`)
    if (bad.length) process.exitCode = 1
}
