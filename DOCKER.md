# Self-hosting with Docker

**One container** serves the website and the API. All data lives in **`/data`**:

```
/data/ingest/      drop zone: one top-level folder = one project
/data/library/     app-managed project folders
/data/config/      import rules, category defaults
/data/library.db   the database (SQLite, one file)
```

Back up that folder and you've backed up everything. No other containers or services, and nothing
needs internet access.

> Phase 6 of the spec confirms this end to end on the NAS. Until then the image builds and starts,
> but the only way to import is the CLI below.

## Run

```
docker run -d --name writer -p 8080:5000 \
  -e SESSION_SECRET=<a long random string> -e PUID=1000 -e PGID=1000 \
  -v /volume1/docker/writer:/data \
  ghcr.io/<you>/writer:latest
```

or `docker compose up -d` with [docker-compose.yml](docker-compose.yml) (settings in a `.env` file,
see [.env.docker.example](.env.docker.example)). Build locally instead of pulling:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

`PUID`/`PGID`: the NAS user that should own the files (Synology: run `id` over SSH; 1026/100 is common).

First start: create the owner account

```
docker exec -it writer node scripts/create-owner.js you@example.com
```

## Import

Copy manuscript folders into `/data/ingest` (or upload them: `PUT /api/ingest/files/<path>`), then:

```
docker exec -it writer node /app/scripts/import.js /data/ingest            # dry run: the plan
docker exec -it writer node /app/scripts/import.js /data/ingest --apply    # import
```
