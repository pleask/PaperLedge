# PaperLedge

PaperLedge is a Mac reference manager that keeps your library in an ordinary folder. Save a paper and you’ll find its PDF, citation details and Markdown notes together in Finder. You can share the folder through Google Drive, iCloud Drive or Dropbox and read the papers in whichever app you like.

**[Download PaperLedge for Apple silicon](https://github.com/pleask/PaperLedge/releases/download/v0.5.2/PaperLedge-0.5.2-Mac-arm64.zip)** · [User guide](docs/guide.md) · [Safari extension](docs/safari.md) · [Build from source](docs/development.md)

[![Watch the PaperLedge tutorial. Import a group library from Zotero, find a colleague’s comment and add a note.](docs/tutorial.webp)](https://github.com/pleask/PaperLedge/releases/download/v0.5.2/PaperLedge-tutorial.mp4)

[Watch or download the 82-second tutorial](https://github.com/pleask/PaperLedge/releases/download/v0.5.2/PaperLedge-tutorial.mp4) · [Transcript and chapters](docs/tutorial.md) · [English captions](https://github.com/pleask/PaperLedge/releases/download/v0.5.2/PaperLedge-tutorial.en.srt)

## Get started

The download runs on Apple silicon Macs with macOS 13 or later. You can use it without installing Papis, Codex or a separate runtime.

1. Unzip the download and drag **PaperLedge** to **Applications**. This preview build is signed locally and hasn’t been notarised by Apple. If macOS blocks it, read [Apple’s guidance](https://support.apple.com/en-us/102445) and only proceed if you trust the download.
2. Choose **Open or create a library** and drop a PDF into the window, open an existing [Papis](https://papis.readthedocs.io/) library or [import a Zotero library](docs/guide.md#import-from-zotero). The importer copies collections, notes and available attachments. Zotero keeps its own copy, and subsequent edits stay in the app where you made them.
3. Double-click a paper to read it. PaperLedge uses [PaperPane](https://github.com/pleask/PaperPane) if installed, then your usual PDF reader. Pick a different one in **Settings → PDF reader**.
4. Select **Notes** to read comments and highlights. Choose **Add note** or **Edit note** to write in Markdown, then press **⌘S**. Hover over the notebook icon on a paper to read the note without leaving your place. To cite the paper, copy its citation key or BibTeX entry from **Details**.

## Fix a reference

If a paper you saved from Safari shows up under its web address, open **Details** and click the **Fix** wand beside **Edit**. PaperLedge can recover the title, authors and year from the paper itself. Check the changes above **Citation**, where you can also undo them.

[See a before-and-after example](docs/guide.md#fix-reference-metadata) · Available in PaperLedge 0.5.5 and later.

## Find a paper even if you’ve forgotten its title

Press **⌘F** and start typing in the bar at the bottom. Suggestions appear as you type without moving the list. Click one to inspect the paper or press **Enter** to submit a request.

| Try this                                        | What happens                                                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Find papers Robin commented on`                | See which papers have comments attributed to Robin, including comments imported from Zotero.                |
| `Find online METR Anthropic control assessment` | Look for the original publication. Check the source and preview the page before deciding whether to add it. |
| `Add 2010.11929`                                | Look up an arXiv record and review the proposed reference. DOIs and public HTTPS links work too.            |
| `How did the authors choose their sample?`      | With ChatGPT connected, ask about a paper and open the passages behind the answer.                          |

**Search online** also appears when a title has no close match in the library. Without signing in, you can search scholarly catalogues or paste a link. Sign in with ChatGPT for wider web search, searches by description and questions about the papers. For articles you’re reading in Safari, the [clipper](docs/safari.md) can save a passage or an offline copy.

## Share a library

Put the library in a synced folder and [invite people through your storage provider](docs/guide.md#share-a-library). Each installation writes its own note file, so two colleagues can keep notes on the same paper. Everyone with access to the folder can read the files in it. Check the contents before sharing, especially after a Zotero import.

With PaperLedge 0.5.3 and PaperPane 0.7.3 or later, click the page number on an annotation to open that passage in PaperPane. **Link page** adds a link to a PDF page while you’re writing a note. You can read the formatted notes in PaperLedge with any PDF reader.

## Privacy

Suggestions, PDF imports and Zotero imports run locally. Public searches can send the search terms to scholarly catalogues or web search. When you use ChatGPT, it can receive your question, relevant passages, reference details and recent conversation. Shared notes are excluded from answers unless you opt in. See [what leaves your Mac](docs/guide.md#what-leaves-your-mac) for details.

If you run into a problem, check the [troubleshooting guide](docs/guide.md#troubleshooting) or [open an issue](https://github.com/pleask/PaperLedge/issues). Use a made-up example in a public report so your papers, notes and account details stay private.
