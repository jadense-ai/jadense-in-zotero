<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">Open-source AI paper reading, translation, and literature tracking plugin for Zotero</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010-bb2222" alt="Zotero 8 / 9 / 10"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.md"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

[简体中文](README.md) · **English**

**Read foreign-language papers, verify every claim against the original text, and keep up with new literature—all inside Zotero without jumping between tabs.**

Jadense in Zotero is a free, open-source desktop plugin for Zotero. Whether you are a student working through your first English papers or a researcher reviewing dozens of articles a week, it lets you translate passages or whole PDFs, ask questions about methods and figures, save key takeaways as native Zotero highlights, check references, and track newly published papers right where your library lives. It works completely independently—**no platform sign-up is required**: use the built-in keyless translation services immediately, or plug in your own API key (BYOK) from any compatible AI provider.

**Open-source full client (Apache-2.0) · 6 built-in keyless translation services · Bring your own API key (BYOK) · Local-first notes & chat history**

**[Download v0.6.24 Plugin (.xpi)](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24.xpi)** · [Download Windows x64 Complete Offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24-windows-x64-offline.zip) · [What it can do](#features) · [Quick start](#quick-start) · [Before you install](#requirements)

---

<a id="features"></a>

## What can it help you do?

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme-feature-overview-dark.en.svg">
    <img src="docs/images/readme-feature-overview.en.svg" alt="Jadense in Zotero feature overview: 4 translation modes, grounded Q&amp;A, smart organization, and 13-database Frontier Radar" width="100%">
  </picture>
</p>

Your conversations, reading notes, highlights, and translation history are saved locally on your computer inside your Zotero data folder by default:

- **Translate sentences or whole PDFs—even without an API key**: Highlight text for [instant popup translation](docs/usage-guide.md#selection-translation) with math rendering and terminology notes, open [side-by-side PDF translation](docs/usage-guide.md#pdf-translation-060) to keep two-column layouts and export bilingual PDFs, or read comfortably in [Reading mode](docs/usage-guide.md#simple-reading-069) and [sidebar full-text translation](docs/usage-guide.md#full-translation) with pause-and-resume support. Alongside AI models, **Bing, Google, Microsoft Edge, Google GTX, MyMemory, and local LibreTranslate** are [built right in with no key needed](docs/usage-guide.md#update-0618).
- **Ask questions, inspect figures, and verify every quote against the PDF**: [Chat directly with the paper](docs/usage-guide.md#paper-chat) (and attach other Zotero items or local Word/PDF files); turn on [Evidence tracing](docs/usage-guide.md#update-0619) to preview cited sentences on hover and jump straight to highlighted passages in the PDF; or press `Ctrl+Alt+S` (`⌘+Alt+S` on macOS) to [frame complex plots and equations](docs/usage-guide.md#figures) so the AI can explain them in full paper context.
- **Organize notes, scanned PDFs, bibliographies, and messy folders**: Click [Analyze](docs/usage-guide.md#paper-analysis) to generate structured reading notes and **native Zotero PDF highlights**; read scanned image-only PDFs with one-click [on-device local OCR](docs/local-ocr.md) or third-party cloud OCR (normal digital PDFs need zero Python setup); [verify and import cited references](docs/usage-guide.md#references) via Crossref without duplicates; and preview [AI folder recommendations](docs/usage-guide.md#unreleased-050) with one-click undo.
- **Track new papers across 13 public academic databases**: Open [Discover frontiers](docs/usage-guide.md#literature-radar), enter your research keywords, and scan **arXiv, PubMed, Crossref, OpenAlex, Europe PMC, HAL, DataCite, INSPIRE, NASA NTRS, PLOS, DOAJ, bioRxiv, and medRxiv** manually or on a daily schedule—complete with 0–10 relevance scores, concise AI takeaways, one-click Zotero/PDF saving, and a **zero-setup 36-paper offline demo** (`Discover frontiers → More → Run offline demo`).

### Real interface tour

<p align="center">
  <img src="docs/images/readme-showcase-collage.en.png" alt="Jadense in Zotero real interface collage: selection translation, Frontier Radar, figure capture, and dark-mode smart classification" width="100%">
</p>

---

### Data privacy & connection modes: no lock-in, your keys stay yours

| How you use the plugin | What you need | Where data goes & how costs work |
| --- | --- | --- |
| **No-key features** | Nothing—no account or API key | Run the Frontier Radar offline demo for free, or use any of the 6 built-in keyless machine translation services (which send only the text being translated to the service you picked). Once local OCR is installed, scanned pages are recognized entirely on your computer. |
| **Bring your own API key (BYOK, recommended)** | An API endpoint URL and API key from OpenAI, Anthropic, DeepSeek, OpenRouter, SiliconFlow, or any compatible provider | When you ask a question, translate, or analyze a figure, the plugin sends the needed text or image **directly to your configured provider**, billed under that provider's own rates with no middleman. Folder classification and radar screening also work directly with your own TypeSafe key. |
| **Optional cloud connection** | Off by default—skip if using BYOK or keyless translation | Settings retain an optional maintainer-hosted cloud connection for users who explicitly authorize it ([details](docs/usage-guide.md#connect)); leaving it disconnected has zero impact on local and BYOK features. |

**About the open-source release (v0.6.22)**: The complete plugin client—including Frontier Radar, paper analysis, all translation modes, sync, and local engine adapters—is published as open source under Apache-2.0 for project-authored client code. To build from source with Node 24 and pnpm 10.19.0, run `pnpm install --frozen-lockfile` and `pnpm run build`, then install `release/zotero/v0.6.24/jadense-in-zotero-v0.6.24.xpi` from Zotero's Plugins Manager. The Windows x64 offline bundle also includes a step-by-step illustrated [PDF offline installation guide](<docs/jadense-in-zotero 离线安装详细流程.pdf>) (in Chinese).

<!-- release-summary:start -->
## Recent releases

- [v0.6.24](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24) — The workbench and reader share chat quick commands. Paper analysis supports model-aware chunking and optional sampling. Manual-token users need to reconnect in their browser.
- [v0.6.23](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.23) — A new getting-started guide, native Auto model selection, and local reflow for Chinese PDF translations.
- [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22) — The complete plugin client is available as source, including Frontier Radar, paper analysis, translation, sync and local engine adapters. Jadense client code is licensed under Apache-2.0.
- [v0.6.21](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.21) — Update prompts and manual checks offer Baidu Netdisk, Quark Drive, and GitHub. The links remain available when a manual check fails.
- [v0.6.20](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.20) — One-click browser authorization for optional cloud accounts, plus cleaner BYOK provider and model configuration.

[Full version history](CHANGELOG.md)
<!-- release-summary:end -->

See the [v0.6.24 release page](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24) for verification details and compatibility notes. Official downloads ship the complete feature set, and the all-in-one offline ZIP bundle currently targets Windows x64.

---

<a id="requirements"></a>

## Start here: requirements, installation methods, and feature links

### What do you need before installing?

- **Zotero desktop app**: Install [Zotero Desktop 8.0 through 10.0.\*](https://www.zotero.org/download/) on your computer. Automatic figure detection on PDF pages requires Zotero 10.0.1 or newer.
- **Translation or AI service**: Keyless machine translation works right away. To use AI Q&A, paper analysis, or LLM translation, simply [enter your own API key (BYOK)](docs/usage-guide.md#byok-provider) from your preferred AI provider—no extra account registration required.
- **Do I need Python or extra components?**: **For everyday reading on normal digital PDFs, no!** Chat, selection translation, Reading Mode, sidebar translation, and reference extraction read the PDF's existing text directly without Python. You only need extra local components (which the plugin can download automatically—no manual Python setup required) for two specific tasks:
  1. Reading **scanned image-only PDFs** → enable optional **Local OCR** (or use a third-party cloud OCR service with zero local installation).
  2. Generating **layout-preserved bilingual PDFs** → prepare the optional **PDF layout engine**.
- **Do I need Zotero Connector?**: No. The Zotero Connector browser extension only saves web pages into Zotero; whether you have it installed does not affect reading local PDFs with this plugin.

### Where to download and install

| Installation method | How to install | Notes |
| --- | --- | --- |
| [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/latest) | Download the latest `.xpi` file, then open Zotero **Tools → Plugins → gear icon → Install Plugin From File…** | Latest release: [v0.6.24](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24), complete with offline bundles and SHA-256 checksums |
| Built-in update check & mirrors | Open **Help → Check for updates** inside the workbench (offers GitHub plus Baidu/Quark mirrors), or Zotero **Tools → Plugins → gear icon → Check for Updates** | If an automatic check does not list the newest GitHub release yet, download and install the `.xpi` manually |
| Build from source | Follow the [contributor guide (Chinese)](CONTRIBUTING.md#开发与本机验证) to build and install the `.xpi` locally | Includes Frontier Radar and the offline demo |

> **Important tip**: Zotero plugins always end in **`.xpi`**. On GitHub, download `jadense-in-zotero-v0.6.24.xpi` (or unpack the `-windows-x64-offline.zip` bundle on Windows)—**do not try to install GitHub's `Source code (zip)` archive as a plugin**. If you are upgrading from a very early version, check the [upgrade instructions](#upgrade) below first.

<a id="ocr-installation"></a>

## Installing OCR for scanned PDFs (optional)

**You can skip this if your PDFs already have selectable text.** You only need OCR when reading scanned books, photocopied articles, or PDFs whose text copies out as gibberish.

- **One-click local setup**: Open **Settings → External dependencies** in the plugin and click **Enable local OCR**, then wait until the status shows **Ready** (if a download is interrupted, click **Continue setup** to resume). The first setup downloads an isolated Python runtime and recognition models automatically—you do not need to install Python or CUDA yourself, just allow a few gigabytes of free disk space.
- **Prefer zero local downloads?**: Open **Settings → OCR settings** and connect a third-party cloud OCR service (such as SiliconFlow, MinerU, Zhipu GLM-OCR, Alibaba Bailian, or an OpenAI-compatible OCR endpoint) with your own API key.

For manual setup steps on [Windows](docs/local-ocr.md#windows), [Linux](docs/local-ocr.md#linux), and [macOS](docs/local-ocr.md#macos), [model checks](docs/local-ocr.md#models), and [repair options](docs/local-ocr.md#repair), see the **[detailed local OCR guide (Chinese)](docs/local-ocr.md)**.

<a id="pdf-engine-installation"></a>

## Installing the PDF layout engine (optional)

This component is **only needed for Parallel / In-place PDF Translation** (which preserves two-column page layouts and exports bilingual PDFs). It is completely separate from OCR, and skipping it will not affect selection translation, Reading Mode, sidebar translation, or paper Q&A.

1. **Automatic setup**: Go to **Settings → External dependencies → Layout parsing engine → Prepare PDF translation engine**. On Windows x64, the plugin downloads a prebuilt engine bundle; on other systems, it sets up an isolated Python environment, dependencies, models, and fonts automatically.
2. **Offline ZIP import (recommended on slow or restricted networks)**: On Windows x64, download the matching engine ZIP (or the complete offline suite) from [v0.6.24 Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24) and click **Import offline package**—no preinstalled Python or administrator rights needed.
3. **Script fallback**: Advanced users can run the [bundled installer scripts](content/pdf-translation/) manually and click **Check installed engine** (note that this path still downloads packages from the internet).

See the [full PDF engine setup and troubleshooting guide](docs/pdf-engine.en.md) for platform details.

### Tips for restricted networks, proxies, and managed work computers

- **On Windows x64, the complete offline ZIP is the easiest route**: If direct downloads from GitHub are slow or blocked, grab the [complete v0.6.24 offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24-windows-x64-offline.zip), install the `.xpi` inside, and import the two included engine ZIPs under **External dependencies** ([step-by-step guide](docs/usage-guide.md#windows-x64-zip-offline-installation); the standalone PDF engine ZIP is about 433 MiB, and the full suite needs roughly 6 GiB of free space). Always match the engine ZIP version with your installed `.xpi`.
- **Why does automatic setup fail even when my browser and AI chat work fine?**: Automatic setup downloads large files from GitHub Release redirect servers in a background PowerShell process. Browser-only proxy extensions do not route PowerShell traffic. If you use an HTTP proxy, configure system/process proxy settings (for manual PowerShell commands, see [proxy setup instructions](docs/pdf-engine.en.md#network-environment), and fully quit and restart Zotero after changing environment variables).
- **Seeing `install.ps1:41 Invoke-WebRequest` cannot connect?**: That simply means the installer could not reach the server to download the `uv` setup tool—your translation model settings are not the issue. Import the offline package above or check your PowerShell proxy.
- **Work or university-managed computers**: The installer runs inside your user folder with `-ExecutionPolicy Bypass` and does not need administrator privileges. If corporate Group Policy, AppLocker/WDAC, or antivirus software blocks PowerShell or writes to your Zotero profile, ask your IT administrator to allow per-user access for that folder rather than disabling security checks or running Zotero as administrator. Offline bundles for macOS, Linux, and Windows ARM64 are not yet available.

---

## Contents

- [What can it help you do?](#features)
- [Start here: requirements and installation](#requirements)
- [Installing OCR for scanned PDFs](#ocr-installation)
- [Installing the PDF layout engine](#pdf-engine-installation)
- [Quick start: up and running in three steps](#quick-start)
  - [1. Install and open the workbench](#install)
  - [2. Configure your own API key (BYOK)](#ai-connection)
  - [3. Read your first paper](#first-reading)
  - [4. Language, dark mode, and text size](#display-language-and-theme)
- [Reading and analysis features in detail](#read-and-analyze-papers)
- [Zotero beginner's guide (中文)](docs/zotero-guide.md) · [Illustrated usage guide (中文)](docs/usage-guide.md)
- [Frequently asked questions](#faq) · [Upgrading](#upgrade) · [Changelog](CHANGELOG.md)
- [Support the project](#support) · [WeChat / Alipay support page](support/README.md)
- [Feedback and contributing](#contribute-and-share-feedback) · [Artifact verification (中文)](CONTRIBUTING.md#核对发行制品)
- [License](#license)

---

<a id="quick-start"></a>

## How to use this plugin

You do not need to configure everything on day one. Follow **Install the `.xpi` → Enter your own API key (or use keyless translation) → Open a PDF** and you will be reading in minutes. Both English and Simplified Chinese interfaces are built in—switch anytime under **Settings → General (设置 → 常规)**. For detailed screenshots of every screen, see the [illustrated usage guide (Chinese)](docs/usage-guide.md).

<a id="install"></a>

### 1. Install and open the workbench

1. Download the [v0.6.24 XPI plugin file](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24.xpi) (if you have an older version installed, check the [upgrade notes](#upgrade) first).
2. In Zotero, open **Tools → Plugins**, click the gear icon in the top-right corner, choose **Install Plugin From File…**, and select the downloaded `.xpi` file.
3. Open **Tools → Jadense** or click the plugin icon in the PDF reader toolbar to open the workbench. You can also open **Help → Getting started** for a guided four-step walkthrough.

<a id="ai-connection"></a>
<a id="use-byok"></a>

### 2. Configure your own API key (BYOK)

To enable AI Q&A, paper analysis, figure interpretation, and LLM translation, simply connect an API key from any compatible provider (such as OpenAI, Anthropic, DeepSeek, OpenRouter, SiliconFlow, Alibaba Bailian, or Zhipu)—**no extra platform account is required**:

> **New to API keys? No coding needed!**  
> Think of an **API** as a direct phone line between Zotero and an AI service, and an **API key** as your personal pay-as-you-go pass on that service. Copy three things from your AI provider's dashboard—the **Base URL** (service address), **API Key**, and **Model ID** (model name)—and paste them into the plugin settings. Note that an API key is separate from a monthly consumer chat subscription (like ChatGPT Plus), and you should never share screenshots containing your key in public chats.

1. Click the gear icon in the workbench to open **Settings → BYOK (设置 → BYOK)**. Add a provider, pick its protocol (`OpenAI Chat Completions`, `OpenAI Responses`, or `Anthropic Messages`), and paste your Base URL and API key.
2. Add a model under that provider, enter its exact model ID and output token limit, and click the connection test button to verify everything works.
3. Go to **Settings → Feature settings (设置 → 功能配置)** and select your model for AI Chat. By default, **Automatically follow the current Chat model** is turned on so translation, analysis, and figure chat use the same model automatically—turn it off whenever you want to assign a fast, inexpensive model to translation and a stronger reasoning model to Q&A (figure chat requires a model that supports image input).

![BYOK provider settings: protocol, API base URL and key](docs/images/guide-byok-provider.png)

*The screenshot above shows the Chinese UI preview using placeholder values—be sure to enter your own provider's real URL and key. [More details on adding and assigning models (Chinese)](docs/usage-guide.md#byok-model)*

If a network hiccup leaves a reply in an uncertain state, use **Recover result** to retrieve completed output; simply opening saved conversations or translation history never resends requests or incurs extra charges.

<a id="connect-jadense"></a>

*Note: If you notice an optional cloud-account tab in Settings or a disabled switch in the top bar, that is an optional maintainer-hosted integration that stays off by default and is not needed for any reading feature ([details](docs/usage-guide.md#connect)).*

<a id="first-reading"></a>

### 3. Your first reading session

Open any PDF with selectable text, highlight a tough paragraph, and press `Ctrl+Alt+T` (`⌘+Alt+T` on macOS) to read its translation in a floating card. Next, click **Ask (提问)** in the PDF toolbar and try asking:

> Please explain the core research problem this paper addresses in plain language, and point out which methods and experimental results I should examine most carefully.

When you decide the paper deserves a close read, click **Analyze (解析)** to generate an overview, detailed notes, and source-linked highlights right on the PDF. For step-by-step screenshots of full translation, reference verification, and figure capture, see the [reading guide (Chinese)](docs/usage-guide.md#reading).

<a id="display-language-and-theme"></a>

### 4. Display language, theme, and text size

Open **Settings → General (设置 → 常规)** (or Zotero's native plugin preferences) to tailor the look and feel:

- **Display language**: Follow Zotero (default—uses Simplified Chinese on Chinese Zotero installs and English everywhere else), Simplified Chinese, or English. **Restart Zotero once after changing the display language**; this only changes menus and buttons, never your translation target language or saved history.
- **Light & dark themes**: Follow Zotero (default), Light, or Dark. Changes apply immediately across open panels (and via the quick theme toggle in the sidebar) without interrupting active generations or unsent drafts.
- **Font size & panel style**: Scale the plugin UI from 12px to 24px. Drag or resize the selection-translation popup freely, and use its bottom-left **Appearance** menu to adjust translation text size (80%–200%), frosted-glass blur, and background opacity independently.

---

## Read and analyze papers

### [Keep key takeaways anchored to the original text](docs/usage-guide.md#paper-analysis)

Click **Analyze (解析)** in the PDF toolbar to generate a clear paper summary, structured notes, and **native Zotero annotations** linked directly to the supporting passages in the PDF. You can click any highlight to check the surrounding context, edit or filter it, and export it alongside the PDF—without ever overwriting your own manual annotations. Insights that summarize broader sections remain safely stored in the analysis notes, and you can switch between saved analysis versions or resume interrupted runs anytime.

### [Ask deeper questions and verify every cited sentence](docs/usage-guide.md#paper-chat)

Click **Ask (提问)** to discuss the current paper, or attach additional Zotero items, text selections, and local files to ask questions like *"Why did the authors choose this baseline?"* or *"What assumptions does this conclusion rely on?"*. With **Evidence tracing** enabled in the composer, claims in the reply include inline citation numbers—hover to preview the original sentence from the paper, or click to jump straight to the highlighted passage on the PDF page.

### [Translate difficult sentences on the spot](docs/usage-guide.md#selection-translation)

Highlight any sentence and click **AI translation (智能翻译)** in the popup bar—or press `Ctrl+Alt+T` (`⌘+Alt+T` on macOS)—to view the translation, rendered equations, and terminology notes in a floating panel. Choose from 32 languages (your choice is remembered per paper), using either an AI model or one of the 6 built-in keyless machine translation services.

### [Read side-by-side bilingual PDFs in their original layout](docs/usage-guide.md#pdf-translation-060)

Choose **Parallel translation (对照翻译)** from the reading actions to preserve two-column formatting, figures, and equations. Read original and translated pages side by side, switch to full-width translation, pop the translated view onto a second monitor, toggle synchronized scrolling, zoom between 25% and 500%, and save either a translated-only PDF or a bilingual PDF without touching your original attachment.

By default, **Concise** mode translates body text, figure captions, and footnotes while keeping journal headers and reference lists in their original language (switch to **Full** to translate everything). Completed pages appear progressively; if a run is interrupted, you can still read and export finished pages and click **Translate remaining passages** later without paying twice for completed segments. Always double-check complex equations and dense tables against the original PDF. *(Note: this is the only feature that requires installing the optional PDF layout engine.)*

### [Read comfortably in Reading mode](docs/usage-guide.md#simple-reading-069)

Open **Reading mode (简阅模式)** from the PDF toolbar to keep the native, annotatable PDF on the left while viewing clean, structured HTML text (with independent 80%–200% text scaling) on the right, using Zotero's built-in structure extraction. Click **Translate** whenever you want the right-hand pane translated—leaving your original PDF untouched and preserving partial progress and local history.

### [Read continuous paragraph translations in the sidebar](docs/usage-guide.md#full-translation)

Select **Full translation (全文翻译)** to read the entire paper as a continuous document in the reader sidebar, complete with a table of contents, custom typography, and remembered reading position. Use **Reading mode** for uninterrupted reading, or switch to **Locate mode** so clicking any paragraph jumps straight to its source in the PDF. Closing the sidebar does not stop background progress, and interrupted translations can be resumed from history.

### [Verify and collect cited papers from the reference list](docs/usage-guide.md#references)

Running **Analyze** also extracts the paper's reference list. Open **Literature analysis → Paper details → References (文献解析 → 论文详情 → 参考文献)** to verify titles, authors, and DOIs via Zotero lookup and Crossref (entries without an exact match are clearly marked **First result selected** so you can inspect them carefully, or edit the raw citation text and re-verify). Select the references you want and import them into Zotero with automatic DOI deduplication (saves clean metadata and links without bulk-downloading PDFs in the background).

### [Interpret plots, diagrams, and equations with paper context](docs/usage-guide.md#figures)

Click an automatically detected figure (in Zotero 10.0.1+) or press `Ctrl+Alt+S` (`⌘+Alt+S` on macOS; customizable in Settings) to draw a box around any chart or formula, then start a new chat or add it to your active conversation—or paste/drag PNG and JPEG images directly into chat. Starting a figure chat automatically links the paper's text, smartly selecting passages relevant to your question when a long PDF exceeds the model's context window rather than burning extra tokens summarizing the entire file.

> **Where did the toolbar buttons go in a narrow window?** When the PDF reader pane is narrow, **Parallel translation** stays visible as an icon while Reading mode, Ask, Analyze, and Quote tuck neatly into the **•••** menu; clicking the plugin icon opens the workbench. Collapsing Zotero's native right-hand pane also hides the plugin sidebar—click any reading action to open it again.

---

## FAQ

For step-by-step troubleshooting on API URLs, authentication errors, scanned PDFs, and licensing, see the [full FAQ (Chinese)](docs/faq.md).

### Do I need an account? Is it free?

**No account is required! The plugin itself is completely free and open source, with no mandatory sign-up or lock-in.**

- Built-in keyless machine translation and the Frontier Radar offline demo require no account and cost nothing.
- With **BYOK (Bring Your Own Key)**, the plugin connects directly to whichever AI provider you configure (such as OpenAI, Anthropic, DeepSeek, or OpenRouter), and usage is billed solely by that provider at its standard rates.

<a id="data-and-credentials"></a>

### Data and credentials

Here is a plain-English summary of where your data goes during each action:

| What you do in the plugin | Where your data and files go |
| --- | --- |
| Save settings, chat history, screenshots, translations, and analysis notes | **Stored locally on your computer** inside your Zotero profile folder. Your API keys also live there, so never share your raw Zotero profile folder publicly. |
| Run local OCR / third-party cloud OCR | With **local OCR**, scanned pages are recognized entirely on your own computer. Only if you choose a third-party cloud OCR provider and confirm the upload prompt are page images sent to that service. |
| Ask questions or translate via BYOK | Sent **directly from Zotero to your configured AI provider** (authenticated with your API key), carrying only the text, paper passages, or image needed for that request—with no middleman server. |
| Extract, verify, and import references | Checked via local Zotero lookup and public Crossref metadata queries by default (unrecognized citations are only sent to your analysis AI model if you explicitly turn on batched reference AI), and imported into your library only after you review and confirm. |
| Search new papers in Frontier Radar | Sends anonymous HTTPS search queries to the public academic databases you selected (arXiv, PubMed, Crossref, etc.) without personal account identifiers. |
| Optional cloud features & update checks | Contacts external cloud endpoints only if you explicitly authorize an optional account or trigger manual sync; update checks only fetch the public version manifest. |

Keep in mind that "saved locally" does not mean online AI models run offline: asking an online model about a PDF or following up on an image naturally sends the relevant text passages or image to that model service over the network. See [SECURITY.md (Chinese)](SECURITY.md) for credential safety and vulnerability reporting.

### Which versions are supported? What are the reading limits?

- **Supported Zotero versions**: Compatible with **Zotero Desktop 8.0 through 10.0.\***. Official `v0.6.22` builds were verified in isolated Windows 11 x64 (Zotero 10.0.8) environments across cold starts, offline radar replay, in-place upgrades, and offline imports of both local engines (some older guide screenshots were captured on 10.0.2 / 10.0.3 using synthetic sample papers). macOS, Linux, Zotero 8 / 9, and live third-party paid APIs are not exhaustively regression-tested on every release.
- **Practical reading limits**: Scanned PDFs require OCR before full-text translation, analysis, or reference extraction can read them. AI summaries, translations, and highlights depend on extractable PDF text quality and model accuracy—**always verify critical numbers, equations, and scholarly claims against the original PDF before citing them in your own work**. Each chat message can attach one new image at a time.

<a id="upgrade"></a>

### How do I upgrade from an older version?

- **Standard upgrade (`jadense-in-zotero@jadense.cn`)**: Install the new `v0.6.24` `.xpi` file directly over your existing `0.4.x`, `0.5.x`, or `0.6.x` installation in the same Zotero profile. Your BYOK keys, installed local engines, and all saved chats, notes, and translations stay intact, and finished translations are never re-run automatically.
- **Upgrading from very early `.com` releases (such as `0.3.2`)**: Legacy builds used the old plugin ID `jadense-in-zotero@jadense.com`, which Zotero will not overwrite automatically. **Disable or remove the old plugin first, then install the latest `.xpi` from file**—never keep both enabled at the same time, and do not delete your Zotero profile folder.

See the [full changelog](CHANGELOG.md) for version-by-version release notes.

---

<a id="support"></a>

## How to support us

If Jadense in Zotero saves you time and makes reading papers more enjoyable, please consider giving the repository a **Star ⭐** or sharing it with labmates, classmates, and colleagues who use Zotero!

Optional donations also help support ongoing open-source maintenance:

- You can leave a **nickname and short message** in your payment note—add *"permission to publish"* if you would like to appear on a future supporters list, otherwise we keep every contribution anonymous by default.
- ☕ **[Open the WeChat / Alipay project support page](support/README.md)** *(donations are purely voluntary and do not purchase any paid service or API credits).*

## Star History

<a href="https://www.star-history.com/#jadense-ai/jadense-in-zotero&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date&amp;theme=dark">
    <img alt="Jadense in Zotero Star History Chart" src="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date">
  </picture>
</a>

## Contribute and share feedback

Found a bug or have an idea that would make paper reading smoother? Open an issue on [GitHub Issues](https://github.com/jadense-ai/jadense-in-zotero/issues) with your plugin version, Zotero version, operating system, and steps to reproduce. You can also copy redacted diagnostic entries from **Help → Error diagnostics** in the workbench—just double-check that you remove personal API keys and unpublished manuscript text before posting.

### Independent development and verification

You can build, test, and package the plugin completely on its own—no external proprietary backend, database, or `.env` file is required. See the [contribution and release verification guide (Chinese)](CONTRIBUTING.md#开发与本机验证) for local setup and artifact checks, and [DESIGN.md](DESIGN.md) for UI design principles.

## License

Starting with `v0.6.22`, project-authored client code and documentation are released under the [Apache License 2.0](LICENSE), which permits free personal, academic, and commercial use, modification, and redistribution subject to its notice requirements. Trademarks and optional external online services are managed separately.

The three Python PDF layout translation adapters retain their upstream `AGPL-3.0-or-later` license, while bundled dependencies, models, and third-party assets follow their respective licenses. Earlier MIT grants and the historical license used in `v0.4.4`–`v0.6.21` are recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
