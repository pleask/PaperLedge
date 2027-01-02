# Connect a local library to PaperPane

Open the same branch of both desktop apps on this computer. The **Reading** tab keeps the source of a discovery in your local profile, separate from the shared library.

## Save a paper from the reader

1. Open a library in PaperLedge. Leave **Settings → PaperPane library links** enabled. Open each connected library once in this build so PaperPane has its current list of references. Refresh the library after changing its files elsewhere.
2. In PaperPane, follow a citation. The reader checks connected libraries before downloading a paper. An explicit PDF choice takes priority. A DOI, supported publication link or arXiv identifier can identify a reference. A title match also needs a matching PDF heading.
3. Choose **Save to PaperLedge…** below the sidebar title. Review the attachment and destination, then choose **Save reference**. PaperLedge checks for duplicates and leaves the original PDF alone. For the main PDF, the same action is in PaperPane’s title menu.
4. If the PDF is already there, **In PaperLedge** takes you to its **Reading** tab. Following this action from a citation keeps the source title and available sentence. Use **Open citing passage** to return when the source belongs to the same library and PaperPane identified a single page for the sentence.

When several matching PDFs exist, PaperPane gives preference to the current library. For a shared exact identifier, it can also recognise a single annotated copy. An ambiguous reference may still need **Choose a PDF…**. Each record’s first PDF is the one used for automatic citation matching.

## Find the papers that cite it

Choose **Reading → Find citing papers**. PaperLedge checks PDFs and verified saved pages in this library using a private index on this computer. Scanned pages may have no searchable text. You can stop the check without changing your references.

| Result           | What to verify                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Citation         | A numbered or author–year marker appears in the body and matches a reference. Check the paper’s numbering and context. |
| Bibliography     | A matching title or DOI appears in a likely reference entry. Its use in the text was unclear.                          |
| Possible mention | There is a title or DOI match with too little evidence to infer a citation.                                            |

If a match looks ambiguous, choose **Check ambiguous citations**. This optional step shares reference details and short excerpts from up to three matching documents with the selected model. It looks for the exact entry and a corresponding marker in the body. PaperLedge checks both against the indexed text and shows the entry alongside the passage. Treat **Possible citation** as a lead to inspect.

![A citation found on page 1 of another paper](reading-citations.png)

Click a title for the record or **Open passage** to read the original. This is a local search and can miss split titles, unusual citation styles, scans, or references spanning two pages. It examines up to 30 matching documents and two million characters per check, and shows up to five excerpts per document. A missing result does not rule out a citation.

In PaperPane’s title menu, **Related papers in PaperLedge…** suggests up to six documents. Each result names a citation, shared tag or title words that led to the suggestion. When **Suggest references** is on, a shortcut appears above the sidebar if matches are available.

To look for the same argument under different terminology, choose **Find a connection** in PaperPane’s related papers window. Optionally enter a focus and choose **Ask reader**. This shares short extracts of the open paper and relevant titles or indexed PDF passages with the selected model. Check the reason, then open a match to see the indexed attachment and page. **Title only** indicates a topic match. Connections are separate from citation evidence.

## Privacy and removal

PaperLedge writes a catalogue of bibliographic identifiers and attachment names in its local profile. **Find citing papers** builds a separate private index of attachment text. Both steps run locally. The separate model checks above can send excerpts when you request them. Turning off **Settings → PaperPane library links** removes the matching catalogue. Disconnect the library to remove its index as well. Discovery details stay in the local profile for when you reconnect.

Build both apps on this branch in sibling folders named PaperPane and PaperLedge. Run `npm run test:library-pair` in PaperLedge to exercise this workflow with temporary profiles and local papers.
