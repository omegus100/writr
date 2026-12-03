# Self-hosting with Docker (Portainer / Synology Container Manager)

**One container** (`writr`) serves the website and the API. All of the app's data is in **`/data`**:

```
/data/library.db   the database (SQLite, one file)
/data/library/     the managed library: one folder per project (copies of your files + readable versions)
/data/ingest/      drop zone for uploads (one top-level folder = one project)
/data/config/      import rules
```

Back up that folder and you've backed up everything. Your own writing folder can be mounted
**read-only** at `/manuscripts`: the Import page scans it and only ever copies from it.

The image is built by GitHub and published as `ghcr.io/omegus100/writr` (Intel/AMD and ARM), so
the NAS only downloads it. Nothing needs internet access once it's running.

## Deploy with Portainer

The repo ([omegus100/writr](https://github.com/omegus100/writr)) and the image are public, so
Portainer needs no GitHub login.

1. On the NAS, create a folder for the data, e.g. `/volume1/docker/writr`.
   - *Bringing the library you already imported on your computer?* Copy `server/data/library.db` and the
     `server/data/library` folder into it now (see "Your existing library" below).
2. Portainer → **Stacks → + Add stack**, name `writr`.
3. Build method **Repository**: URL `https://github.com/omegus100/writr`, reference `refs/heads/main`
   (or the branch you're testing), compose path `docker-compose.yml`.
   Or **Web editor** and paste `docker-compose.yml`.
4. **Environment variables → Advanced mode**, paste and fill in (one `NAME=value` per line, no
   comments, no empty values):
   ```
   SESSION_SECRET=<a long random string>
   DATA_PATH=/volume1/docker/writr
   PUID=1026
   PGID=100
   APP_PORT=8081
   ```
   `PUID`/`PGID` = the NAS user that should own the files (Synology: SSH in and run `id`, or use your
   admin user; 1026/100 is common). Leave `DATA_PATH` out to use a Docker volume instead of a folder.
   The Library app uses 8080, so Writr defaults to 8081.
   Optional: `MANUSCRIPTS_PATH=<your writing folder>` (see Importing). The folder must exist, or
   the deploy fails with "Bind mount failed".
5. **Deploy the stack.** The container turns *healthy* in under a minute.
6. Open `http://<nas-ip>:8081`. No account needed: anyone on your home network goes straight in
   (see "Sign-in" below).

**Updating:** Stacks → writr → **Pull and redeploy**. Pin a version with `IMAGE_TAG=0.1.0`.

## Importing

1. Copy your writing into the **ingest** folder, `<DATA_PATH>/ingest` (e.g.
   `/volume1/docker/writr/ingest`), with File Station: one folder per book. The folder appears after
   the first start.
2. In the app, open **Import**, leave the folder box empty and press **Scan**. Nothing is written
   until you press **Import**, and your files are only ever copied.
3. Re-scanning later only offers what's new or changed.

Or skip the copying: set `MANUSCRIPTS_PATH` to the folder your writing already lives in. It's
mounted read-only at `/manuscripts`, and Scan uses it by default instead of ingest. Nothing is
imported until you scan and press Import.

Other ways in:
- Upload: `PUT /api/ingest/files/<path>` (signed in).
- Command line, in the container console:
  `node /app/scripts/import.js /manuscripts` (dry run), then add `--apply`.

## Your existing library

Everything you imported on your computer is in `writer/server/data/`: `library.db` plus the
`library/` folder. File paths in the database are relative, so the two can be copied as they are.
Copy both into the NAS data folder **before the first start** (or stop the stack, copy, start again).

Your projects show up as soon as it starts. Scanning the same writing again on the NAS (in ingest
or `MANUSCRIPTS_PATH`) finds nothing new.

## Backups

- **Simplest:** include the data folder in Hyper Backup / your NAS backup. For a perfectly
  consistent copy of the database, stop the container first (Stacks → writr → Stop), or schedule
  the backup for when you're not importing.
- Your manuscripts folder is never written to, so back it up as you already do.

## Synology Container Manager (without Portainer)

Container Manager → **Project → Create** → folder `/volume1/docker/writr-stack` → *Create
docker-compose.yml* → paste `docker-compose.yml`. Put the settings in a `.env` file in that folder
(from `.env.docker.example`), then start.

## Plain Docker

```
docker run -d --name writr -p 8081:5000 \
  -e SESSION_SECRET=change-me -e PUID=1000 -e PGID=1000 \
  -v /path/to/writr-data:/data \
  -v /path/to/writing:/manuscripts:ro \
  ghcr.io/omegus100/writr:latest
```

Build from source instead: `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`

## Sign-in

`TRUST_HOME_NETWORK=on` (the default) means no account: anyone opening Writr straight from your
home network (private addresses: 192.168.x.x, 10.x.x.x, 172.16–31.x.x) is the owner. Requests that
come through a reverse proxy (how access from outside the home is set up) or from a public address
still have to sign in.

Want sign-in everywhere instead (e.g. you share your network)? Set `TRUST_HOME_NETWORK=off`. The
first start then prints a **setup code** in the container's log (Containers → writr → Logs); enter it
on the sign-in page to create your account. Forgot the password: Containers → writr → **>_ Console**,
`node scripts/create-owner.js you@example.com`.

## If the image download is refused

"denied" or "unauthorized" when deploying means the image package is private. Either make it public
(github.com → your profile → **Packages → writr → Package settings → Change visibility → Public**),
or add it as a private registry: create a GitHub token (classic) with `read:packages`, then Portainer
→ **Registries → + Add registry → Custom registry**, URL `ghcr.io`, Authentication on, username
`omegus100`, password = the token.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `SESSION_SECRET` | (required) | Signs sign-ins. Keep it private and stable. |
| `DATA_PATH` | `writr-data` volume | Where `/data` lives on the NAS |
| `MANUSCRIPTS_PATH` | — | Your writing folder, mounted read-only at `/manuscripts` |
| `PUID` / `PGID` | `1000` / `1000` | Owner of the files in the data folder |
| `APP_PORT` | `8081` | Port on the NAS |
| `IMAGE_TAG` | `latest` | Image version |
| `TRUST_HOME_NETWORK` | `on` | No sign-in from your home network; `off` = always sign in |
| `TZ` | `UTC` | Timezone |

## Health and outside access

`GET /api/health` → `{ "ok": true, "db": "up" }` (used by the container's health check).
For access outside your home, put it behind DSM's reverse proxy (Control Panel → Login Portal →
Advanced → Reverse Proxy) or your existing proxy, with HTTPS.
