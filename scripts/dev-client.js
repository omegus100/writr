#!/usr/bin/env node
// Run the Vite dev client against an API on another port, e.g. next to a running `npm run dev`:
//   node scripts/dev-client.js --port 3001 --api http://localhost:5001
const { spawn } = require('child_process')
const path = require('path')

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback }
const port = arg('--port', '3000')
const api = arg('--api', 'http://localhost:5000')
const child = spawn(`npx vite --port ${port} --strictPort`, {
    cwd: path.join(__dirname, '..', 'client'),
    env: { ...process.env, API_PROXY_TARGET: api },
    stdio: 'inherit',
    shell: true,
})
child.on('exit', (code) => process.exit(code ?? 0))
