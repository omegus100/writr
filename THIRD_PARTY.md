# Third-party software

Writer only ships permissively licensed code (MIT, BSD, Apache, ISC and similar). No GPL code is
copied or imported. `npm run licenses` lists every package that ships in the app and flags anything
that isn't plainly permissive. Run it after adding a dependency, and add the dependency here.

## Added for Writer (Phase 1)

Direct dependencies of `core/` (import, parsing and comparison):

| Package | Version | License | Why |
|---|---|---|---|
| [mammoth](https://github.com/mwilliamson/mammoth.js) | 1.13 | BSD-2-Clause | DOCX → HTML |
| [jszip](https://github.com/Stuk/jszip) | 3.10 | MIT **or** GPL-3.0-or-later (dual), used under **MIT** | Reading DOCX/EPUB zips, writing EPUBs. Mammoth already depends on it, so listing it directly adds no new code. |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | 0.8 | MIT | Reading `.scrivx` binders, EPUB package/TOC files, DOCX `core.xml`. Also already a Mammoth dependency. |
| [pdfjs-dist](https://github.com/mozilla/pdf.js) | 6.5 | Apache-2.0 | PDF text and dates (the reader will use the same library later) |

What those pull in (all permissive):

| Package | License | Pulled in by |
|---|---|---|
| argparse 1.0.10 | MIT | mammoth |
| base64-js | MIT | mammoth |
| dingbat-to-unicode | BSD-2-Clause | mammoth |
| lop, option | BSD-2-Clause | mammoth |
| duck | BSD-2-Clause (from its LICENSE file; `package.json` only says "BSD") | mammoth → lop |
| underscore | MIT | mammoth |
| xmlbuilder | MIT | mammoth |
| sprintf-js | BSD-3-Clause | argparse |
| pako 1.0.11 | MIT AND Zlib (both permissive) | jszip |
| lie, immediate, setimmediate | MIT | jszip |
| readable-stream 2, core-util-is, inherits (ISC), isarray, process-nextick-args, safe-buffer, string_decoder, util-deprecate | MIT / ISC | jszip |
| @napi-rs/canvas | MIT | pdfjs-dist, **optional**: only for rendering pages, not text. The Docker image installs `core/` with `--omit=optional`, so it isn't shipped. |

Not used, on purpose:

- **RTF**: no npm package. The permissively licensed RTF parsers are unmaintained and mishandle the
  `\uN` escapes Scrivener writes for every non-ASCII character, so `core/lib/rtf.js` implements the
  small subset a manuscript needs (text, paragraphs, bold/italic/underline, Windows-1252 and Unicode
  escapes, `\info` dates).
- **jsdiff**: draft comparison uses word shingles (`core/compare.js`), which needs no library. jsdiff
  (BSD-3-Clause) is the likely choice for the side-by-side "Compare to current" view in a later phase.
- Calibre, Calibre-Web, Audiobookshelf and other GPL projects: no code copied or imported.

## Added for Writer (Phase 3)

| Package | Version | License | Why |
|---|---|---|---|
| [pdfjs-dist](https://github.com/mozilla/pdf.js) (client) | 6.5 | Apache-2.0 | The PDF reader. Loaded only when a PDF draft is opened. Its optional native canvas isn't used in the browser. |

The EPUB reader is the app's own: the server extracts each chapter from the EPUB (with core's
`readEpub`) and the page shows it as HTML. That keeps text in the page (needed for read-aloud
highlighting later) and avoids epub.js, which is unmaintained. No other new packages.

## Kept from the Library app

Server (`server/`): express 5, cors, dotenv (BSD-2-Clause), @libsql/client and its native binaries
(MIT), with their dependencies, all MIT/ISC/BSD/Apache-2.0.

Client (`client/`): react, react-dom, react-router-dom, @tanstack/react-query, axios, date-fns, all
MIT. Build tools (vite, @vitejs/plugin-react) are dev dependencies and don't ship. Removed from the
Library app: filepond and its plugins, mongoose, axios on the server.
