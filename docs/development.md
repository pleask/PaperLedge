# Developing PaperLedge

[PaperLedge](../README.md) · [Library guide](guide.md) · [Chrome extension](chrome.md) · [Safari extension](safari.md)

PaperLedge is an Electron app for Linux and Apple silicon Macs. Both packages built from this checkout include the ChatGPT helper and Chrome extension. The Mac app also includes the Safari extension.

## Run a checkout

Use Node.js 24 or later and npm. On a Debian or Ubuntu desktop, install `poppler-utils` for PDF extraction and `curl` for packaging. On an Apple silicon Mac, install the Apple Command Line Tools. Run these commands at the repository root.

```sh
npm ci
npm run build
npm test
npm run test:ui
```

To try the app interactively, run `npm start`. It rebuilds the app and opens a regular window. Use a disposable library when testing changes to file handling. The `test:ui` suite opens hidden windows with temporary profiles and synthetic libraries. If your Linux desktop restricts Chromium’s sandbox for local binaries, use the [installed package](#linux-package) for interactive use. Keep the sandbox enabled when opening real libraries.

`npm run build` bundles the interface, search worker and icons into `dist/`. On Linux, the [PDF adapter](../desktop/poppler.cjs) uses `/usr/bin/pdfinfo` and `/usr/bin/pdftotext` from Poppler, including first-page line positions for title and author repair. On Mac, the build prepares the extension in `dist/Safari/`, compiles the Swift PDFKit helper and builds the Objective-C extension handler in `work/`. Rebuild after changing those sources. To test ChatGPT sign-in in the development app, run `npm run package` once to prepare the pinned helpers.

The regular build also prepares `dist/Chrome/`. To build just the Chrome extension and produce a ZIP under `release/`, install `zip` and run `npm run build:chrome` after `npm ci`. Follow the [Chrome guide](chrome.md) to load this directory.

## Where to start

| Area                           | Code                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows, menus and file access | [Electron main process](../desktop/main.cjs) and [preload bridge](../desktop/preload.cjs)                                                                                                                                                                                                                      |
| Library, folders and notes     | [Library](../desktop/library.cjs), [folder tree](../desktop/folders.cjs) and [consistency checks](../desktop/check.cjs)                                                                                                                                                                                        |
| Search and questions           | [chat](../src/AgentBar.jsx), [local worker](../src/library-search.js), [research loop](../desktop/library-agent.cjs), [source checks](../desktop/agent-sources.cjs), [command handling](../desktop/command.cjs), [activity filters](../desktop/activity.cjs) and [evidence selection](../desktop/research.cjs) |
| Zotero                         | [Import worker](../desktop/zotero-worker.cjs), [SQLite snapshot](../desktop/zotero-db.cjs) and [import logic](../desktop/zotero-import.cjs)                                                                                                                                                                    |
| Chrome                         | [Popup](../chrome/popup.js), [builder](../tools/chrome.mjs), [shared capture](../safari/capture.js) and [clip import](../desktop/import.cjs)                                                                                                                                                                   |
| Safari                         | [Popup](../safari/popup.js), [page capture](../safari/snapshot.js), [native handler](../tools/Handler.m) and [snapshot sanitisation](../desktop/archive.cjs)                                                                                                                                                   |

The apps share a light and dark palette in `src/elvet.css`. Keep the two copies identical. The tests compare them when the reader checkout is available and check text and focus contrast in both modes.

### Offline search

[Full text](full-text.md) uses [a separate worker](../desktop/full-text-worker.cjs) and a per-library [SQLite FTS index](../desktop/full-text-index.cjs). [Attachment extraction](../desktop/full-text-input.cjs) uses Poppler on Linux or PDFKit on macOS. Optional OCR uses Tesseract or Apple Vision. Run `npm run test:full-text` after building to exercise search, opening matches and clearing the index.

### Note locations

[PaperLedge](../desktop/locations.cjs) validates a clicked location against the current entry and opens its attachment in PaperPane. It leaves a short-lived hint in the private application support directory, keyed by a hash of the absolute path. The hint contains a document digest, a zero-based page and, for annotations, an identifier. It contains no file path or note text. PaperPane only consumes the hint when opening the matching file and checks the digest before navigating. The link cannot grant access to an arbitrary file.

[The notes renderer](../src/NoteMarkdown.jsx) builds a limited set of React elements without HTML injection or remote images. [Imported annotations](../desktop/note-entries.cjs) use the Zotero records when the accompanying Markdown still matches the original export. Manual changes to the Markdown take precedence.

An [explicit passage link](evidence.md) can also include the selected passage, a question and a comparison excerpt. Build both apps on the same branch in sibling folders named PaperPane and PaperLedge. Run `npm run test:evidence` in PaperLedge for a paired Electron test with simulated answers, local PDFs and saved webpages.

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

The top filter searches metadata in a worker. Drafts stay on the device until submission. Ordinary connected chat uses [one loop](../desktop/library-agent.cjs) with up to eight tool steps and a final answer. The first turn includes the request and permitted conversation context. The reader can pull in a selection, earlier results, catalogue matches, passages or contributor activity as needed. Only an explicit single-item scope includes its record up front. Keep the scope check before ranking and paging in [full-text search](../desktop/full-text-index.cjs). The app computes counts and supplies source locations.

[Public research](../desktop/agent-sources.cjs) has a separate input boundary. A fresh request without tools can select an exact topic from the current user message or authorise reading links supplied in it. The public helper can reformulate that topic using previous public results. Private tool arguments, saved addresses, notes and conversation history stay out of public requests. The web switch and the provider’s online permission both apply. Bound public research to four tool invocations. Search results are leads. Validate every destination and redirect in [the public URL policy](../desktop/public-policy.cjs) and [the downloader](../desktop/import.cjs). The main process issues opaque preview tickets for opening sources and reusing public evidence. Keep the same URL policy in PaperPane.

A reader can offer a metadata check or request a local batch preview. [The repair queue](../desktop/repair.cjs) holds server-side proposals for 15 minutes. The renderer can choose a subset of the reviewed records. Check the library, model and revisions before applying any changes. Keep citation keys, manual edits and undo intact.

Test with `node --test tests/{library-agent,full-text,import,metadata,polish}.test.mjs` and `npm run test:ui`. Include an unfamiliar host, a second attachment, a non-English question, a zero-result filter and an unavailable public service. Compare request counts, prompt sizes, unrelated records disclosed and verified results on the same fixtures when changing tool limits.

Sending a request can invoke ChatGPT or a public catalogue. The [account helper](../desktop/account.cjs) uses the app’s own sign-in. The [reader](../desktop/terra-session.cjs) reuses a local process and starts a separate ephemeral thread for each model request. The app supplies recent context explicitly. The [library guide](guide.md) explains which data can leave your computer. Shared notes require an explicit opt-in before the assistant can use them as evidence.

The importer copies the Zotero database and its write-ahead log, when present, into temporary storage before opening SQLite. For bug reports, reproduce the problem with [synthetic records](../tests/fixture-zotero.cjs). Real library files, screenshots, captured pages, user profiles and helper logs may contain confidential information.

## Additional tests

Run `npm run build` first. The default tests cover local behaviour, including Zotero import, contributor queries and the selection of evidence. The [article search test](../tests/agent-search-ui.mjs) and [assistant test](../tests/library-agent-ui.mjs) use simulated network and model responses to exercise typing, public search, linked sources, review, cancellation and scoped follow-ups. The following checks need other software, network access or a signed-in developer account.

| Command                                                                 | What it exercises                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx playwright install chromium --no-shell` then `npm run test:chrome` | Loads the unpacked extension in a temporary Chrome for Testing profile, triggers its toolbar action on synthetic pages and checks clips in Electron. The test delivers the captured URL and file to app events.               |
| `npx playwright install webkit` then `npm run test:webkit`              | On macOS this checks the WebKit popup and native clip assembly. On Linux, run `node tests/webkit.mjs` for the WebKit checks alone.                                                                                            |
| `npm run test:reading`                                                  | Checks a saved snapshot and shared annotations in a built sibling `../PaperPane` (0.8 or later). Run after WebKit or use `npm run test:reading -- --chrome` after the Chrome test. Override the reader path with `PAPERPANE`. |
| `npm run test:links`                                                    | Opens temporary PDFs and saved pages in a built PaperPane 0.8+ checkout. Checks printed labels, shared comments, Zotero IDs, page links, appearance and the fallback when no reader is installed.                             |
| `PAPIS=/path/to/papis npm run test:papis`                               | Reads and writes a temporary library in both applications and checks the attachments, notes, tags, custom fields and BibTeX.                                                                                                  |
| `PAPERLEDGE_ONLINE_TEST=1 npm run test:ui`                              | Adds online lookup, PDF download and duplicate checks to the UI suite.                                                                                                                                                        |
| `npm run test:live`                                                     | Fetches a public arXiv PDF and looks up a DOI through Crossref.                                                                                                                                                               |
| `npm run test:assistant`                                                | Asks a question about fictional measurements and checks the answer and citation.                                                                                                                                              |
| `npm run test:commands`                                                 | Exercises semantic search, follow-ups and online discovery with public and fictional records.                                                                                                                                 |

The last two commands use the developer’s signed-in Codex CLI and count towards the account’s usage limits. The WebKit suite simulates Safari’s messaging API. Check the actual [Safari setup and handoff](safari.md) on a Mac before claiming end-to-end extension support.

## Release builds on GitHub

Open [Build release packages](https://github.com/pleask/PaperLedge/actions/workflows/release-build.yml), choose **Run workflow** and select the branch or tag to test. The jobs build and test the Mac and Linux apps. Download the archives from the run page within seven days. The Mac archive contains the Apple silicon ZIP. The Linux archive contains the x86-64 Debian package and the standalone Chrome ZIP. Both archives include SHA-256 files. Publication is a separate step.

## Linux package

Run these commands on a Debian or Ubuntu desktop with Node.js 24+ and npm. Build on the target architecture. The x86-64 installer uses the Debian architecture name `amd64`, and the ARM64 target uses `arm64`.

```sh
sudo apt install poppler-utils curl dpkg
npm ci
npm run package
version=$(node -p "require('./package.json').version")
arch=$(dpkg --print-architecture)
sudo apt install "./release/$version/paperledge_${version}_${arch}.deb"
paperledge
```

[Packaging](../tools/package.mjs) verifies the Electron archive and pinned Codex executables, bundles the main process, Zotero worker and full-text worker, then uses [dpkg-deb](../tools/debian.mjs) to produce a local installer without root privileges. Installing through apt sets up Electron’s sandbox helper, dependencies, application menu entry, `.shelfclip` file type and `elvet-paperledge:` link handler. On desktops that prompt for a default application, choose PaperLedge for these clips. No PDF default is changed.

The executable is `/usr/bin/paperledge`. The [Chrome extension](chrome.md) is in `/opt/PaperLedge/resources/Chrome`. Preferences and the app’s separate ChatGPT profile live under `$XDG_CONFIG_HOME/PaperLedge` (normally `~/.config/PaperLedge`). PaperLedge detects PaperPane in `/usr/bin`, `/opt/PaperPane`, `/usr/local/bin` or `~/.local/bin`. Install both apps to open offline snapshots and share annotations. PDF files can also open in the system default reader.

Run `npm run test:linux` on a desktop or virtual display after a build. It opens a window in a temporary profile, exercises file and link handoff between processes, saves a local PDF and checks **Ctrl+S**. To test the installed app, run `npm run test:linux -- /usr/bin/paperledge`. This also checks the bundled assistant can prepare a sign-in URL and cancel the request without opening a browser. Use `paperledge --shelf-self-test` to check a hidden window with a synthetic library, clip and Zotero preview.

## macOS package

```sh
npm run package
version=$(node -p "require('./package.json').version")
bundle="release/$version/PaperLedge-darwin-arm64/PaperLedge.app"
codesign --verify --deep --strict "$bundle"
"$bundle/Contents/MacOS/PaperLedge" --shelf-self-test
```

[Packaging](../tools/package.mjs) bundles the main process, Zotero worker and full-text worker, embeds the Safari extension and copies the runtime helpers and notices. The [helper installer](../tools/codex-runtime.mjs) checks for matching local binaries before downloading the pinned package. It verifies the archive checksum on download and checks each helper’s hash and signing identity. The hidden smoke test exercises the packaged app with a disposable profile, including local filtering, clip review and Zotero preview.

The build uses ad hoc signatures. A successful `codesign` check verifies the bundle’s integrity without establishing a publisher identity or notarising the app. For a Developer ID release, follow Apple’s guidance on [distributing the Safari extension](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension) and [notarising macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/).
