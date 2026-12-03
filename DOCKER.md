# Self-hosting with Docker (Portainer / Synology Container Manager)

**One container** (`writer`) serves the website and the API. All of the app's data is in **`/data`**:

```
/data/library.db   the database (SQLite, one file)
/data/library/     the managed library: one folder per project (copies of your files + readable versions)
/data/ingest/      drop zone for uploads (one top-level folder = one project)
/data/config/      import rules
```

Back up that folder and you've backed up everything. Your own writing folder can be mounted
**read-only** at `/manuscripts`: the Import page scans it and only ever copies from it.

The image is built by GitHub and published as `ghcr.io/omegus100/writer` (Intel/AMD and ARM), so
the NAS only downloads it. Nothing needs internet access once it's running.

## Deploy with Portainer

The repo ([omegus100/writr](https://github.com/omegus100/writr)) and the image are public, so
Portainer needs no GitHub login. (The image keeps the name `writer`.)

1. On the NAS, create a folder for the data, e.g. `/volume1/docker/writer`.
   - *Bringing the library you already imported on your computer?* Copy `server/data/library.db` and the
     `server/data/library` folder into it now (see "Your existing library" below).
2. Portainer → **Stacks → + Add stack**, name `writer`.
3. Build method **Repository**: URL `https://github.com/omegus100/writr`, reference `refs/heads/main`
   (or the branch you're testing), compose path `docker-compose.yml`.
   Or **Web editor** and paste `docker-compose.yml`.
4. **Environment variables → Advanced mode**, paste and fill in:
   ```
   SESSION_SECRET=<a long random string>
   DATA_PATH=/volume1/docker/writer
   MANUSCRIPTS_PATH=/volume1/<share>/writing
   PUID=1026
   PGID=100
   APP_PORT=8081
   ```
   `PUID`/`PGID` = the NAS user that should own the files (Synology: SSH in and run `id`, or use your
   admin user; 1026/100 is common). That user also needs read access to `MANUSCRIPTS_PATH`.
   Leave `DATA_PATH` out to use a Docker volume instead of a folder; leave `MANUSCRIPTS_PATH` out if
   you'll upload instead. The Library app uses 8080, so Writer defaults to 8081.
5. **Deploy the stack.** The container turns *healthy* in under a minute.
6. Open `http://<nas-ip>:8081`. The first time, it asks you to **create your account** with a
   setup code: Containers → **writer** → **Logs**, and copy the code from the box that says
   "No account yet". (The code changes every time the container restarts and stops working once the
   account exists.)
   - Or from the console: Containers → writer → **>_ Console** → Connect,
     `node scripts/create-owner.js you@example.com`. The same command resets a forgotten password.

**Updating:** Stacks → writer → **Pull and redeploy**. Pin a version with `IMAGE_TAG=0.1.0`.

## Importing

Open **Import** in the app. With `MANUSCRIPTS_PATH` set, leave the folder empty and press **Scan**:
it scans `/manuscripts` (each folder inside is one project). Nothing is written until you press
Import, and re-scanning later only offers what's new or changed.

Other ways in:
- Copy folders into `<DATA_PATH>/ingest` on the NAS and scan `/data/ingest`.
- Upload: `PUT /api/ingest/files/<path>` (signed in).
- Command line, in the container console:
  `node /app/scripts/import.js /manuscripts` (dry run), then add `--apply`.

## Your existing library

Everything you imported on your computer is in `writer/server/data/`: `library.db` plus the
`library/` folder. File paths in the database are relative, so the two can be copied as they are.
Copy both into the NAS data folder **before the first start** (or stop the stack, copy, start again).

Your computer used local mode (no account), so the NAS will ask you to create one with the setup
code on first open. If `MANUSCRIPTS_PATH` points at the same writing folder you imported from,
scanning it on the NAS finds nothing new.

## Backups

- **Simplest:** include the data folder in Hyper Backup / your NAS backup. For a perfectly
  consistent copy of the database, stop the container first (Stacks → writer → Stop), or schedule
  the backup for when you're not importing.
- Your manuscripts folder is never written to, so back it up as you already do.

## Synology Container Manager (without Portainer)

Container Manager → **Project → Create** → folder `/volume1/docker/writer-stack` → *Create
docker-compose.yml* → paste `docker-compose.yml`. Put the settings in a `.env` file in that folder
(from `.env.docker.example`), then start.

## Plain Docker

```
docker run -d --name writer -p 8081:5000 \
  -e SESSION_SECRET=change-me -e PUID=1000 -e PGID=1000 \
  -v /path/to/writer-data:/data \
  -v /path/to/writing:/manuscripts:ro \
  ghcr.io/omegus100/writer:latest
```

Build from source instead: `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`

## If the image download is refused

"denied" or "unauthorized" when deploying means the image package is private. Either make it public
(github.com → your profile → **Packages → writer → Package settings → Change visibility → Public**),
or add it as a private registry: create a GitHub token (classic) with `read:packages`, then Portainer
→ **Registries → + Add registry → Custom registry**, URL `ghcr.io`, Authentication on, username
`omegus100`, password = the token.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `SESSION_SECRET` | (required) | Signs sign-ins. Keep it private and stable. |
| `DATA_PATH` | `writer-data` volume | Where `/data` lives on the NAS |
| `MANUSCRIPTS_PATH` | — | Your writing folder, mounted read-only at `/manuscripts` |
| `PUID` / `PGID` | `1000` / `1000` | Owner of the files in the data folder |
| `APP_PORT` | `8081` | Port on the NAS |
| `IMAGE_TAG` | `latest` | Image version |
| `TZ` | `UTC` | Timezone |

## Health and outside access

`GET /api/health` → `{ "ok": true, "db": "up" }` (used by the container's health check).
For access outside your home, put it behind DSM's reverse proxy (Control Panel → Login Portal →
Advanced → Reverse Proxy) or your existing proxy, with HTTPS.
