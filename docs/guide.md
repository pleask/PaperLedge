# Using PaperLedge on Linux and macOS

A PaperLedge library is an ordinary folder on your computer. Each reference has its own subfolder containing the bibliographic details, any attachments and the notes people have saved there. You can open an existing Papis library or create one without installing Papis.

[Get PaperLedge](../README.md) · [Import from Zotero](#import-from-zotero) · [Search and ask questions](#search-and-ask-questions) · [Fix metadata](#fix-reference-metadata) · [Share a library](#share-a-library) · [Troubleshooting](#troubleshooting)

<p align="center">
  <a href="library.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="library-detail-dark.png">
      <source media="(max-width: 600px)" srcset="library-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="library-dark.png">
      <img src="library.png" alt="The selected paper’s metadata, tags, abstract and citation key in the Night sky library.">
    </picture>
  </a>
</p>

## Try it with one paper

You can do this offline, without a ChatGPT account. For the keyboard shortcuts below, use **Ctrl** on Linux wherever you see **⌘**. For example, **⇧⌘N** is **Ctrl+Shift+N**.

1. Open PaperLedge and choose **Open or create a library**. In the folder picker, click **New Folder**, give it a name such as “Fieldwork” and click **Use this folder**.
2. Drag a PDF from your file manager into the window. PaperLedge copies it into the active library and reads its details locally. Click **Edit** to change the title or add tags such as `Methods, To read`.
3. Double-click the reference to open the PDF. Back in PaperLedge, click **Notes**, choose **Add note** if the editor is closed, type a reminder and press **⌘S**. Hover over the notebook icon in the list to preview what you wrote.
4. Choose **Details → Show in folder** (**Show in Finder** on Mac). You should see the copy of your PDF, an `info.yaml` file with the reference details and a Markdown file containing your note. The original PDF stays where you found it.

If the same PDF is already in your library, PaperLedge opens the existing reference. If it finds a matching DOI or URL on a reference with no PDF, it attaches the copy there.

To check the details before saving, use **+ → Add a local PDF → Review** in the message bar. Dropping a file directly into a shared library makes the copy available to everyone who has access to that folder.

If you already have a folder of loose PDFs, open a new library and drag the PDFs into it. Opening a folder directly looks for existing Papis records. Use **+** beside **Libraries** to connect another folder.

## Import from Zotero

PaperLedge copies a personal or group library from your local Zotero data. The import leaves Zotero unchanged and works without signing in.

1. In Zotero, download the attachments you want to bring across. If you're unsure what a group library contains, choose a private destination for your first import.
2. In PaperLedge, choose **Library → Import from Zotero…**. If the app can't find the right database, use **Choose Zotero folder…** or **Change source**. In Zotero, **Settings → Advanced → Show Data Directory** reveals the folder containing `zotero.sqlite`.
3. Select **My Library** or a group. Check the counts for references, collections, local PDFs, webpages, notes and annotations. Expand **files to review** for any missing attachments. If you use linked files, select **Choose linked folder…** and point to their base folder.
4. Under **Save to**, click **Choose folder…** and create an empty folder outside your Zotero data, linked files and other libraries. Check the destination and available disk space, then click **Import library**.
5. Review the report and click **View library**. Look under **Folders** for nested collections. A paper in two collections appears in both and has one copy on disk. Tags appear separately.

PaperLedge skips snapshots it recognises as potentially private unless you explicitly include them as original files. Detection can miss sensitive pages. Reference details, usernames, links and notes may also contain private information. Review the folder before sharing it.

### Recover missing attachments or import new papers

Download missing files in Zotero, then repeat the import for the same library. Check the path under **Previous import** or choose the earlier destination yourself. Click **Update library** to add new references and collections and recover previously missing files.

Existing entries keep their PaperLedge edits, notes and folder assignments. Later edits in Zotero stay in Zotero. If you need a fresh copy of everything as it stands today, choose a new empty destination. Keep the hidden `.zotero-import.json` in the library and `.zotero.json` in each imported entry when you move or back up the folder.

## Continue reading

Open a library PDF in PaperPane. Choose **Continue reading** in PaperLedge and double-click the paper to reopen it with its sidebar, position and related tabs. In **Reading**, you can return to unfinished questions or leave yourself a private reminder. [Manage your private reading history](reading.md).

## Search inside files

Use the toolbar’s **Full text** button or **Ctrl+Shift+F** (**⇧⌘F** on Mac). The [offline index](full-text.md) covers every attached PDF, verified saved webpages and clips. Optional OCR can recognise scans. This local search works independently of the assistant.

## Search and ask questions

### Filter saved references

Press **Ctrl+F** on Linux or **⌘F** on Mac. Type in the top search box to narrow the list as you type. Titles, authors, tags, years, abstracts, identifiers and words in saved links are searchable. For a link ending in `shorebird-survey-methods`, try `shorebird survey`. This filter runs locally, including when you’re signed in.

Select a folder or tag first to search within it. **Enter** or **↓** moves to the first match, **↑** to the last. **Escape** clears the text. A separate results chip from a chat search has its own clear button. Click **All references** to start over. The filter leaves your chat draft alone.

### Search the library or look online

Press **Ctrl+J** or **⌘J** to focus chat. **Enter** sends your message and **Shift+Enter** starts a new line. With a [connected reader](providers.md), ask in your own words. The reader decides which steps to take. A general question can be answered without opening any records. For research, the reader can search titles or full text, open passages, compare public sources and cite both kinds of evidence in one answer.

The **Full text** search is also available on its own. See [coverage and privacy](full-text.md#privacy-and-coverage) for what gets indexed. When a check cannot read a document, try a more specific phrase or open the attachment directly.

- Ask `What’s the link for Attention Is All You Need?`. Open the link in your browser or choose **Copy**. A **Library** label indicates a saved address or DOI. A **Web** label indicates an online source. PaperLedge checks returned pages and can read searchable public PDFs. Pages behind logins, scans and sites that block requests can still be missed.
- Try `Compare this paper with recent studies on estuary bird counts`. Expand a numbered passage or **Source excerpt** to check the answer. You can follow up with `What month did the survey cover?` or `What’s the link for the second paper?`.
- If the topic is only in your library, chat can suggest keywords. Choose **Use in a draft** to check or edit the words before you send them. A suggestion on its own does not start a search.
- Include up to three public page links, DOIs or arXiv IDs in a question to compare sources. A list of links on its own opens the import flow.
- To search one folder, select it. With **Automatic** scope, filters restrict chat to current results. Select **+ → Look in → Whole library** to look beyond them. Choose the selected reference to stay with one item. The reader can still see the conversation for this profile. Start **New chat** for a fresh conversation.
- To stop new public lookups, turn off **+ → Allow web research**. PaperLedge remembers the setting on this computer. The connected model still receives the question and relevant context. Use the top box for a fully local search.
- A search leaves the library files alone. Choose **Review & add** on a new source to inspect it before saving. For direct imports, paste a DOI, arXiv ID or public HTTPS link, or send `Add Counting Shorebirds in Estuaries`. Check the match and destination before choosing **Add with PDF** or **Add to library**.

Signed out, you can still use the local filter and contributor searches. For public catalogue results, send `Find online shorebird survey methods`. Wider web search and answers with citations require sign-in.

### Find a collaborator's work

[Follow a worked example](tutorial.md) to find a colleague’s comment and open the passage it refers to.

Suppose Dana has been reviewing the papers for a field study. Send `Find all the papers that Dana has commented on`, then try `And highlights?` or `What about Kim?`. The results include a count for each paper. To see who contributed to one paper, select it and ask `Who commented on this paper?`.

Use the recorded username or display name. A **comment** is text attached to a document. A highlighted passage with no comment counts as a **highlight**. A **note** belongs to the reference as a whole. If you're looking for general notes, try `Find papers with notes by Dana`. A publication author's name alone doesn't count as a contribution.

These searches check the records in the chosen scope locally, including imported Zotero activity and shared PaperPane annotations. PaperLedge can't attribute an unsigned comment to a particular person.

### Ask about the contents

Choose **Settings → Sign in with ChatGPT** or [**Settings → AI providers…**](providers.md) for searches by description and answers with citations. You can add Claude, Gemini, the OpenAI API, an installed Ollama model or an OpenAI-compatible server. For example, send `Find the study that compared two ways to count shorebirds`. Select a result, choose **+ → Look in → Selected paper** and ask `How did the authors avoid counting the same bird twice?` Expand a citation to check the supporting passage.

Click the model name beside the send button or open **Settings → AI model**. Choose **Astra 6.3**, **Sol 6.2**, **Terra 6.1** (the default) or **Luna 6**, or one of your saved profiles. PaperLedge remembers your choice on this computer, independently of PaperPane and anyone sharing your library. Your choice applies to new requests, including AI searches and **Fix**. An answer in progress stays with the original model.

For large libraries, PaperLedge can shortlist up to 120 records and read passages from up to six sources for an answer. PDF extraction covers up to 160 pages and 1.5 million characters. Scans need a text layer for search. It can miss papers or passages. Narrow the scope and ask again if a relevant source is absent.

## Add and organise references

- **A record by hand.** Press **⇧⌘N**. Separate authors with `and` and tags with commas. Use **Choose PDF** to include a local file. To attach one later, select the record and click **Attach PDF**.
- **A webpage or passage.** The [Chrome](chrome.md) and [Safari](safari.md) guides explain how to save a snapshot or a selection. In **Details**, **Source** opens the live site and **Open snapshot** opens a saved copy in PaperPane 0.7 or later. With an older reader, choose **Include page text** in your browser to keep a Markdown copy in **Notes**.
- **Folders and tags.** Select a folder to see its contents and subfolders. Click a chevron to fold a branch without changing the list. Use **Details → Edit** to add tags, then click a tag to see the papers that share it.
- **Citations.** In **Details**, click the citation key to copy it, or **BibTeX** for the whole entry. **Export** saves the current list as a BibTeX file. Choose **All references** first if you want the entire library.

## Follow the evidence

When an answer includes numbered citations, click one to check the passage. Choose **Compare passages** to inspect two sources together. [Follow the evidence](evidence.md) explains how the apps check highlights and handle repeated text.

## Fix reference metadata

Select a reference and open **Details**. If it has several PDFs, choose the one with the title page. Click the **Fix** wand beside **Edit** (PaperLedge 0.5.5 or later).

If a model is connected, [it checks the selected PDF or webpage and any matching publication record](#what-leaves-your-computer). It can recognise a download name saved as a title and read authors arranged in columns. PaperLedge checks the proposed details against the sources before saving them. When signed out, you can still recover a title from a clear PDF heading or a matching DOI.

Check the saved and proposed fields under **Review metadata**. Expand **Evidence** where available. Choose **Apply changes** to update the record, including in a shared library. Cancelling leaves the reference untouched. A changed record requires a new review. **Undo correction** in **Details** restores the previous values.

In this example, PaperLedge finds the title _Survey of Migratory Birds_, three authors and the year on the first page of a fictional PDF. It keeps the original citation key generated from the URL.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="fix-before-dark.png">
    <img src="fix-before.png" width="330" alt="Before using Fix, a URL appears as the title.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="fix-after-dark.png">
    <img src="fix-after.png" width="330" alt="After using Fix, the new details and unchanged citation key appear with Undo correction.">
  </picture>
</p>

**Fix** preserves the key shown in **Details**. For an older Papis record without an explicit key, PaperLedge writes the previous inferred key before editing the metadata. Notes, attachments and the existing folder stay in place. To change the citation key deliberately, use **Edit** and update any documents that cite the old key. Undoing a correction made in an older version can restore that version’s previous key.

**To tidy several titles at once**, filter the list and choose **+ → Look in → Current results**. Ask the reader to clean up the titles, or send `/fix all titles` for a local check. The batch check uses saved records and attached files, preserves printed capitalisation and skips manually corrected titles. Deselect any unwanted proposals before choosing **Apply changes**. If the reader offers a single metadata check in chat, choose **Check and review** to start it.

## Read and link notes

Open **Notes** on a reference to read its formatted notes and annotations. Click **Edit note** to change your own Markdown. The text files stay in the library, so other readers can still use them.

With PaperLedge 0.5.3 and PaperPane 0.7.3 or later, click the **page number** beside a Zotero or shared PaperPane annotation. PaperPane opens the original document and marks the comment or highlight. A printed label such as “iv” can correspond to a different PDF page. PaperLedge uses the annotation’s saved position. **Snapshot** takes you to the comment in a saved webpage. With PaperPane 0.8 or later, the article fits the window as you resize it. Following a link to an open document switches to its tab and brings the passage into view.

To add a link of your own, select words in the note editor, choose **Link page** and enter the page number shown in the PDF reader. If there are several PDFs, choose the attachment too. Click **Insert**, then **Save note**. With no text selected, the page number becomes the link. A link such as `[Table 2](paper.pdf#page=6)` works when the note and attachment move together.

A note about the whole reference has no automatic page link. If the document or its annotation export has changed, PaperLedge keeps the text available and avoids guessing the position. Only notes shared with the folder appear here. PaperPane’s private notebook stays on your computer.

## Choose a reader and decide where notes go

PaperLedge opens PDFs in PaperPane if installed, otherwise in your system default reader. To try another app once, use the arrow beside **Open in…**. To change your preference for PaperLedge, use **Settings → PDF reader**. On Linux, **Choose executable…** lets you select a trusted reader program, such as `/usr/bin/evince`. On Mac, use **Choose app…**. This leaves your system default unchanged.

| Where you write                                               | Who can read it                                                                                           |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| PaperLedge → **Notes** → **Save note**                        | Everyone with access to the library folder.                                                               |
| PaperPane → **Save beside each document**                     | Everyone with access to the document folder. These annotations also appear in PaperLedge's **Notes** tab. |
| PaperPane → **Keep on this computer** or **Keep on this Mac** | The annotations stay local to PaperPane on this computer.                                                 |

To see imported Zotero highlights on the page or share new annotations, use **PaperPane 0.7 or later**. In **Notes**, **Share new notes** changes where future annotations go. Existing private annotations stay private. You can also read imported notes and comments in PaperLedge’s **Notes** tab.

Other PDF readers open the original PDF. To give someone a copy showing the separate annotations, use **Annotated PDF** in PaperPane.

## Share a library

1. Put the whole library folder in a folder synced by Nextcloud, Dropbox, Google Drive, iCloud Drive or another provider. Keep a backup, especially before moving an existing library.
2. Share that folder through your storage provider. Give edit access to people who will contribute. **Anyone with read access can see the documents and saved notes.**
3. Each person opens the same synced folder in PaperLedge using **+** beside **Libraries**, then **Synced folder** on Linux or **Google Drive** or **Other cloud storage** on Mac. Open the existing folder once it has synced. A separate Zotero import would make another library.
4. Each person should check **Settings → Note author** before adding references or writing notes. Each installation writes its own Markdown file per reference. Using the same display name on a second computer doesn't merge the files.

Your storage provider handles permissions, syncing and file recovery. Make the library available offline before travelling. If two people edit the same reference details at once, the changes may conflict. Keep a copy of your draft before reloading a changed record.

To remove a folder from the sidebar, open **Settings → Connected folders → Disconnect**. The files stay on disk and sharing permissions stay in place.

<a id="what-leaves-your-mac"></a>

## Connected libraries

Follow a reference you already own in PaperPane, save the source sentence and review papers that cite it under **Reading**. See [Connect a local library](connected-library.md) for setup, verification and privacy details.

## What leaves your computer

- **Local work.** Filtering with the top box, importing from Zotero, checking a library and reading a local PDF's details run locally. A synced folder still follows your storage provider's settings.
- **Online lookups.** With web research on, a separate reader request considers only your current message and selects a short public phrase from it or permission to read the public links you supplied. The search service can receive that topic and reformulations based on public results. Private tool output, history and notes do not go to the public search helper. A saved address can be shown without visiting it. Check an editable draft before sending it. Keep sensitive details out of web requests and switch off **Allow web research** for private research. Explicit imports with public identifiers or addresses can still contact the named services. When online lookups are allowed, **Fix** can check a record’s DOI or arXiv identifier or its saved source URL. Batch title correction stays local.
- **Connected model.** Requests can send the prompt, recent turns, relevant reference details, abstract excerpts and supporting passages. Saved webpage text and clips can supply evidence. To include reading notes, turn on **+ → Include shared notes in answers**. The reader may also interpret a contributor search, identify a title from a description or help with title formatting. When you click **Fix** while signed in, PaperLedge can send the saved title, source domain, opening text of the selected PDF or webpage (up to 1,600 characters), line positions and byline. It can also send the title, authors, year and venue from the publication record. Fix excludes your notes and conversation.

Only use online features with material you have permission to share. PaperLedge keeps up to 20 exchanges in memory and can use the last five for follow-ups. **New chat** clears the conversation in the app.

## Troubleshooting

| What happened                                      | What to check                                                                                                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A colleague's change hasn't appeared.              | Check the folder path, wait for your storage provider to finish syncing and press **⌘R**.                                                                             |
| Fix couldn’t verify the details.                   | Use **Attach PDF** to add a copy with a readable title page or **Edit** to enter a DOI, then click [**Fix**](#fix-reference-metadata) again.                          |
| A PDF won't download.                              | Choose **Without PDF** and **Add to library**, then use **Attach PDF** with a copy you have access to.                                                                |
| A question misses text in a PDF.                   | PaperLedge reads the first PDF on the record, up to 160 pages and 1.5 million characters. Scanned pages may need text recognition first.                              |
| Notes are missing after a move.                    | Check that the companion Markdown and JSON files travelled with the document. A different version of the PDF can prevent annotations appearing.                       |
| A file is missing or a citation key appears twice. | Choose **Library → Check library…**. The check leaves files unchanged. Use **Show in folder** or **Show in Finder** to inspect a flagged entry, then **Check again**. |

For build instructions and test commands, see the [development guide](development.md).
