# AI providers in PaperLedge

PaperLedge can use your existing ChatGPT sign-in, a provider API, a local Ollama model or an OpenAI-compatible server. You can set up a provider while signed out of ChatGPT. PaperLedge and PaperPane keep their choices separately.

## Choose a model

1. Open **Settings → AI providers…**. You can also use **+ → AI providers…** beside the message box.
2. Select a provider and enter its model ID. Use your own API key for Anthropic, Google Gemini or OpenAI. Provider billing and retention terms apply.
3. For Ollama, enter the address of the server on this computer and an installed local model. Cloud models are disabled. For a compatible server, include the API base path, such as **http://127.0.0.1:1234/v1**. Use HTTPS for a remote server. Choose a server you trust with your prompts and any key you supply.
4. Choose **Test connection** to send a short sample prompt. Testing sends no library content. Compatible servers must return JSON. Try **JSON object** or **JSON instructions only** if the server does not support strict schemas.
5. Choose **Save and use**. The saved model is now available from both **AI model** menus. To update a key, remove a profile or switch back to ChatGPT, reopen **AI providers…**.

A choice applies to new requests. Changing it during a question leaves the current request with its original provider. Prior replies remain visible. Switching providers starts a fresh conversation for the model, even if you switch back. **Include shared notes in answers** resets when providers change.

## What leaves this computer

An assistant request can include the question, recent turns with the current provider, reference titles, authors, tags, abstracts and relevant passages. Questions can include evidence from attached PDFs and saved webpages. **Fix** can share the title page or a source excerpt to check credits. PaperLedge checks proposed metadata against the source. Review each proposed change before applying it. You can undo a correction in **Details**.

The online lookup switch controls additional network activity. The selected model still receives the request. For local processing, use a local server you control and leave online lookups off.

- **Allow online lookups during assistant requests** permits chat research and metadata checks to contact public sources when **Allow web research** is also on. With this off, your model can use permitted library material. The model endpoint still receives your requests.
- A deliberate public lookup, such as adding by DOI, using a URL or choosing **Search online**, can contact scholarly catalogues or the requested publisher even while signed out. Keep private details out of those searches.
- Configure **Brave Search API** or **SearXNG** for wider web searches. The search service can receive a topic from the current message and reformulations based on public search results. The selected model can see the search results. PaperLedge verifies publication pages before offering a result. The **Off** option keeps public searches to catalogues and direct links.

## Keys and errors

Session keys must be entered again after restarting PaperLedge. Where secure operating system storage is available, you can choose to remember them. Credentials stay outside library folders and are never inserted into model prompts or chat history. If a model is locked, use **Unlock** in **AI providers…**. Failed requests do not switch to ChatGPT. Local matching may still find a reference.

## Verification

Run the following commands after installing dependencies. The integration exercise uses a temporary library and a local test server with simulated catalogue and account responses. It requires a working Electron display.

    npm run build
    node --test tests/providers.test.mjs
    node tests/provider-ui.mjs
    node tests/model-ui.mjs
