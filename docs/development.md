# Developing PaperLedge

[PaperLedge](../README.md) · [Library guide](guide.md) · [Safari extension](safari.md)

PaperLedge is an Electron app for Apple silicon Macs. The packaged app includes its own runtime, PDF text helper and Safari extension. You only need the tools below to build or test it.

## Run a checkout

Use an Apple silicon Mac with Node.js 24 or later, npm and the Apple Command Line Tools. Run these commands at the repository root.

```sh
npm ci
npm run build
npm test
npm run test:ui
```

To try the app interactively, run `npm start`. It rebuilds the app and opens a regular window. Use a disposable library when testing changes to file handling. The automated UI tests open hidden windows with temporary profiles and synthetic libraries.

`npm run build` bundles the interface and its search worker into `dist/` and prepares the extension in `dist/Safari/`. It also creates the app icon, compiles the Swift PDFKit helper and builds the Objective-C extension handler in `work/`. Rebuild after changing those sources. To test ChatGPT sign-in in the development app, run `npm run package` once to prepare the pinned helpers.

## Where to start

| Area                           | Code                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows, menus and file access | [Electron main process](../desktop/main.cjs) and [preload bridge](../desktop/preload.cjs)                                                                                                                     |
| Library, folders and notes     | [Library](../desktop/library.cjs), [folder tree](../desktop/folders.cjs) and [consistency checks](../desktop/check.cjs)                                                                                       |
| Search and questions           | [Prompt](../src/Prompt.jsx), [local worker](../src/suggestions.js), [command handling](../desktop/command.cjs), [activity filters](../desktop/activity.cjs) and [evidence selection](../desktop/research.cjs) |
| Zotero                         | [Import worker](../desktop/zotero-worker.cjs), [SQLite snapshot](../desktop/zotero-db.cjs) and [import logic](../desktop/zotero-import.cjs)                                                                   |
| Safari                         | [Popup](../safari/popup.js), [page capture](../safari/snapshot.js), [native handler](../tools/Handler.m) and [snapshot sanitisation](../desktop/archive.cjs)                                                  |

The apps share a light and dark palette in `src/elvet.css`. Keep the two copies identical. The tests compare them when the reader checkout is available and check text and focus contrast in both modes.

### Note locations

[PaperLedge](../desktop/locations.cjs) validates a clicked location against the current entry and opens its attachment through macOS. It leaves a short-lived hint in the private application support directory, keyed by a hash of the absolute path. The hint contains a document digest, a zero-based page and, for annotations, an identifier. It contains no file path or note text. PaperPane only consumes the hint when macOS opens the matching file and checks the digest before navigating. The link cannot grant access to an arbitrary file.

[The notes renderer](../src/NoteMarkdown.jsx) builds a limited set of React elements without HTML injection or remote images. [Imported annotations](../desktop/note-entries.cjs) use the Zotero records when the accompanying Markdown still matches the original export. Manual changes to the Markdown take precedence.

### Library format

PaperLedge walks nested directories looking for Papis entries named `info.yaml`. It reads and writes the files directly. It doesn’t run Papis configuration scripts or update the Papis CLI cache. Here’s an entry with several optional files.

```text
Research/
  Methods/
    example2026transfer-37b24b38/
      info.yaml
      paper.pdf
      paper.pdf.paperpane-<id>.json
      snapshot.html
      shelf-45ab9de842fe.md
      clip.md
```

The YAML uses `ref` for the citation key, `papis_id` for an identifier, `tags` for labels and `files` and `notes` for paths relative to the entry. PaperLedge adds `shelf_*` fields for details such as provenance, checksums and title corrections. It skips symlinks and paths that escape the folder. Preserve unknown YAML fields and comments when changing the writer.

Each installation writes a separate `shelf-<id>.md` note. PaperPane annotations saved beside a document use separate JSON files. Keep the entire entry together when moving it. For Zotero imports, also preserve the hidden `.zotero-import.json` manifest at the library root and `.zotero.json` in each imported entry. See the [library guide](guide.md) for repeat imports and shared folders.

