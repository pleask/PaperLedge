# Saving a paper or webpage in Safari

[PaperLedge](../README.md) · [Library guide](guide.md) · [Development](development.md)

**Save to PaperLedge** opens a draft for the tab you’re reading. You can keep just the citation, attach a paper, save a passage as Markdown or take an offline copy of an article. Clipping works without a ChatGPT account.

If you only need a public paper, you can skip the extension. Paste its DOI, arXiv ID or public HTTPS address into PaperLedge and press **Enter**. Safari is especially useful when you want a particular passage or a page that only appears after you sign in.

## Enable the extension on a Mac

Open the packaged PaperLedge app once and [connect a library](guide.md). The current Mac build is signed locally for testing. Safari normally hides extensions without a developer signature. The setting below applies to Safari as a whole, so only enable extensions you trust.

1. In Safari 17 or later, open **Safari → Settings → Advanced** and turn on **Show features for web developers**.
2. In **Settings → Developer**, turn on **Allow unsigned extensions**. Safari resets this setting each time you quit. On Safari 16, enable the Develop menu under **Advanced** and use **Develop → Allow Unsigned Extensions** instead. [Apple’s setup instructions](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension) cover both versions.
3. In **Settings → Extensions**, enable **Save to PaperLedge**. If you use Safari profiles, [check that it’s enabled in the profile you’re using](https://developer.apple.com/documentation/safariservices/troubleshooting-your-safari-web-extension).
4. Open an article, click the PaperLedge button in the Safari toolbar and grant access to the current page if prompted.

**If the extension is missing**, open **Safari extension → Show extension folder** in PaperLedge. Finder selects `manifest.json`. In **Safari → Settings → Developer → Add Temporary Extension…**, choose the **folder containing that file**. [Safari removes temporary extensions](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension) after 24 hours or when you quit. For this setup, plan to use **Download clip** to transfer the page.

## Try a capture

Open [the Vision Transformer paper on arXiv](https://arxiv.org/abs/2010.11929) and click the toolbar button. Look for **PDF found** beside the year. The extension has found a link, and PaperLedge will try to download the file when you save the record.

![The Safari popup with a PDF link detected on a sample arXiv page and both optional checkboxes clear](clipper.png)

| What you want to keep   | What to select                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A citation              | Leave the text and snapshot boxes clear. In the review window, clear **Download PDF** if it appears.                                           |
| A PDF                   | Leave **Download PDF** selected in the review window, or use **Choose PDF** to attach a local copy.                                            |
| A quotation             | Select the passage in Safari **before** opening the popup. Check **Include selected passage**. You can edit the clipped text before saving it. |
| Page text as Markdown   | With no passage selected, choose **Include page text**. Both text options keep up to 40,000 characters as Markdown.                            |
| A readable offline page | Choose **Keep an offline snapshot**. This is usually selected for ordinary webpages. It’s optional for papers and highlighted passages.        |

Click **Review in PaperLedge** and wait for the transfer to finish. In **Save from Safari**, check the **Library** destination, title, authors, source address and attachments, then choose **Save reference**. Anyone who can read that folder can read what you save.

If Safari saved the web address as the title or missed the authors, select the saved reference and click [**Details → Fix**](guide.md#fix-reference-metadata) in PaperLedge 0.5.5 or later.

In **Details**, **Source** opens the live site. **Open snapshot** requires [PaperPane](https://github.com/pleask/PaperPane) 0.7 or later. If you save a changed snapshot to the same reference, you can choose between versions.

PaperLedge saves the offline copy as HTML. In PaperPane 0.8 or later the text reflows as you resize the window. Links to sections, figures and footnotes within the saved page work offline when their destinations were captured. Earlier snapshots open in this view too. If a link or image was missing from the original capture, save the page again to include it.

**Using an older reader?** Tick **Include page text** in Safari before you send the article. You can then read the Markdown copy in PaperLedge’s **Notes** tab, even when you’re offline.

## If something goes wrong

- **The popup opens but the app doesn’t.** After **Review in PaperLedge**, choose **Download clip**. Open the downloaded `.shelfclip` with PaperLedge or drag it into the app. This keeps the snapshot. **Open without snapshot** passes the reference and any selected text only.
- **Only the title and URL appear.** Some tabs, including PDF viewers, limit what an extension can read. For a local PDF, drag the file straight into PaperLedge. Try the paper’s abstract page, or enter the DOI or arXiv ID in the review window and choose **Look up**.
- **The publisher requires a login.** The app downloads PDFs separately from Safari. If a download fails, clear **Download PDF** and attach a copy you already have permission to use.
- **A snapshot is missing images or won’t save.** Snapshots retain headings, tables, links and images where possible. They omit scripts, form controls and interactive content. Sites can block image capture and the HTML snapshot has a 24 MiB limit. For a large page, keep a passage or page text instead.

## Privacy and downloads

The extension reads the active tab when you open the popup. It uses Safari’s scripting permission to collect page details and native messaging to pass your draft to the app. A snapshot can include personal information visible on a signed-in page, even when you’ve selected just one sentence. To keep just a passage and its citation, clear **Keep an offline snapshot** and any **Download PDF** option.

The native extension assembles snapshots in a private temporary folder. When another snapshot arrives, it removes transfers over an hour old. Safari also keeps any clips you choose to download. Treat them as readable copies of the material and delete them when you’ve finished with them.
