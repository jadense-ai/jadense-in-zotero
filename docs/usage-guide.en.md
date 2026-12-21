# Using Jadense in Zotero

[First steps](quick-start.en.md) · [Privacy](privacy.en.md) · [FAQ](faq.en.md) · [中文](usage-guide.md)

Choose the task first. Reading mode on a text PDF works locally. For translation, configure a translation service or AI model. For chat, analysis, or live discovery, configure the model for that feature. The tutorial and discovery demo work without an account.

<a id="byok-provider"></a>
## Connect your own provider

Open **Settings → BYOK**. Choose **Add from preset** for a new connection, or **Add** for an endpoint you specify. Each new connection starts with an empty key. Choosing a preset does not test the service or make a request.

| Preset | Protocol | Base URL |
| --- | --- | --- |
| OpenAI | Responses | `https://api.openai.com/v1` |
| Anthropic | Messages | `https://api.anthropic.com/v1` |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/openai) | OpenAI Chat Completions | `https://generativelanguage.googleapis.com/v1beta/openai` |
| [DeepSeek](https://api-docs.deepseek.com/) | OpenAI Chat Completions | `https://api.deepseek.com` |

For a regional or institutional gateway, use its published base URL and the protocol it implements. Check the preview of the final request URL before adding a key. The plugin appends the protocol path. A base ending in `/chat/completions` would duplicate that path. The interface language never selects an endpoint or moves an account to a different region.

Enter a provider name and key, then save the provider. **Editing an existing connection can reuse its saved key.** Create a separate connection for a different organization or endpoint. Use the local connection form to manage credentials. Never post keys, private URLs or full profiles in an issue.

![The English provider form with an empty API key field](images/byok-provider.en.png)

<a id="byok-model"></a>
## Add and assign models

1. Select the provider and choose **Add model**. Enter the exact model ID from the provider. Its display name is a label for your own use.
2. Set limits that the provider supports. Save the model. Testing sends a request to the configured endpoint and may use credits.
3. Open **Settings → Feature settings**. Choose a chat model. Pick a vision-capable model to explain images. Choose the translation model if you use AI translation.
4. Check which tasks follow chat. To choose a separate analysis model, turn off following. Set a model for **Discover frontiers** before running a live search.

Presets configure connection details only. Support for image input, tools, context lengths and structured responses varies by model. Test each feature you intend to use with a public sample.

<a id="connect"></a>
## Other ways to connect

- **Jadense account**. Under **Connect Jadense**, authorize in your browser. An account enables the built-in service and optional one-way library uploads. Review the destination, collection scope and PDF option before uploading.
- **Subscription**. Where available, sign in through **Subscriptions**, refresh the available models and choose one for the relevant feature. Subscription access and API billing are separate.
- **No AI connection**. Choose a translation service under **Selection translation**. Configure document translation separately. Remote keyless services receive the text sent for translation. A configured local LibreTranslate endpoint can keep translation on your own machine.

<a id="selection-translation"></a>
## Translate a selection

Select a passage in the PDF, then use the translation action. Set a source and target in the reader and translate again to change direction. A saved article pair overrides the default in **General**. Auto-detection helps with multilingual collections. Old history entries keep their original content even after a language change.

<a id="outline-translation"></a>
## Translate the outline

Open the PDF outline in the reader and use its translation action. It uses the selection translation service. The outline can be edited independently. Before writing changes to a PDF, check that you are editing the intended attachment and have a backup.

<a id="simple-reading-069"></a>
## Reading mode

Open Reading mode from the PDF toolbar to turn a text PDF into an adjustable column. Change the font size and line height in the reading controls. To read a translation with the original, choose Translate. A scanned PDF may need [OCR](local-ocr.en.md).

<a id="pdf-translation-060"></a>
## Parallel translation

Prepare the [layout engine](pdf-engine.en.md) under **External dependencies**, then choose a document translation service. Open the PDF and start parallel translation. Concise mode focuses on the body. Full mode includes more material. Open completed pages while the task runs. Resume missing passages after an interruption and save a copy when ready. Local reflow of an existing translated PDF is limited to Chinese targets.

<a id="paper-chat"></a>
## Ask about a paper

Use the reader's Ask action or link a paper in a workbench conversation. Ask a narrow question, such as “Which measurement supports the conclusion?” Follow a citation to inspect the source. Page-only links have no reliable paragraph location. Linked files can provide material to the chosen model on demand. Check the answer against the paper.

<a id="figures"></a>
## Explain a figure

Select or capture a figure in the reader. Ask what the axes show or how a value was measured. A compatible image model receives the capture and relevant context. If automatic figure detection is unavailable, capture the region manually. Keep unrelated material out of the selection.

<a id="paper-analysis"></a>
## Analyze a paper

Choose Analyze in the reader. Open **Analysis history** for the summary, section notes, source passages and annotation status. The plugin can save verified highlights as native Zotero annotations. Notes without reliable locations stay in the analysis. A resumed task reuses its language and completed work. Check generated notes before relying on them.

<a id="references"></a>
## Verify references

Open References in the reader sidebar and extract the bibliography. Compare the proposed titles, authors, dates and DOIs. Edit questionable entries and verify again. Check duplicates before importing. External lookups may send citation metadata to the selected source.

<a id="unreleased-050"></a>
<a id="item-management"></a>
## Organize a library

Select items or a collection, open the Jadense commands in Zotero and review proposed changes. Classification uses existing collections and the selected model. Item management can look up metadata and propose field changes. Confirm only the changes you want. Review the replacement count before applying a batch.

<a id="literature-radar"></a>
## Discover frontiers

Try **More → Run offline demo** for a local example. For a live search, edit your interests, add specific phrases, choose sources and a date range. Select whether all phrases or any phrase should match. Chinese, Japanese and Korean keywords can be translated into English before searching. Check the resulting keywords if recall is low.

The selected text model screens candidates. Optional reviews summarize abstracts and explain the match in your AI response language. Automatic tracking runs while Zotero is open. The scheduled time uses your computer's time zone. Live searches can use credits.

<a id="lineage"></a>
## Explore citation lineage

Choose a paper or collection as a starting point. Try the offline demo, or review the OpenAlex data notice before allowing lookups. Use the graph, timeline or keyboard-accessible list to follow citation relationships. A missing connection can reflect incomplete metadata.

<a id="webdav-sync"></a>
## Optional WebDAV sync

Read [what the server can see](privacy.en.md#webdav) before enabling this feature. Connect a private HTTPS directory and verify that devices use the same Zotero personal account and remote folder. Synchronize one device first. Check the result before connecting another device.

Pausing queues changes. Disconnecting removes local access. Erasing the remote space affects every device. Back up conversations first, especially when disconnecting a legacy development space that cannot be reconnected in this build.

<a id="windows-x64-zip-offline-installation"></a>
## Install engines from an offline ZIP

Download the matching Windows x64 bundle. Extract only the outer ZIP. Install the XPI, restart Zotero, then import the corresponding compressed OCR and layout engine ZIPs under **External dependencies**. [Installation and checksums](installation.en.md)