To inspect the folder with Papis, bypass its cache for this invocation.

```sh
papis -s use-cache false -l "/path/to/library" list --all
```

PaperLedge expects the standard metadata filename. For specialised BibTeX fields or types, check the output of Papis’s own exporter.

### Data boundaries

Typing in the bottom bar searches local metadata in a worker. Sending a request can invoke ChatGPT or a public catalogue. The [account helper](../desktop/account.cjs) uses the app’s own sign-in. The [reader](../desktop/terra-session.cjs) reuses a local process and starts a separate ephemeral thread for each model request. The app supplies recent context explicitly. The [library guide](guide.md) explains which data can leave the Mac. Shared notes require an explicit opt-in before the assistant can use them as evidence.

The importer copies the Zotero database and its write-ahead log, when present, into temporary storage before opening SQLite. For bug reports, reproduce the problem with [synthetic records](../tests/fixture-zotero.cjs). Real library files, screenshots, captured pages, user profiles and helper logs may contain confidential information.

## Additional tests

Run `npm run build` first. The default tests cover local behaviour, including Zotero import, contributor queries and the selection of evidence. The [article search test](../tests/agent-search-ui.mjs) uses simulated network and sign-in responses to check that searches stay local until you choose an online lookup. The following checks need other software, network access or a signed-in developer account.

| Command                                                    | What it exercises                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx playwright install webkit` then `npm run test:webkit` | Runs the popup in headless WebKit against synthetic pages and tests the native assembly of single and multipart clips.                                                                                              |
| `npm run test:reading`                                     | Uses the saved WebKit fixture to open a snapshot and exchange annotations with a built sibling `../PaperPane` checkout (0.8 or later). Run the WebKit test first. Set `PAPERPANE` to point to a different checkout. |
| `npm run test:links`                                       | Opens temporary PDFs and saved pages in a built PaperPane 0.8+ checkout. Checks printed labels, shared comments, Zotero IDs, page links, appearance and the fallback when no reader is installed.                   |
| `PAPIS=/path/to/papis npm run test:papis`                  | Reads and writes a temporary library in both applications and checks the attachments, notes, tags, custom fields and BibTeX.                                                                                        |
| `PAPERLEDGE_ONLINE_TEST=1 npm run test:ui`                 | Adds online lookup, PDF download and duplicate checks to the UI suite.                                                                                                                                              |
| `npm run test:live`                                        | Fetches a public arXiv PDF and looks up a DOI through Crossref.                                                                                                                                                     |
| `npm run test:assistant`                                   | Asks a question about fictional measurements and checks the answer and citation.                                                                                                                                    |
| `npm run test:commands`                                    | Exercises semantic search, follow-ups and online discovery with public and fictional records.                                                                                                                       |

The last two commands use the developer’s signed-in Codex CLI and count towards the account’s usage limits. The WebKit suite simulates Safari’s messaging API. Check the actual [Safari setup and handoff](safari.md) on a Mac before claiming end-to-end extension support.

## Build a local app

```sh
npm run package
version=$(node -p "require('./package.json').version")
bundle="release/$version/PaperLedge-darwin-arm64/PaperLedge.app"
codesign --verify --deep --strict "$bundle"
"$bundle/Contents/MacOS/PaperLedge" --shelf-self-test
```

[Packaging](../tools/package.mjs) bundles the main process and Zotero worker, embeds the Safari extension and copies the runtime helpers and notices. The [helper installer](../tools/codex-runtime.mjs) checks for matching local binaries before downloading the pinned package. It verifies the archive checksum on download and checks each helper’s hash and signing identity. The hidden smoke test exercises the packaged app with a disposable profile, including local suggestions, clip review and Zotero preview.

The build uses ad hoc signatures. A successful `codesign` check verifies the bundle’s integrity without establishing a publisher identity or notarising the app. For a Developer ID release, follow Apple’s guidance on [distributing the Safari extension](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) and [notarising macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/).
