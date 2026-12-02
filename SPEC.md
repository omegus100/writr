# Writer App — Build Spec

Working name: **Writer** (rename later). Read this whole file before writing code.

## What it is

A self-hosted app for writers to **import, organize, read and listen to their own manuscripts**. Each writing project is an object with its drafts, outlines, characters, world notes, ideas and research. Unlike Scrivener, you see **all projects at once**, and open one to see its current draft plus its history.

First user: me, with my own old projects (mixed DOCX, PDF, EPUB, Scrivener, several draft folders per book). Later: a phone app, then possibly a multi-user writer platform. Build for one owner now; don't build multi-user features yet.

## Hard constraints

1. **Self-contained.** One Docker container for the NAS, and later one App Store / Play Store app. No external services or extra containers.
2. **Licenses.** Only use permissively licensed libraries (MIT, BSD, Apache, ISC) inside the app. **Do not copy or import GPL code** (Calibre, Audiobookshelf, Calibre-Web, etc.). Check each new dependency's license before adding it and list it in `THIRD_PARTY.md`.
3. **Originals are never modified.** Imported files are copied; the app only reads the source.
4. **Works offline.** No feature in the base app may require internet access.
5. **Shared core.** Import, parsing and comparison logic lives in a plain JS module with no Express or DOM dependency, so the phone app can reuse it later (React + Capacitor).

## Starting point: fork of Library

Fork `omegus100/Library` (`main`, after the Mongo cleanup). Use it as a **template**:

**Keep:** Dockerfile + `docker-entrypoint.sh` (one container, `/data` volume, PUID/PGID, healthcheck), `.github/workflows/docker.yml`, `server/config.js`, the `server/db/index.js` migration runner (libSQL, numbered additive migrations), `server/lib/auth.js` + auth routes, the `server/app.js` pattern, the client shell (Vite, React 19, React Router, TanStack Query, CSS Modules, `styles/tokens.css`, light/dark theme, Layout, Toast, Skeleton, ErrorBoundary, `api/client.js` + hooks).

**Remove:** books, authors, series, covers, Google Books lookup, Calibre integration, Goodreads import, stats, and their routes, pages and scripts. Start the schema fresh at migration 1 with the tables below (keep `users` and `settings`).

