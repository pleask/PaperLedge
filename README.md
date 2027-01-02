# PaperLedge

PaperLedge is a reference manager for Linux and macOS. Your library is an ordinary folder. Each paper has its own subfolder with the PDF, citation details and Markdown notes, so you can open the files in the apps you already use.

**PaperLedge 0.6.0** · [Mac (Apple silicon)](https://github.com/pleask/PaperLedge/releases/download/v0.6.0/PaperLedge-0.6.0-Mac-arm64.zip) · [Linux (Debian or Ubuntu, x86-64)](https://github.com/pleask/PaperLedge/releases/download/v0.6.0/paperledge_0.6.0_amd64.deb) · [Chrome ZIP](https://github.com/pleask/PaperLedge/releases/download/v0.6.0/PaperLedge-Chrome-0.6.0.zip) · [Release notes and checksums](https://github.com/pleask/PaperLedge/releases/tag/v0.6.0)

[Installation](#get-started) · [User guide](docs/guide.md) · [Chrome extension](docs/chrome.md) · [Safari extension](docs/safari.md) · [Build from source](docs/development.md)

## Organise papers and copy citations

Drop in a PDF or [import a Zotero library](docs/guide.md#import-from-zotero) with its collections, notes and available attachments. Browse by folder or tag. In **Details**, click the citation key to copy it, choose **BibTeX** for a single entry or use **Export** for the whole list.

<p align="center">
  <a href="docs/library.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/library-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/library-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/library-dark.png">
      <img src="docs/library.png" alt="The record for Measuring the Evening Sky shows its tags, abstract, citation key and BibTeX button.">
    </picture>
  </a>
</p>

## Save a passage or a whole webpage

Select a sentence in Chrome and open [**Save to PaperLedge**](docs/chrome.md). Choose **Keep an offline snapshot** to save the article as well as the quotation. Click **Download clip**, open the `.shelfclip` file and review it before saving. Later, **Open snapshot** shows the saved copy in PaperPane and **Source** opens the live page.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/chrome-dark.png">
    <img src="docs/chrome.png" width="330" alt="Chrome has the selected star count and the offline snapshot checked for Counting stars at dusk.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/saved-page-dark.png">
    <img src="docs/saved-page.png" width="332" alt="The saved reference in PaperLedge offers Open snapshot, Source and a BibTeX citation.">
  </picture>
</p>

## Fix a reference saved under a web address

When the title is just a URL, click the **Fix** wand in **Details**. In this example, PaperLedge reads the first page of the PDF and recovers the title, authors and year. [Review the changes](docs/guide.md#fix-reference-metadata) above **Citation**. The original citation key still works in your manuscript.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/fix-before-dark.png">
    <img src="docs/fix-before.png" width="330" alt="Before correction, the title and citation key both come from the PDF’s web address.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/fix-after-dark.png">
    <img src="docs/fix-after.png" width="330" alt="After correction, Survey of Migratory Birds has three authors, a 2025 publication date and the original citation key.">
  </picture>
</p>

## Find a colleague’s comment

You remember Robin asking about moonlight, but which paper was it? Enter `Find papers Robin commented on` in the bar at the bottom. Hover over the notebook icon to read the comment without leaving the results. [Search by contributor](docs/tutorial.md) works offline, including for comments imported from Zotero.

<p align="center">
  <a href="docs/comments.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/comments-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/comments-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/comments-dark.png">
      <img src="docs/comments.png" alt="The search for comments by Robin finds two papers, including Measuring the Evening Sky.">
    </picture>
  </a>
</p>

## Open a note at the original passage

In this example, clicking **p. 3** beside Robin’s comment in **Notes** opens [PaperPane](https://github.com/pleask/PaperPane) at the yellow highlight. Jess’s comment opens the green one on the same page. For a saved article, click **Snapshot**. You can also [link a page](docs/guide.md#read-and-link-notes) from your own Markdown notes.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/notes-dark.png">
    <img src="docs/notes.png" width="307" alt="PaperLedge lists Robin’s and Jess’s comments with links to page 3.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/passage-dark.png">
    <img src="docs/passage.png" width="355" alt="PaperPane opens page 3 with Robin’s yellow highlight, Jess’s green highlight and the table of star counts.">
  </picture>
</p>

## Get started

**Debian or Ubuntu** · Download the x86-64 package and run `sudo apt install ./paperledge_0.6.0_amd64.deb` in your downloads folder. Open **PaperLedge** from the applications menu or run `paperledge`.

**Mac** · On Apple silicon with macOS 13 or later, unzip the download and drag **PaperLedge** into **Applications**. This build is signed locally and hasn’t been notarised by Apple. If macOS blocks it, review [Apple’s guidance](https://support.apple.com/en-us/102445) and only proceed if you trust the download.

1. Choose **Open or create a library** and select an empty folder or an existing [Papis](https://papis.readthedocs.io/) library. You can start without Papis or a ChatGPT account.
2. Double-click a paper to read it. PaperLedge opens PDFs in PaperPane if installed, then falls back to your usual reader. To change it, choose **Settings → PDF reader**.
3. Choose **Notes → Add note**, write a reminder and press **Ctrl+S** (**⌘S** on Mac) to save.

Both desktop packages include the Chrome extension. Use **Chrome extension → Show extension folder** to [set it up](docs/chrome.md#install-the-extension).

## Search and ask questions

Press **Ctrl+F** (**⌘F** on Mac) to filter the visible references by title, author, tag, year, identifier or keywords. This search stays on your computer. Press **Escape** to clear it.

Press **Ctrl+J** (**⌘J** on Mac) to ask PaperLedge a question. With a [connected model](docs/providers.md), chat can search the library, read passages, check public pages and PDFs, and cite both kinds of evidence in one answer. Open **+ → Allow web research** to turn public lookups off.

| Try this                                                         | What happens                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `What’s the link for Attention Is All You Need?`                 | Open or copy a matching source address in the answer.                          |
| `Compare this paper with recent research on estuary bird counts` | Inspect the saved passages and public sources behind a comparison.             |
| `Find all the papers Dana commented on`                          | See local results with a count for each reference.                             |
| `Add 2010.11929`                                                 | Review an arXiv record before saving it. DOIs and public HTTPS links work too. |

![A fictional survey compared with a public report in PaperLedge](docs/agent-research.png)

You can filter your library, search by contributor and look up titles in public scholarly catalogues without signing in. See [search and questions](docs/guide.md#search-and-ask-questions) for examples and limits.

## Share a library

Put the library in a synced folder and [invite people through your storage provider](docs/guide.md#share-a-library). Each installation writes its own note file, so colleagues can keep notes on the same paper. Anyone with folder access can read the documents and notes. Check the contents before sharing, especially after a Zotero import.

## Privacy

The top search box, PDF imports and Zotero imports run locally. When web research is on, chat can send a topic from your current message and follow-up terms based on public results to a catalogue or search service. Your chosen reader can receive your question, relevant passages, reference details and recent conversation. Shared notes are excluded from answers unless you opt in. See [what leaves your computer](docs/guide.md#what-leaves-your-computer) for details.

If you run into a problem, check the [troubleshooting guide](docs/guide.md#troubleshooting) or [open an issue](https://github.com/pleask/PaperLedge/issues). Use a made-up example in a public report so your papers, notes and account details stay private.
