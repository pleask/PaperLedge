# Pick up a paper where you left off

Open a library in PaperLedge and leave **Settings → PaperPane library links** enabled. Reading sessions and private reminders stay separate from the shared files and notes in your library. Install both updated desktop apps to resume work in PaperPane.

## Continue reading

Open a document from your library in PaperPane. **Continue reading** in PaperLedge lists recently read references, newest first. Double-click one or use the button under **Reading**. PaperPane reopens that document, the other tabs from the same library and the sidebar you left there. Tabs you already have open stay open. The PDF position is the current page and location on that page. Saved webpages show a percentage.

![A library filtered to Continue reading, with a saved position and one unfinished question](reading-progress.png)

- **Drafts** reopen in the question field for you to finish. Only pressing Send or Enter submits a question. Asking requires a connected account.
- **Stopped or failed questions** stay on the follow-up list. Click the question to reveal its answer card and retry when ready.
- **Completed answers** can be bookmarked for later with **Follow up in PaperLedge**. Use **Mark question resolved in PaperLedge** to take one off the list without deleting the answer.
- **Why I saved this** shows where a new paper came from, when known. Choose **Add reason** or **Edit reason** to leave a private reminder. Clear the reason and save to remove it.

The latest attachment read represents each reference in this list. Each document can have up to 20 unfinished questions, 24 other tabs from the same library and 10 discovery passages per reference. Reading history is bounded to 2,000 documents or about 15 MB per library. A moved or changed file can require reopening the document.

## Privacy and removal

PaperLedge stores a local list of bibliographic identifiers and attachment names, reading positions, unfinished questions, saved reasons and discovery passages in the private Reading directory under its application data. They stay out of BibTeX, shared notes and the library folder. PaperPane keeps its own sidebar and drafts in its local profile. Neither app needs a server for the link between them.

Turn off **Settings → PaperPane library links** to remove PaperLedge’s list of matches and reading sessions. Disconnecting one library clears its list and sessions. Reasons and discovery passages remain on this computer so they can be used after reconnecting. Clearing PaperPane’s recent list removes closed sessions, while open tabs keep their state.

When you choose to ask a question in PaperPane, the reader can include relevant content from papers already open in the sidebar. Automatic assistant searches do not consult the connected library catalogue. See [what leaves your computer](guide.md#what-leaves-your-computer) for PaperLedge’s assistant behaviour.

## Try it in a development checkout

Build both apps on this branch in sibling folders named PaperPane and PaperLedge. Run `npm run test:reading-pair` in PaperLedge to exercise sessions and drafts with temporary profiles and sample papers.
