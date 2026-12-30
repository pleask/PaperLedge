# Saving a reference from Chrome

[PaperLedge](../README.md) · [Library guide](guide.md) · [Safari extension](safari.md) · [Development](development.md)

**Save to PaperLedge** lets you review a citation, save a selected passage as Markdown or keep an offline article. It works with PaperLedge on Linux and macOS. You can clip without a ChatGPT account.

## Install the extension

1. Open **Chrome extension → Show extension folder** in PaperLedge. You can also [download the extension ZIP](https://github.com/pleask/PaperLedge/releases/download/v0.6.0/PaperLedge-Chrome-0.6.0.zip). Extract it to a folder you can leave in place. If you are building from source, follow [the development guide](development.md) and use `dist/Chrome/`.
2. In Chrome 106 or later, go to `chrome://extensions`, turn on **Developer mode** and click **Load unpacked**. Select the folder that contains `manifest.json`.
3. Open Chrome’s Extensions menu and pin **Save to PaperLedge**. After updating the files, click **Reload** on the extension card in `chrome://extensions`.

This is a local extension. Only load a build you trust. If your organisation prevents loading unpacked extensions, you can still paste a DOI, arXiv identifier or public HTTPS link into PaperLedge.

## Choose what to keep

Open an article or paper. Select a passage first if you want to save a quotation. Click the PaperLedge toolbar button.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="chrome-dark.png">
  <img src="chrome.png" width="350" alt="Chrome offers to keep both the selected sentence from Counting stars at dusk and a snapshot of the entire article.">
</picture>

- **Reference only** — Leave both boxes clear. For short references, choose **Review in PaperLedge** and accept the prompt to open the app. If Chrome doesn’t open the app, use **Download clip instead**.
- **Passage or page text** — **Include selected passage** starts checked when you have a selection. Otherwise choose **Include page text**. Both keep up to 40,000 characters as Markdown.
- **Offline article** — Choose **Keep an offline snapshot** to keep the article’s layout, tables, links and available images. This can capture much more than the passage you selected.
- **Linked PDF** — **PDF found** means the reference contains a PDF link. PaperLedge offers to download it when you save the draft. The app cannot use your Chrome sign-in to fetch a restricted PDF. Clear **Download PDF** and use **Choose PDF** for a local copy.

For passages, snapshots and longer references, choose **Download clip**. Open the downloaded `.shelfclip` file with PaperLedge or drag the file into the app. The download alone does not add anything to a library.

In **Save from Chrome**, check the **Library**, title, authors, URL and attachments. Edit the clipped text if needed. Click **Save reference** or **Cancel**. Older versions of PaperLedge may label the same review window **Save from Safari**. Open **Notes** to read the Markdown text, or **Details → Open snapshot** to read the saved article in [PaperPane](https://github.com/pleask/PaperPane) 0.7 or later.

## When a page is hard to clip

- For a PDF tab with only a title and address, try the publisher’s abstract page. For a local PDF, drag the file into PaperLedge.
- If the article changes while the popup is open, close the popup and open it again. Sites can block image capture. Very large articles can exceed the 24 MiB HTML limit, so try keeping page text or a passage instead.
- Chrome’s own settings pages and some protected tabs restrict extensions. Open an ordinary web page to try again.

## Privacy

The extension uses temporary access to the active tab and runs its capture scripts when you open the popup. It has no background service or permanent access to websites, history, cookies or downloads. When you select a snapshot, it can retry loading images already on the page, subject to the site’s security rules. It omits scripts, form controls and interactive content.

**Review in PaperLedge** passes reference details to the operating system using a local app link. Use **Download clip instead** if you prefer a file. Downloaded files are readable copies and can contain private material from a signed-in page. Delete them when you finish. Anyone with access to the destination library can read the items you save there.
