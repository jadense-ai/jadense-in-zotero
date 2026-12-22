<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">Translate PDFs, check AI answers against the original text, and track new papers in Zotero Desktop.</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010%20%7C%2011-bb2222" alt="Zotero 8 / 9 / 10 / 11"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.en.md#byok-provider"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi"><strong>Download v2.1.0 Plugin (.xpi)</strong></a> ·
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip">Windows x64 Complete Offline ZIP</a> ·
  <a href="docs/pdf-engine.en.md">PDF Engine Guide</a> ·
  <a href="docs/usage-guide.en.md">User Guide</a> ·
  <a href="docs/faq.en.md">FAQ</a>
</p>

[Install](docs/installation.en.md) · [First steps](docs/quick-start.en.md) · [繁體中文入門](docs/quick-start.zh-TW.md) · [36-second tour](docs/media/zotero-tour.en.mp4) · [Privacy](docs/privacy.en.md) · [Contribute](CONTRIBUTING.en.md)

**Zotero 11 and local MCP in v2.1.0** · [Connect a desktop agent](docs/local-mcp.en.md) · [Research workflows](docs/local-mcp.en.md#research-workflows) · [Validation record](docs/mcp-acceptance.md)

> **New in v2.0.0** · [Choose your languages](docs/quick-start.en.md#choose-your-languages) independently. Keep Zotero in English, ask for answers in Korean, and translate a paper into Japanese. A paper’s saved language pair takes priority.

Jadense in Zotero is an open-source plugin for **Zotero Desktop 8–11**. Read a paper alongside its translation, follow a citation back to the passage that supports an answer, or save highlights and notes to your library.

- **Start without an account.** Open the offline tutorial or choose one of six translation services that work without an API key.
- **Connect a model.** Use a [provider preset](docs/usage-guide.en.md#byok-provider) for OpenAI, Anthropic, Google Gemini or DeepSeek, or enter a compatible endpoint.
- **Choose what to share.** History, notes and translations stay in your Zotero profile by default. Online services receive the material needed for a request. [See what each service receives](docs/privacy.en.md).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme-feature-overview-dark.en.svg">
    <img src="docs/images/readme-feature-overview.en.svg" alt="Jadense in Zotero Feature Overview: 01 Translate &amp; Read, 02 Ask &amp; Verify, 03 Analyze &amp; Organize, 04 Discover Frontiers" width="100%">
  </picture>
</p>

---

## Contents

- [Core features](#features)
  - [What you can do](#feature-modules)
  - [Choosing a reading and translation mode](#translation-modes)
- [Prerequisites (read before installing)](#prerequisites)
  - [1. Base environment](#requirements)
  - [2. Feature prerequisite matrix](#feature-prerequisites)
  - [3. Connection modes and data flow](#data-and-credentials)
- [Installation](#installation)
  - [1. Choose a package](#download-channels)
  - [2. Install the `.xpi` and open the workbench](#install)
  - [3. Optional local engines (PDF layout engine & local OCR)](#local-engines)
- [Getting started](#quick-start)
  - [Path A: Keyless quick start](#keyless-start)
  - [Path B: Configure your own AI model (BYOK)](#ai-connection)
  - [Reading and research workflows](#usage-playbook)
  - [Display language, theme, text size, and shortcuts](#display-language-and-theme)
- [Recent releases](#recent-releases)
- [Upgrading, compatibility, and FAQ](#faq)
- [Feedback, development, and support](#contribute-and-share-feedback)
- [License](#license)

---

<a id="features"></a>

## Core features

<a id="feature-modules"></a>

### What you can do

1. **Multi-mode reading and translation**
   - **[Selection popup translation](docs/usage-guide.en.md#selection-translation)**: Translates across 32 languages with math rendering and terminology notes, remembers language pairs per paper, and supports optional local formula OCR.
   - **[PDF outline translation and editing](docs/usage-guide.en.md#outline-translation)**: Translates Zotero's native PDF outline automatically on import or on demand, with inline heading editing and a toggle back to original titles. The reader's Jadense menu can also edit titles, destination pages, hierarchy, and order, then save a copy or replace the source PDF.
   - **[Reading mode](docs/usage-guide.en.md#simple-reading-069)**: Keeps the native, annotatable PDF on the left while displaying extracted reflowable HTML on the right, with on-demand translation, independent text scaling, and resume support.
   - **[Parallel / bilingual PDF translation](docs/usage-guide.en.md#pdf-translation-060)**: Preserves two-column layouts, figures, and equations; supports side-by-side, full-width, and multi-monitor views, synchronized scrolling, Concise or Full scope, partial resume, local Chinese reflow, and translated / bilingual PDF export.
   - Includes [6 built-in keyless machine translators](docs/usage-guide.en.md#selection-translation) (**Bing, Google, Microsoft Edge, Google GTX, MyMemory, and local LibreTranslate**) alongside AI models.

2. **Source-grounded AI Q&A and figure interpretation**
   - **[Paper chat](docs/usage-guide.en.md#paper-chat)**: Discuss the active paper alongside additional Zotero items or local PDF / DOCX / Markdown files. Sending registers sources only; the model searches and reads relevant pages or page images locally on demand.
   - **[Evidence tracing](docs/usage-guide.en.md#paper-chat)**: Opt-in inline citation markers preview original passages on hover and jump to highlighted source text in the PDF on click.
   - **[Figure and equation capture](docs/usage-guide.en.md#figures)**: Click auto-detected figures (Zotero 10.0.1+) or capture any region by shortcut to ask questions with full paper context.
   - **[Quick commands and local conversation management](docs/usage-guide.en.md#paper-chat)**: Reusable prompt commands shared between workbench and reader (reorder, copy, bulk delete); local SQLite chat history with title/body full-text search, jump-to-message, pinning, archiving, and restore.

3. **Paper analysis, OCR, and library organization**
   - **[Paper analysis and native annotations](docs/usage-guide.en.md#paper-analysis)**: Generates structured summaries, notes, and source-linked native Zotero PDF highlights without overwriting manual highlights. Supports model-aware full-text chunking (default) or sampling truncation, plus configurable annotation count (default 30).
   - **[Reference verification and import](docs/usage-guide.en.md#references)**: Extracts bibliography entries, verifies DOIs through Zotero lookup and Crossref, supports manual editing and re-verification, and imports deduplicated metadata.
   - **[Scanned-PDF OCR](docs/local-ocr.en.md)**: Normal digital PDFs need no OCR. For scanned documents, install optional local offline OCR or connect third-party cloud OCR (SiliconFlow, MinerU, Zhipu GLM-OCR, Alibaba Bailian, or OpenAI-compatible endpoints).
   - **[AI paper classification](docs/usage-guide.en.md#unreleased-050)**: Previews recommended Zotero collections for selected items before applying, with one-click undo.
   - **[Literature item checks and organization](docs/usage-guide.en.md#item-management)**: Checks selections and collections for metadata issues, looks up DOI and bibliographic candidates, previews field changes, applies them with batch undo, and adds duplicate checks, attachment matching, export translators, citation-key maintenance, and recurring exports.

4. **Discover frontiers (13 public scholarly sources)**
   - **[Frontier Radar](docs/usage-guide.en.md#literature-radar)**: Manually or daily scans **arXiv, PubMed, Crossref, OpenAlex, Europe PMC, HAL, DataCite, INSPIRE, NASA NTRS, PLOS, DOAJ, bioRxiv, and medRxiv** using any-keyword or all-keyword matching.
   - Screens candidates by relevance score, generates optional structured AI reviews, saves selected items and available public PDFs into Zotero collections, and includes a zero-setup **36-paper offline demo**.

<a id="translation-modes"></a>

### Choosing a reading and translation mode

| Mode | Best for | Requires PDF layout engine? | Supports keyless translation? | Notes |
| --- | --- | --- | --- | --- |
| **Selection translation** | Quick sentence or paragraph lookup | No | Yes | Floating panel with drag/resize, independent 80%–200% font size, and opacity controls |
| **PDF outline translation** | Scanning document structure in your language | No | Yes | Uses the service configured for Selection translation; automatic on new imports by default |
| **Reading mode** | Continuous reflowable reading without extra engines | No | Yes | Relies on Zotero's built-in structure extraction; shares Bilingual PDF translation settings |
| **Parallel PDF translation** | Layout-preserved side-by-side reading & bilingual PDF export | **Yes** | Yes | Concise/Full scope, partial resume, local Chinese reflow, non-destructive export |

> Standalone full-text Markdown extraction has been retired; previously saved Markdown and legacy sidebar full translations remain readable and copyable in history. For new papers, use **Parallel translation** or **Reading mode**.

### Interface preview

<p align="center">
  <img src="docs/images/readme-showcase-collage.en.png" alt="Jadense in Zotero interface collage: selection translation, Frontier Radar, figure capture, and dark-mode classification" width="100%">
</p>

---

<a id="prerequisites"></a>
<a id="requirements"></a>

## Prerequisites (read before installing)

You do not need to install every component upfront. Confirm your base environment, then check only the rows for the features you plan to use.

### 1. Base environment

- **Zotero Desktop**: v2.1.0 supports **[Zotero 8.0 through 11.\*](https://www.zotero.org/download/)**. Automatic figure bounding boxes require **Zotero 10.0.1+**; earlier versions still support manual region capture.
- **Zotero Connector**: **Not required**. The browser extension is independent of this desktop plugin.
- **Python / CUDA**: **Not required manually**. Everyday reading on text-selectable PDFs does not use Python. When local OCR or parallel PDF translation is needed, the plugin manages an isolated runtime or imports an official offline bundle.
- **Disk space**: The `.xpi` itself is a few megabytes. The Windows x64 complete offline suite (including both local engines) needs roughly **6 GiB** of free space (~3 GiB for the PDF layout engine alone).

<a id="feature-prerequisites"></a>

### 2. Feature prerequisite matrix

| Feature you want | What you need | Account / cost |
| --- | --- | --- |
| **Discover frontiers (offline demo)** | Install `.xpi` only | Free; no key or network needed |
| **Keyless translation** (Selection / Outline / Reading mode) | Install `.xpi`, then switch **Translation method** from the default `AI generation` to **`Translation service`** under **Settings → Feature settings** | Free; no API key required (local LibreTranslate requires a keyless instance at `127.0.0.1:5000`) |
| **AI paper chat / analysis / AI translation / figure Q&A** | Configure **BYOK**, connect a ChatGPT subscription, or authorize a Jadense account | Usage follows the rules of the selected service. Figure Q&A requires a vision-capable model |
| **Item checks / duplicates / attachment matching / citation keys** | No account or model required; confirm online metadata lookup | Local checks do not write to Zotero. Online lookup sends only confirmed DOI and bibliographic details. Writes, recurring exports, and undo use native Zotero features |
| **Layout-preserved parallel PDF translation** | One of the translation services above **plus** the **PDF layout engine** | Local engine is free; AI translation costs depend on your model |
| **Scanned-PDF OCR** | Install the **Local OCR engine**, or configure a third-party cloud OCR endpoint (SiliconFlow, MinerU, Zhipu GLM-OCR, Alibaba Bailian, or OpenAI-compatible) | Local OCR runs offline for free; cloud OCR is billed by its provider |
| **AI paper classification** | Choose a default text model for AI Chat under **Settings → Feature settings → General settings** | Usage follows the rules of the selected service |
| **Discover frontiers (live scans)** | Choose a text model under **Settings → Feature settings → Discover frontiers** for screening, keyword translation, and optional AI reviews | Scholarly searches are free and anonymous. Model usage follows the rules of the selected service |

<a id="data-and-credentials"></a>

### 3. Connection modes and data flow

Settings, chat history, screenshots, translations, analysis notes, API keys, and tokens are stored locally in your Zotero profile directory. Settings use `jadense-settings.sqlite`; API keys and tokens use Zotero's password manager. **Never share your raw Zotero profile folder publicly.**

Fully quit Zotero before backing up the whole profile. Older plugin builds read the preferences retained before migration. Keep the database if you plan to upgrade again. [Profile backup and migration guide](docs/quick-start.en.md#backup)

| Action / mode | Where data goes | Notes |
| --- | --- | --- |
| **Local storage & local engines** | Your Zotero profile | The SQLite chat database, notes, OCR and PDF typesetting stay on-device. |
| **WebDAV sync (preview, off by default)** | Your authorized HTTPS WebDAV folder | Completed conversations, reference keys and optional custom prompts. The provider and anyone with folder read access can read the contents. You choose which older chats to include. PDFs, uploads, images and model settings stay local to the plugin. |
| **Product Improvement Program (off by default)** | Jadense anonymous telemetry endpoint | Only after you opt in: anonymous install ID, feature counts and outcomes, coarse duration buckets, version/platform environment, engine readiness and connection types, plus sanitized error codes, stages, and HTTP statuses. It never sends paper content, prompts, translations, annotations, references, credentials, model names, custom endpoints, local paths, or account identities. Settings shows a complete local sample. |
| **Keyless machine translation** | Selected service (Bing / Google / Edge / GTX / MyMemory) or local `127.0.0.1:5000` | Sends only the text being translated. |
| **BYOK (recommended)** | **Directly to your configured AI provider** | Sends only the text passages, linked content, or image needed for that request with no middleman server. |
| **ChatGPT subscription (optional)** | OpenAI | Once you authorize in your browser, requests to selected subscription models go directly to OpenAI. |
| **Classification / Frontier Radar** | The text model provider for each feature. Anonymous HTTPS search queries go to the selected scholarly sources | Classification sends titles, abstracts, tags, and candidate collection paths. Frontier Radar sends research interests and candidate titles and abstracts. |
| **Reference verification** | Local Zotero lookup and public Crossref API | Unresolved citations are sent to your analysis AI model only if you explicitly enable AI reference assistance. |
| **Third-party cloud OCR** | Selected cloud OCR provider | Sends page images or PDFs only after you pick a cloud OCR engine and confirm the upload notice. |
| **Optional Jadense account (off by default)** | Jadense server | Disabled by default; leaving it disconnected does not affect local or BYOK features. Enables browser-authorized Jadense models, Jadense mode, and optional one-way sync. |

> Note: Local storage does not make online AI models run offline. See [Security](SECURITY.en.md) for credential safety and vulnerability reporting.

### Continue a conversation on another desktop

Back up your profile and sign in to the same personal Zotero account on both computers. On each computer, open **Settings → Feature settings → General settings → WebDAV sync** and enable sync for the same private folder. Jadense uses Zotero’s verified HTTPS WebDAV connection by default. Each computer can use a different app password. For manual setup, enter the base URL above Zotero’s automatic `zotero/` folder. Jadense finds your account’s space in a separate `jadense/` folder.

For CSTCloud Data Capsule, Jadense detects `https://data.cstcloud.cn/dav` and uses Zotero’s native HTTP client. New spaces use ZIP files in `jadense/v3/`. Install a ZIP-compatible build on each computer. Existing spaces keep their original format.

New conversations sync automatically after setup. Older chats and custom prompts require separate opt-in. Group sources, unfinished replies and quoted source files stay local. HTTPS protects transfers. New spaces store readable records on the server. Existing encrypted preview spaces remain separate and cannot be rejoined after disconnecting in this version. Back up your chats first.

Concurrent replies create separate branches. Deletion archives other devices’ copies. Pausing queues local changes. Disconnecting removes saved access on this device. Erasing the space permanently disables it for all devices and removes its records, subject to the provider’s retention policies. [Setup and troubleshooting guide](docs/usage-guide.en.md#webdav-sync)

---

<a id="installation"></a>

## Installation

Follow the [installation guide](docs/installation.en.md) and [try your first paper](docs/quick-start.en.md).

<a id="download-channels"></a>

### 1. Choose a package

| Channel | Best for | Details |
| --- | --- | --- |
| **Standard plugin `.xpi`** | All platforms (Windows / macOS / Linux) starting with translation & AI Q&A | Download [v2.1.0 `.xpi`](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi); add OCR or PDF layout engine later if needed |
| **Windows x64 complete offline `.zip`** | Windows 64-bit (Intel/AMD) users needing parallel PDF / local OCR, or on restricted networks | Download [v2.1.0 offline `.zip`](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip): bundles matching `.xpi`, PDF engine ZIP, local OCR ZIP, and an illustrated [PDF guide (Chinese)](<docs/jadense-in-zotero 离线安装详细流程.pdf>) |
| **Built-in update check & mirrors** | Existing users or regions where GitHub is slow | Open **Help → Check for updates** inside the workbench for GitHub and Quark Drive links; checksums live on [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) |
| **Build from source** | Developers or independent build verification | With Node 24 and pnpm 10.19.0, run `pnpm install --frozen-lockfile` and `pnpm run build` (outputs to `release/zotero/v2.1.0/`); see [Contributing](CONTRIBUTING.en.md#verification) |

> **Packaging note**: Zotero plugins always end in **`.xpi`**. Do not try to install GitHub's `Source code (zip)` or the outer offline `.zip` directly in Zotero. When using the offline suite, **extract only the outer `.zip`** and leave the two inner engine `.zip` files compressed for import inside Settings.

<a id="install"></a>

### 2. Install the `.xpi` and open the workbench

1. In Zotero Desktop, open **Tools → Plugins**.
2. Click the top-right gear icon → **Install Plugin From File…**, choose `jadense-in-zotero-v2.1.0.xpi`, and restart Zotero if prompted.
3. Open **Tools → Jadense → Open Jadense Workspace** or click the plugin icon in the PDF reader toolbar. The interactive tutorial appears the first time you open the workbench. Reopen it anytime via **Help → Interactive tutorial**.

<a id="local-engines"></a>
<a id="ocr-installation"></a>
<a id="pdf-engine-installation"></a>

### 3. Optional local engines (PDF layout engine & local OCR)

The **PDF layout engine** and **Local OCR engine** are independent and managed under **Settings → External dependencies**—no manual Python setup or administrator privileges required:

| Engine | Used for | Automatic online setup | Offline ZIP import (Windows x64 / restricted networks) | Detailed guide |
| --- | --- | --- | --- | --- |
| **Layout parsing engine** (BabelDOC 0.6.4) | **Parallel / bilingual PDF translation** only | **Settings → External dependencies → Layout parsing engine → Prepare PDF translation engine** | Extract the matching offline suite, click **Import offline package**, select `jadense-pdf-engine-*.zip`, and wait for **Ready** | [PDF engine guide](docs/pdf-engine.en.md) |
| **Local OCR engine** (Docling + RapidOCR) | **Scanned PDFs & selection formula OCR** (or use cloud OCR with zero local install) | **Settings → External dependencies → OCR configuration**, optionally pick a model mirror (Hugging Face / ModelScope / HF-Mirror), and click **Enable local OCR** (use **Continue setup** to resume) | Under **OCR configuration → Local OCR**, click **Import offline package**, select `jadense-ocr-engine-*.zip`, and wait for **Ready** | [Local OCR guide](docs/local-ocr.en.md) |

**Restricted networks and managed computers:**
- **Browser works but automatic setup fails**: Browser-only proxy extensions do not route background PowerShell downloads. On Windows x64, use the offline ZIP import above; for manual proxy setup, see [network and proxy instructions](docs/pdf-engine.en.md#network-environment) and restart Zotero after changing environment variables.
- **`install.ps1:41 Invoke-WebRequest` connection error**: Indicates the installer could not fetch `uv` over the network, not a bad translation model setting. Import the offline bundle instead.
- **Managed work/university computers**: Installers run inside your user folder without administrator privileges. If Group Policy, AppLocker, or Controlled folder access blocks PowerShell or profile writes, check Windows Security protection history or ask IT to allow your Zotero profile directory ([troubleshooting](docs/usage-guide.en.md#windows-x64-zip-offline-installation)). Offline suites currently target **Windows x64** only; macOS, Linux, and Windows ARM64 use the online or manual setup guides.

---

<a id="quick-start"></a>
<a id="usage"></a>

## Getting started

Pick Path A or Path B to verify your setup, then jump straight to the workflow you need. The [illustrated walkthrough](docs/quick-start.en.md) shows how to choose languages and check an answer against its source.

<a id="keyless-start"></a>

### Path A: Keyless quick start (no API key or account)

1. **Enable a keyless translator**: Open **Settings → Feature settings → Selection translation**, change **Translation method** from the default `AI generation` to **`Translation service`**, and pick `Bing`, `Google`, `Microsoft Edge`, `Google GTX`, `MyMemory`, or local `LibreTranslate`. (Repeat under **Bilingual PDF translation** if you also want keyless translation for Reading mode or parallel PDFs.)
2. **Run your first translation**: Open any PDF with selectable text, highlight a sentence, and click **AI translation** (or press `Ctrl+Alt+T` / `⌘+Alt+T`). Open Zotero's native PDF outline pane to try outline translation.
3. **Preview Frontier Radar offline**: In the workbench sidebar, open **Discover frontiers → More → Run offline demo** to replay screening and reviews across 36 real arXiv records with no credentials or network calls.

<a id="ai-connection"></a>
<a id="use-byok"></a>

### Path B: Configure your own AI model (BYOK, recommended)

For AI Q&A, paper analysis, figure explanation, or LLM translation, obtain API credentials from any compatible provider (OpenAI, Anthropic, DeepSeek, OpenRouter, SiliconFlow, Alibaba Bailian, Zhipu, etc.) and follow three steps:

1. Open **Settings → BYOK** and choose **Add from preset** or **Add**. A new connection starts with an empty key. Check the following fields before saving.
   - **Protocol**: `OpenAI Chat Completion` (most common), `OpenAI Responses`, or `Anthropic Messages`.
   - **API base url**: The provider's API root URL including version prefix (such as `/v1`). **Do not** paste a web chat URL or append `chat/completions`, `responses`, or `messages`—the plugin appends the endpoint automatically and previews the final Request URL.
   - **API key**: Your API key (not a web login password). Click **Save provider**.
2. **Add and test a model**: Click **Add model**, enter the provider's **exact model ID** (plus optional context window, max output tokens, and thinking levels), save, and run the connection test (sends one live request).
3. **Assign models to features**: Open **Settings → Feature settings → General settings**:
   - Select your **AI Chat** model (**figure interpretation always uses the Chat model**, so pick a vision-capable model if you inspect charts/equations) and your independent **Translation model** (shared by selection, Reading mode, parallel PDF, and outline AI translation).
   - **Analysis follows the Chat model** is checked by default; uncheck it to pick a separate model under **Feature settings → Literature analysis**.

![BYOK provider form: protocol, API base URL, and key](docs/images/byok-provider.en.png)

*Choose a preset for OpenAI, Anthropic, Google Gemini or DeepSeek, or enter a custom endpoint. To change providers, create a new connection. Editing an existing URL can reuse the saved key. [Add a model and assign features](docs/usage-guide.en.md#byok-model).*

<a id="connect-jadense"></a>

> To use built-in Jadense models, Jadense OCR, or one-way Zotero-to-Jadense upload, open **Settings → Connect Jadense** and click **Connect Jadense account** to authorize in your browser. [Connection guide](docs/usage-guide.en.md#connect)

To use a ChatGPT subscription, go to **Settings → Subscriptions → Sign in to GPT subscription**, authorize in your browser, and select a model in Feature settings. In **Subscriptions**, select **Refresh usage** to check your Codex allowance or **Refresh models** to update the locally saved model catalog.

<a id="usage-playbook"></a>

### Reading and research workflows

#### 1. Selection translation & PDF outline translation
- **Selection translation**: Highlight text and click **AI translation** or press `Ctrl+Alt+T` (`⌘+Alt+T` on macOS). Switch among 32 languages in the popup header (remembered per paper); adjust translation font size (80%–200%), blur, and opacity via **Appearance**; enable auto-translate on select or local formula OCR under **Settings → Feature settings → Selection translation**.
- **PDF outline translation**: Open Zotero's native PDF outline pane to translate headings, edit translations inline, or toggle back to originals. New PDFs auto-translate by default; switch to manual under **Settings → Feature settings → General settings → Outline translation**. Uses your Selection translation service.

#### 2. Reading mode & layout-preserved parallel PDF translation
- **Reading mode (no engine required)**: Click **Reading mode** in the PDF toolbar (or inside **•••** in narrow windows). Native PDF stays annotatable on the left while reflowable HTML opens on the right (80%–200% text scaling, single-pane or separate-window view). Click **Translate** to translate only the right pane, with partial resume support.
- **Parallel PDF translation (requires layout engine)**: Click **Parallel translation** to preserve two-column layout, figures, and formulas. Switch between side-by-side, full-width, and multi-monitor views with synchronized scrolling and 25%–500% zoom, then export a **translated PDF** or **bilingual PDF** without altering your original attachment.
  - **Cost control & recovery**: **Concise** mode (default) translates body text, captions, and footnotes while skipping headers and references; switch to **Full** to translate everything. Completed pages stay readable and exportable after interruptions; click **Translate remaining passages** to finish only missing segments.
  - **Chinese reflow**: For completed Chinese PDFs, choose **More → Save → Reflow translation** to rebuild layouts locally from cached passages without extra API calls.

#### 3. AI paper chat, evidence tracing, figure capture & chat management
- **Paper chat & multi-file context**: Click **Ask** in the reader toolbar or highlight text and choose **Quote selection**. Attach additional Zotero items or local PDF / DOCX / Markdown files (up to 20 MB per upload). The first request contains only a source list. Ordinary greetings send no page text or images; when source text is needed, the model searches and reads relevant pages locally, and the answer shows its actual coverage. Text-only records from older PDF uploads remain searchable, while page images require adding the original file again.
- **Evidence tracing**: Enable **Evidence tracing** below the composer (off by default) before asking. Replies show inline citation numbers—hover to preview the cited sentence, click to jump to and highlight the passage in the PDF.
- **Figure & equation capture**: Click an auto-detected figure (Zotero 10.0.1+) or press `Ctrl+Alt+S` (`⌘+Alt+S` on macOS) to frame any plot or equation, then start a new chat or append to the active one—or paste/drop PNG/JPEG images (one new image per message).
- **Quick commands & conversation history**: Click **Quick commands** in the composer to insert built-in or saved prompts, and manage order/copy/bulk delete under **Settings → Feature settings → Quick commands**. Open **Manage** next to the workbench chat list (or **Manage conversations** in the reader) to search titles and message bodies, jump directly to matched messages, pin, archive, bulk archive, or restore chats.

#### 4. Paper analysis, native annotations & reference import
- **Paper analysis**: Click **Analyze** in the reader toolbar, then review the summary, notes, and source-linked native Zotero highlights under **Literature analysis** (manual annotations are untouched). Under **Settings → Feature settings → Literature analysis**, choose **Full-text chunking** (default) or **Sampling truncation**, and adjust the suggested annotation count (default 30; leave blank to let the model decide). Unfinished runs offer **Continue analysis** or **Reanalyze**.
- **Reference verification & import**: Open **Literature analysis → Paper details → References** to inspect Zotero/Crossref verification. Review entries marked **First result selected** carefully before importing, edit raw citations and click **Re-verify** when needed, then import deduplicated metadata by DOI (does not bulk-download PDFs).

#### 5. AI classification & Discover frontiers
- **AI paper classification** uses the default AI Chat text model. Right-click selected Zotero items, choose **Paper classification…**, pick candidate collections, and review the preview before applying it. One-click undo is available.
- **Discover frontiers**: Open **Discover frontiers → Edit interests**, add keywords or phrases, choose **Any-keyword** or **All-keyword** matching and select from the 13 public databases, then run manually or enable daily scheduled tracking (requires Zotero to stay running). Expand abstracts or optional AI reviews on result cards and save items—optionally with public PDFs—into Zotero.

#### 6. Citation lineage

Explore citation links from Zotero items, collections, and the PDF reader. Switch between the star map, timeline and accessible list, or try the offline demo from **Tools → Jadense**. OpenAlex lookups require your consent. [Explore citation lineage](docs/usage-guide.en.md#lineage)

> **Compact toolbar note**: In narrow reader panes, **Parallel translation** stays on the toolbar while **Reading mode, Ask, Analyze, and Quote** collapse into the **•••** menu. Collapsing Zotero's native right pane hides the plugin sidebar; click any reading action to reopen it.

<a id="display-language-and-theme"></a>

### Display language, theme, text size, and shortcuts

Open **Settings → General**. Changes also appear in Zotero’s plugin preferences.

- **Display language** follows Zotero by default. You can also pick English, Simplified Chinese, Traditional Chinese, Japanese or Korean. Restart Zotero to apply the change.
- **AI response language** can match the interface, follow a question or use a fixed language. For tasks without a question, such as scheduled literature reviews, the question setting uses the interface language.
- **Default translation language** follows Zotero or a target you choose. A saved pair for a paper takes priority. Existing answers, notes and translations keep their original text. [Language settings](docs/quick-start.en.md#choose-your-languages)
- **Theme**: Follow Zotero, Light, or Dark—applies immediately across open panels (also via the quick sidebar toggle) without interrupting active tasks.
- **Font scale**: Global UI slider from **80% to 200%** applies immediately; selection popups and Reading mode maintain independent 80%–200% text controls.
- **Shortcuts**: Customize selection translation (`Ctrl+Alt+T` / `⌘+Alt+T`) and figure capture (`Ctrl+Alt+S` / `⌘+Alt+S`) under **Settings → Keyboard shortcuts**.

---

<a id="recent-releases"></a>

## Recent releases

<!-- release-summary:start -->
- [v2.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) — Supports Zotero 11. Authorize a local MCP client to search your library and check PDF citations by page.
- [v2.0.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.0.0) — Added Traditional Chinese, Japanese and Korean interfaces, separate language choices for AI and translation, and four provider presets.
- [v1.2.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.2.0) — Optional WebDAV sync (preview) for completed chats and custom quick commands across desktops, with personal-library source links, conflict branches, and CSTCloud Data Capsule support.
- [v1.1.1](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.1) — Long chats use local excerpts while keeping full history. Follow-up questions reuse passages within a turn. Paper analysis reduces redraws, checks annotations faster, and recovers more reliably after interruptions.
- [v1.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.0) — Adds an off-by-default anonymous Product Improvement Program with a local payload preview, plus paper analysis support for Markdown, plain text, and LaTeX output and more resilient stream completion handling.

[Full version history](CHANGELOG.md)
<!-- release-summary:end -->

---

<a id="faq"></a>

## Upgrading, compatibility, and FAQ

For detailed troubleshooting on HTTP error codes (401 / 403 / 404 / 429), scanned PDFs, and commercial licensing, see [the FAQ](docs/faq.en.md).

<a id="upgrade"></a>

### Upgrading from an older version

- If your plugin ID is `jadense-in-zotero@jadense.cn`, install the `v2.1.0` `.xpi` in the same Zotero profile and restart. Existing settings, BYOK keys, local engines, notes, and translations are migrated and retained. Upgrading from a version before v0.7.0 imports remaining chats into the local SQLite database. [Migration and backup details](docs/quick-start.en.md#backup)
- **Very early `.com` releases (such as `0.3.2`, ID `jadense-in-zotero@jadense.com`)**: Zotero will not overwrite a different plugin ID automatically. **Disable or remove the old plugin first, then install the new `.xpi`**—never enable both at once, and do not delete your Zotero profile folder.

### Compatibility and practical limits

- The declared compatibility range is **Zotero Desktop 8.0–11.\***. [v2.1.0 release notes](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0)
- **Practical limits**: Scanned PDFs require OCR before analysis, translation, or reference extraction can read text; scanned pages in parallel PDF translation remain in their original form. Always verify critical numbers, formulas, and claims against the source PDF before citing them. Each chat message supports one newly attached image. Viewing saved chat or translation history never resends billable requests.

### Quick FAQ

- **Do I need an account or payment?** No. The plugin is free and open source; the 6 keyless translators and Frontier Radar offline demo require no credentials. BYOK usage is billed directly by your chosen provider.
- **Why does translation fail right after installation?** The default translation method is `AI generation`. For free keyless translation, switch **Translation method** to **Translation service** under **Settings → Feature settings → Selection translation / Bilingual PDF translation**. For AI translation, configure BYOK and pick a Translation model in **General settings**.
- **How do I use a ChatGPT subscription?** Authorize it in **Settings → Subscriptions**. BYOK API keys still come from your provider's developer console.

---

<a id="contribute-and-share-feedback"></a>

## Feedback, development, and support

- **Issues & bug reports**: Search [GitHub Issues](https://github.com/jadense-ai/jadense-in-zotero/issues) first, then include your plugin version, Zotero version, OS, and reproduction steps. You can copy redacted diagnostic entries from **Help → Error diagnostics** (double-check that no API keys or private manuscripts remain before posting).
- **Community group**: QQ group `455214858` (also shown in the built-in onboarding guide).
- **Independent development**: The client builds, tests, and packages standalone without any proprietary backend or `.env`. See [Contributing](CONTRIBUTING.en.md#verification) for build/verification commands and [DESIGN.md](DESIGN.md) for UI guidelines.

<a id="support"></a>

### Support the project

If you find this plugin useful, starring the repository or sharing it with colleagues helps a lot. Optional donations are welcome via the **[WeChat / Alipay support page](support/README.md)** *(purely voluntary; does not unlock features, API credits, or paid support; notes remain anonymous unless explicitly marked for publication)*.

### Star History

<a href="https://www.star-history.com/#jadense-ai/jadense-in-zotero&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date&amp;theme=dark">
    <img alt="Jadense in Zotero Star History Chart" src="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date">
  </picture>
</a>

---

<a id="license"></a>

## License

Starting with `v0.6.22`, project-authored client code and documentation are released under the [Apache License 2.0](LICENSE), permitting personal, academic, and commercial use, modification, and redistribution subject to its notice requirements. Trademarks and optional external online services are managed separately.

The Python layout-translation adapters under `content/pdf-translation/` retain their upstream `AGPL-3.0-or-later` license, while bundled libraries, models, and assets follow their respective licenses. Historical licensing is recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
