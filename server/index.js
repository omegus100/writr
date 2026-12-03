const config = require('./config')
const db = require('./db')
const app = require('./app')

const where = config.databaseUrl.startsWith('file:') ? `file ${config.databaseUrl.replace(/^file:(\/\/)?/, '')}` : config.databaseUrl.replace(/\?.*$/, '')

db.init()
    .then(() => {
        console.log(`Database ready (${where})`)
        return require('./db/repos').users.count()
    })
    .then((accounts) => {
        if (require('./lib/auth').homeNetworkOn()) console.log('Home network mode: no sign-in needed from your home network (TRUST_HOME_NETWORK=on).')
        else if (accounts === 0) require('./lib/setup').announce()
        app.listen(config.port, () => console.log(`Listening on port ${config.port}`))
    })
    .catch((err) => {
        console.error('Could not open the database:', err.message)
        process.exit(1)
    })
