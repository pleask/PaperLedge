# Search full text offline

Open a library in PaperLedge, then choose **Full text** in the toolbar or press **Ctrl+Shift+F** on Linux (**⇧⌘F** on Mac). The search covers the entire active library, including additional PDFs such as appendices, verified snapshots and clipped passages. Folders and tags in the main window do not limit it.

Enter words and press **Enter**. The first search builds an index on this computer. You can inspect early matches while the rest of the library is being read. Choose **Stop** to keep the matches from files already checked. The next search reuses completed work.

| Search                      | Matches                                                                         |
| --------------------------- | ------------------------------------------------------------------------------- |
| `winter survival`           | Both words on the same PDF page, saved page or clip, in either order            |
| `"winter survival"`         | The two words together in that order                                            |
| `"winter survival" estuar*` | The phrase and a word beginning with `estuar`, such as `estuary` or `estuaries` |

Matches ignore case and common Latin accents. Results are ranked by relevance, with one highlighted excerpt per matching page or clip. Use the arrows to see more results. Click a title to select its library record. A clip takes you to the **Notes** tab.

**Open in PaperPane** opens the matching attachment and page. With the new passage links installed in both apps, PaperPane can also highlight a uniquely identifiable excerpt in selectable text. For an image-only scan, use the page number and the excerpt in PaperLedge. Without PaperPane, **Open PDF** opens the matched attachment in your chosen reader.

![Search results for the phrase “winter survival” in a PDF and a saved article](full-text.png)

## Search a scan

Turn on **Recognise scanned pages (OCR)** and search again. PaperLedge attempts recognition on PDF pages with little or no selectable text, including pages that have only a printed page number. OCR is optional, can take time and may misread equations, handwriting or unusual layouts. Check the original before quoting it.

- **On macOS**, the included PDF helper uses Apple Vision on this Mac.
- **On Debian or Ubuntu**, install Tesseract and the language data you need. For English, run `sudo apt install tesseract-ocr tesseract-ocr-eng`. For French, add `tesseract-ocr-fra`. Reopen **Full text** and choose a language if several are available. Searching existing text works without Tesseract.

Recognised text stays searchable on this computer when you turn the checkbox off. The original PDF is unchanged. Choose **Clear local index** to remove cached text, including OCR results, for this library. A later search rebuilds the index.

## Privacy and coverage

The full-text search box works locally without an account. Connected chat can also search the index, including matching passages and their surrounding text in requests to your chosen model. PaperPane’s **Find a connection** can read this index for connected libraries. Neither feature uploads the index. Public searches cannot use retrieved excerpts as queries. The index contains readable text in a private SQLite file under `FullText` in PaperLedge’s application data directory. On Mac this is usually `~/Library/Application Support/PaperLedge/`. On Linux it is usually `~/.config/PaperLedge/`. The index is separate from the library and is removed when you disconnect it. The storage provider for a synced library may still need to retrieve files. Make them available offline before travelling.

The index checks attachments for changes on each search. If you have added or removed records in another app, refresh the library before searching. A folder with no readable attachments can still be searched by title, author or abstract through the [regular search bar](guide.md#search-and-ask-questions). Personal notes, annotations and arbitrary HTML files are excluded from full-text search.

Review any reported issues, such as a locked, missing or linked file. A PDF may be up to 350 MB. To keep very large documents manageable, indexing stops at 5,000 pages or about 16 million characters per PDF, with up to 30,000 characters per page. Saved webpage text is limited to 1.5 million characters. Text extraction can mix columns or split words. A search with no hits cannot rule out a passage on unreadable or skipped pages.