**Add:** a test runner (Node's built-in `node:test` is fine), and file uploads that don't go through JSON (multipart or streaming).

## Storage

- **SQLite** (libSQL, existing setup) holds metadata: projects, drafts, documents, categories, import runs.
- **Files** live under `/data/library/`, organized per project (layout below).
- Each project folder also gets a `project.json` sidecar mirroring its metadata, so a library folder can be rebuilt or moved without the database.

### Data folders

```
/data/
  ingest/      ← drop zone: one top-level folder = one project; loose files = one project each
  library/     ← app-managed (never edited by hand)
  config/      ← import rules, category defaults
  library.db
```

### Library layout per project

```
/data/library/<project-slug>/
  project.json
  drafts/
    01-<draft-slug>/
      manuscript.epub      ← generated, what the reader opens (PDF drafts: kept as PDF)
      source/<original files>
  outlines/
  characters/
  world/        ← setting, timeline, rules, lore
  ideas/        ← brainstorms, scraps, cut scenes
  research/     ← outside material: articles, images, links
  misc/         ← catch-all
  audio/        ← generated speech, per draft (later phase)
```

Categories are **defaults, configurable per project** (some writers won't want `world`; some want custom ones).

### Project metadata

```json
{
  "title": "The Long Road",
  "status": "writing",            // writing | shelved | finished | idea
  "currentDraft": "02-v2-final",  // defaults to newest full draft; user can pin another
  "collections": [],              // tags for manual grouping, e.g. "Fantasy Series"
  "createdAt": "...", "updatedAt": "..."
}
```

Status and collections are **metadata, not folders**. Changing status never moves files.

### Starting schema (adjust as needed)

- `projects` (id, slug, title, status, current_draft_id, collections JSON, created_at, updated_at, owner)
- `drafts` (id, project_id, slug, title, position, kind `full|partial`, base_draft_id for partial revisions, word_count, internal_date, source_format, created_at)
- `documents` (id, draft_id, position, title, kind `chapter|scene|front|back`, word_count, text_path, synopsis, notes) — chapters/scenes in reading order
- `items` (id, project_id, category, title, path, source_path, hash, created_at) — non-draft material: outlines, characters, world, ideas, research, misc
- `snapshots` (id, document_id, taken_at, text_path) — Scrivener snapshots as scene history
- `import_runs` (id, started_at, finished_at, source_path, status, report JSON)
- `file_hashes` (hash, path, project_id) — for duplicate detection and safe re-import

## Import pipeline

```
Scan → Classify → Group into drafts → Compare → Review → Import
```

### Classify

Rules live in `/data/config/import-rules.json` (editable). Defaults:

| Clue (file or folder name, case-insensitive) | Category |
|---|---|
| `draft`, `v1`, `v2`, `final`, `revision`, `rewrite`, or the main manuscript | draft |
| `outline`, `synopsis`, `beat sheet`, `treatment` | outlines |
| `character`, `cast` | characters |
| `world`, `setting`, `places`, `lore`, `timeline` | world |
| `idea`, `brainstorm`, `scraps`, `cut`, `deleted` | ideas |
| `research`, `reference`, images, web links | research |
| `notes` | world (if unclear → misc) |
| `.scriv` folder | Scrivener handler (below) |
| anything else | misc, flagged for review |

If the writer's folders already use the category names, sort by them directly.

### Formats

| Format | Handling |
|---|---|
| DOCX | Mammoth → HTML → split into chapters on headings → package as EPUB |
| EPUB | Use as-is; read the table of contents for chapters |
| PDF | Keep as PDF (no conversion); extract text for word count and comparison if possible |
| TXT / MD | Wrap as HTML → EPUB |
| RTF | Parse to HTML (find a permissively licensed RTF parser) → EPUB |
| Scrivener | See below |

### Scrivener (`.scriv`)

Treat each `.scriv` folder as **one unit**; don't walk it like normal folders. Detect Scrivener 3 (`<name>.scrivx` + `Files/Data/<uuid>/content.rtf`) vs Scrivener 2 (`Files/Docs/<n>.rtf`) and parse accordingly. The `.scrivx` XML binder gives the order, titles and folder structure.

| Scrivener | Library |
|---|---|
| Draft / Manuscript folder | A draft: documents in binder order → EPUB |
| Characters folder | characters/ |
| Places / Settings folder | world/ |
| Research folder | research/ |
| Synopses (index cards) | Stored on each document; also generate an outline in outlines/ |
| Document notes | Stored on their document |
| Snapshots | `snapshots` rows (scene version history) |
| Trash | ideas/ as cut scenes, flagged for review |
| Labels, status, keywords | Metadata on documents |
| Other folders | Match by name, otherwise misc/ |

### Dates

Order drafts by the date **inside** the file (DOCX `docProps/core.xml`, Scrivener metadata), falling back to the file's modified date. If many files share an identical timestamp (a sign of a copy), flag it on the review screen.

### Compare drafts

For every draft in a project:
- **Identical:** same content hash → suggest skipping it as a duplicate.
- **Similar:** compare text and report a similarity % plus which chapters changed (jsdiff or similar).
- **Partial revision:** much lower word count, but its chapters closely match chapters of a full draft → mark `kind: partial` and link `base_draft_id`.
- Output per draft: word count, internal date, closest match, similarity %, suggestion.

Real test case (my folder): `Backup.scriv`, `Draft 1`, `Draft 1 Backup`, `Draft 2`, `Draft 2 (Rewritten Chapters)`. Expected result: the backups detected as duplicates or older versions, drafts in date order, and "Rewritten Chapters" detected as a partial revision of Draft 2.

### Review and re-import

- The import produces a **plan** (JSON) first; nothing is written to `library/` until it's confirmed. In Phase 1 the plan is printed or saved; later the review screen edits it.
- Re-importing the same ingest folder is safe: files are matched by hash, and only new material is added (e.g. a new `v3.docx` becomes a new draft).

## App screens (later phases)

**Home:** rows by status (Currently Writing, Shelved, Finished, Ideas), styled like the Library app's horizontal strips. Default sort: last edited (Finished: completion date; Ideas: created date). Other sorts: title, word count.

**Project page:** current draft up front (title, word count, last edited, Read, Listen), tabs for Chapters, Outline, Characters, World, Ideas, Research, Wiki, plus a **Previous Drafts** list with "Compare to current".

**Reader:** EPUB via foliate-js or epub.js; PDF via pdf.js.

**Listen:** the device's built-in voice (Web Speech API in the browser, native text-to-speech on mobile), with the current sentence highlighted in the reader.

**Wiki (Level 1, offline):** pages from characters/ and world/ material, every chapter that mentions each name, first appearance, links between pages, a timeline, chapter summaries from synopses, suggested pages for frequently mentioned names without one, and a draft picker showing changes between drafts. **Level 2 (AI) is out of scope.**

## Phases

1. **Importer CLI** — `node scripts/import.js <ingest-folder> [--apply]`: scan, classify, parse DOCX/EPUB/PDF/TXT/RTF/Scrivener, write `library/` + database + `project.json`. Dry run by default (prints the plan).
2. **Draft comparison** — hashes, similarity, internal dates, partial-revision detection; included in the plan output.
3. **Web UI** — home shelf, project page, reader.
4. **Review screen** — edit the import plan in the UI; status changes; pin current draft.
5. **Listen** — built-in voice + highlighting.
6. **NAS packaging** — confirm a single `docker run` works end to end with `/data` mounted.
7. **Wiki Level 1.**
8. **Mobile** — Capacitor wrapper reusing the core module.

**Start with Phase 1 only.** Stop after it for review.

## Phase 1 acceptance

- `node scripts/import.js <folder>` prints a readable plan: projects, drafts (in order), items per category, unsorted files, warnings.
- `--apply` writes the library folders, database rows and `project.json`; originals untouched.
- Running `--apply` twice adds nothing the second time.
- Scrivener 3 projects import with binder order, synopses, notes and snapshots.
- Tests cover the classifier, DOCX → EPUB, the Scrivener parser and re-import. Use small **synthetic** fixtures in the repo; **never commit my real manuscripts**. Real folders are passed by path at run time.
- `THIRD_PARTY.md` lists every new dependency and its license.

## Coding notes

- Plain JavaScript (CommonJS on the server, as in Library), matching Library's style: small modules, comments that explain why.
- Keep parsing pure and testable: `core/` (no I/O beyond what's passed in) vs `server/` (Express, DB, file system).
- Prefer Node built-ins; ask before adding a dependency that isn't clearly needed.
