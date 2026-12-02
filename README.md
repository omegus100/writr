# Writer

A self-hosted app for writers to **import, organize, read and listen to their own manuscripts**.
Each writing project holds its drafts, outlines, characters, world notes, ideas and research. You
see all projects at once, and open one to see its current draft plus its history.

Status: Phases **1** (importer CLI), **3** (web UI: shelf, project page, reader), **4** (import
review and editing), **5** (Listen) and **6** (NAS packaging: Portainer, see [DOCKER.md](DOCKER.md)) are done. See [SPEC.md](SPEC.md) for the full plan and [BACKLOG.md](BACKLOG.md)
for feedback queued for after the planned phases.

- `core/`: import, parsing and comparison. Plain CommonJS with no Express, DOM or file system, so
  the phone app can reuse it later.
- `server/`: Express 5 + SQLite (libSQL), the importer's file and database side, owner sign-in.
- `client/`: React 19 + Vite shell (Layout, theme, sign-in, settings).
- `scripts/import.js`: the importer CLI.

## Setup

Needs Node 22.13+.

```
npm install          # dev tools (concurrently)
npm run install-all  # core + server + client packages
npm test
```

## Import manuscripts

```
node scripts/import.js <folder>              # dry run: prints the plan, writes nothing
node scripts/import.js <folder> --apply      # import
```

- `<folder>` is an **ingest folder**: each top-level folder is one project, each loose file is one
  project. Default: `<data>/ingest`.
- `--project` imports the folder itself as **one** project (a book folder holding `Draft 1`,
  `Draft 2`, a `.scriv`, `Characters/`...). The dry run suggests it when the folder looks like one book.
- `--json` prints the plan as JSON; `--save-plan plan.json` saves it.
- `--data <dir>` picks the data folder (default `DATA_DIR`, else `server/data`).

The importer only **reads** your files: everything is copied into the library. Running `--apply`
again only adds what's new: files are matched by content, so a new `v3.docx` becomes a new draft
and nothing else changes.

### What the plan shows

For each project: its drafts in date order (word count, the date inside the file, format), the
closest other draft with a similarity %, which chapters changed, and a suggestion: import, skip as
a duplicate or backup, or import as a **partial revision** of a full draft. Then the items per
category, files to review, and warnings (for example, many files sharing one timestamp because they
were copied).

### Data folder

```
<data>/
  ingest/       drop zone (uploads land here: PUT /api/ingest/files/<path>)
  library/      app-managed, one folder per project (never edit by hand)
    <project>/
      project.json          everything the database knows about the project
      drafts/01-<draft>/    manuscript.epub (or .pdf), source/ (the originals), text/, snapshots/
      outlines/ characters/ world/ ideas/ research/ misc/
  config/       import-rules.json, categories.json (written on the first --apply; edit freely)
  library.db
```

### Formats

| Format | Handling |
|---|---|
| DOCX | Mammoth → HTML → chapters split on headings (or "Chapter 3" lines) → EPUB |
| EPUB | kept as-is; chapters from its table of contents |
| PDF | kept as PDF; text extracted with pdf.js for word count and comparison |
| TXT / MD | → HTML → EPUB |
| RTF | built-in parser → HTML → EPUB |
| Scrivener 2 and 3 | binder order, chapters/scenes, synopses (plus a generated outline), notes, labels/status/keywords, snapshots; Research, Characters, Places and Trash folders sorted into categories |

## Use the app

```
npm run dev          # API on :5000, site on http://localhost:3000
```

**Local mode:** until an account exists, the app trusts requests from the same computer (direct
connections only, never ones forwarded by a proxy), so there's no sign-in on your own machine.
Before using it from another device, create an account; from then on everything needs sign-in,
this computer included. Open the app from the other device and enter the **setup code** the server
prints in its window (it appears whenever no account exists), or:

```
cd server
node scripts/create-owner.js you@example.com
```

Set `LOCAL_MODE=off` to require sign-in even without an account.

- **Home**: rows by status (Currently writing, Shelved, Finished, Ideas). Sort by last edited (the
  date inside the newest draft), title or word count.
- **Project page**: the current draft (Read, Listen), tabs for Chapters (with Scrivener
  synopses, notes, labels and snapshots), Outline, Characters, World, Ideas, Research and any custom
  categories, and the previous drafts with **Compare to current**.
- **Import** (in the menu): scan a folder (nothing is written), then change any decision before
  importing: which drafts and items come in, draft names, full or partial revision, the current
  draft, item categories (or a new one), project title and status.
- **Editing after import**: change a project's status or title, pin any draft as current (or unpin
  to follow the newest full draft), rename drafts and add a note ("Camp NaNoWriMo 2013"). Files
  never move.
- **Reader**: EPUB drafts chapter by chapter (text size, ← → keys, remembers where you were); PDF
  drafts with pdf.js.
- **Listen** (project page or the reader's Listen button): the device's own voices read the draft
  aloud, highlighting the sentence being read and carrying on into the next chapter. Click any
  sentence to start there; speed and voice are remembered. Voices on the device come first (they
  work offline); online voices are labeled. EPUB drafts only for now (not PDFs).

**Try it without your manuscripts:** `node scripts/sample-library.js --serve` builds a sample
library from the synthetic test material in `server/data-sample` (git-ignored) and starts the API;
the sample login is in `server/data-sample/LOGIN.txt`. Run the client with `npm run client`.

Docker/NAS: [DOCKER.md](DOCKER.md). Environment variables: [ENV_SETUP.md](ENV_SETUP.md).
Licenses: [THIRD_PARTY.md](THIRD_PARTY.md) (`npm run licenses` checks every shipped package).

## Tests

`npm test` runs Node's built-in test runner over `test/`. All fixtures are **synthetic** (generated
by `test/fixtures/builders.js`, or tiny hand-written files). Never commit real manuscripts: pass
real folders by path at run time.
