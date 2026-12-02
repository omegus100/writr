#!/usr/bin/env node
// Import manuscripts into the Writer library.
//
//   node scripts/import.js [folder] [options]
//
//   folder              ingest folder: each top-level folder (or loose file) is one project.
//                       Default: <data>/ingest
//   --project           treat the folder itself as ONE project (e.g. a book folder holding
//                       "Draft 1", "Draft 2" and a .scriv)
//   --apply             write the library, database rows and project.json files. Without it,
//                       nothing is written: the plan is only printed (dry run)
//   --json              print the plan as JSON instead of text
//   --save-plan <file>  also save the plan as JSON
//   --data <dir>        data folder (default: DATA_DIR, or server/data). Holds library/, config/, library.db
//
// Originals are never modified: files are copied into the library. Running --apply again only
// adds what's new (files are matched by content hash).
const path = require('path')
const fs = require('fs')

function parseArgs(argv) {
    const args = { folder: null, apply: false, single: false, json: false, savePlan: null, data: null, help: false }
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]
        if (a === '--apply') args.apply = true
        else if (a === '--project' || a === '--single') args.single = true
        else if (a === '--json') args.json = true
        else if (a === '--save-plan') args.savePlan = argv[++i]
        else if (a === '--data') args.data = argv[++i]
        else if (a === '-h' || a === '--help') args.help = true
        else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`)
        else if (!args.folder) args.folder = a
        else throw new Error(`Unexpected argument ${a}`)
    }
    return args
}

async function main() {
    let args
    try { args = parseArgs(process.argv.slice(2)) } catch (err) {
        console.error(`${err.message}\nRun with --help for usage.`)
        process.exit(2)
    }
    if (args.help) {
        console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 19).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
        return
    }
    // DATA_DIR must be set before the server config is loaded
    if (args.data) process.env.DATA_DIR = path.resolve(args.data)

    const config = require('../server/config')
    const db = require('../server/db')
    const { planImport, applyImport, planJson } = require('../server/import')
    const { formatPlan } = require('../server/import/report')

    const folder = path.resolve(args.folder || config.ingestDir)
    if (!fs.existsSync(folder)) {
        console.error(`Not found: ${folder}`)
        process.exit(1)
    }

    const result = await planImport({ source: folder, single: args.single })
    if (args.savePlan) fs.writeFileSync(path.resolve(args.savePlan), `${JSON.stringify(planJson(result), null, 2)}\n`)
    if (args.json) console.log(JSON.stringify(planJson(result), null, 2))
    else console.log(formatPlan(result, { apply: args.apply }))

    if (args.apply) {
        try {
            const { outcomes } = await applyImport(result)
            console.log('\nImported')
            for (const o of outcomes) {
                console.log(o.changed
                    ? `  ${o.title} → library/${o.slug} (${o.drafts} draft${o.drafts === 1 ? '' : 's'}, ${o.items} item${o.items === 1 ? '' : 's'})`
                    : `  ${o.title}: nothing new`)
            }
            console.log(`Library: ${config.libraryDir}`)
        } catch (err) {
            console.error(`\nImport failed: ${err.message}`)
            for (const o of err.outcomes || []) console.error(o.error ? `  ${o.title}: FAILED (nothing written for it)` : `  ${o.title}: done`)
            process.exitCode = 1
        }
    }
    db.close()
}

main().catch((err) => {
    console.error(err.stack || err.message)
    process.exit(1)
})
