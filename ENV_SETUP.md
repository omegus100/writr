# Environment setup

## Server (`server/.env`, never committed)

| Variable | Required | What it does |
| --- | --- | --- |
| `DATA_DIR` | No | Data folder: `ingest/`, `library/`, `config/`, `library.db`. Default `server/data`; Docker: `/data` |
| `SESSION_SECRET` | **Yes in production** | Long random string that signs sign-in tokens. If missing, a random one is used and everyone is signed out on restart. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `PORT` | No | Default `5000` |
| `CLIENT_ORIGIN` | Dev only | Site address(es) allowed to call the API from a browser, comma-separated. Default `http://localhost:3000` (the Vite dev server) |
| `DATABASE_URL` | No | Default `file:<DATA_DIR>/library.db` |
| `SESSION_DAYS` | No | How long a sign-in lasts (default 30) |
| `MAX_UPLOAD_MB` | No | Largest single upload into the drop zone (default 500) |
| `LOCAL_MODE` | No | `off` disables local mode (no account yet = this computer is the owner). Default on |
| `MANUSCRIPTS_DIR` | No | Your writing folder; the Import page scans it by default. Docker: `/manuscripts` (mount it read-only with `MANUSCRIPTS_PATH`) |
| `CLIENT_DIST` | Docker only | Folder of the built client for Express to serve |

## Client (`client/.env.*`, committed, public values only)

`VITE_API_BASE_URL` is empty everywhere: the dev server proxies `/api` to Express, and in Docker the
same server serves the site and the API.
