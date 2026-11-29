<p align="center">
  <a href="https://jadense.cn/"><img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense Logo"></a>
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">Jadense · AI reading assistant for Zotero</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010-bb2222" alt="Zotero 8 / 9 / 10"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.md"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

[简体中文](README.md) · **English**

**Understand papers in Zotero, and turn what you read into the next step of your research.**

[Paper Q&A](docs/usage-guide.md#paper-chat) · [Source-linked annotations](docs/usage-guide.md#paper-analysis) · [Selection translation](docs/usage-guide.md#selection-translation) · [Full translation and local OCR](docs/usage-guide.md#full-translation) · [Figure interpretation](docs/usage-guide.md#figures) · [Reference verification and import](docs/usage-guide.md#references)

Jadense in Zotero is an open-source AI reading assistant from [Jadense (攻玉学术)](https://jadense.cn/). Ask questions about the paper you are reading, keep analysis notes alongside the original passages, and follow up on difficult paragraphs or figures—all within Zotero.

**Complete Zotero client · Apache-2.0 · Bring your own API key (BYOK) · Jadense account optional**

**[Download v0.6.22 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22.xpi)** · [Complete Windows x64 offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22-windows-x64-offline.zip) · [Requirements and installation methods](#requirements) · [Quick start](#quick-start) · [Explore Jadense](#continue-research)

**v0.6.22** The complete plugin client is available as source, including Frontier Radar, paper analysis, translation, sync and local engine adapters. Jadense client code is licensed under Apache-2.0.

**Run the offline demo.** With Node 24 and pnpm 10.19.0, run `pnpm install --frozen-lockfile` and `pnpm run build`. In Zotero's Plugins Manager, install `release/zotero/v0.6.22/jadense-in-zotero-v0.6.22.xpi` from file. Open Tools → Jadense → Open workbench → Discover frontiers → More → Run offline demo. The demo replays 36 records and selects 16 papers. Open discovery history after restarting Zotero to revisit the results.

| Mode | Data and costs |
| --- | --- |
| Offline demo and local OCR | The demo runs from bundled data without credentials. Local OCR processes images on the device once its engine has been downloaded or imported. |
| Bring your own provider | Selected text, images or questions go to the configured provider at its rates. Live radar searches query external literature sources. |
| Jadense hosted services | Model input, cloud OCR images or items and attachments selected for sync go to the service according to the action. Account permissions, subscriptions and points apply. |

Run the offline demo under Discover frontiers → More without an account or model key. [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22)

**What does Jadense mode do?** Enable it from the workspace top bar to use your Jadense account for Jev classification and Jadense OCR. It is off by default. Enabling it requires a connected account with the relevant permissions, and calls may use points. With the mode off, your own TypeSafe key supports Jev classification and screening. In both modes, you can select from 13 public literature sources in your Frontier Radar interest profile. [Setup steps](docs/usage-guide.md#jadense-mode)

The offline suite includes the new [PDF installation guide](<docs/jadense-in-zotero 离线安装详细流程.pdf>) (Chinese).

<!-- release-summary:start -->
## Recent releases

- [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22) — The complete plugin client is available as source, including Frontier Radar, paper analysis, translation, sync and local engine adapters. Jadense client code is licensed under Apache-2.0.
- [v0.6.21](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.21) — Update prompts and manual checks offer Baidu Netdisk, Quark Drive, and GitHub. The links remain available when a manual check fails.
- [v0.6.20](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.20) — Connect your Jadense account with one browser confirmation and stay connected across upgrades and restarts in the same Zotero profile. BYOK provider and model settings are easier to navigate.
- [v0.6.19](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.19) — Evidence citations hide duplicate page labels. Switch analysis versions in the Reader and review selected items and PDFs before uploading from the workbench.
- [v0.6.18](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.18) — Choose from six keyless machine translation services, with separate settings for selections and longer reading workflows.

[Full version history](CHANGELOG.md)
<!-- release-summary:end -->

See the [v0.6.22 release notes](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22) for development verification and compatibility. Official assets use a production/full package; the complete offline suite targets Windows x64.

<a id="api-recommendation"></a>

## API recommendation: Toodoo AI — capable models, affordable access

**Read papers, translate passages, and explore ideas without stretching your budget.** [Toodoo AI](https://toodooai.com/) brings GPT and advanced Chinese models such as Zhipu GLM and Xiaomi MiMo together, so you can choose an AI assistant for your Zotero workflow.

The platform positions its service around **low prices, genuine models, and reliable access**; see its listings for model and channel details. Price comparisons, per-request usage records, and setup support help you choose a model and understand your spending. Start with an affordable model for everyday translation and summaries, then try a more capable option when the task calls for it.

### What is an API? No coding required

Think of an **API** as a connection between Zotero and an AI service. When you ask a question or translate text, the plugin sends the content through that connection and displays the answer in your reading interface. An **API key** is your personal access pass: it identifies your account and lets the service charge your usage. Enter the service address, key, and model in the plugin—no programming needed.

- **Less copying and pasting:** use supported translation and Q&A features while reading.
- **Pay for what you use:** text models typically charge for input and output tokens, which are small pieces of text, not necessarily whole words or characters. Paper text, conversation history, and generated answers can all count toward usage.
- **Choose by task and budget:** compare models without buying a separate monthly chat subscription for each one.
- **Keep spending visible:** review individual request costs and set key budgets.

### Current model offers

**GPT from 98% off the platform base rate, plus 90% off MiMo through its promotional group.** The following snapshot was checked against effective platform prices and group multipliers on **2026-09-23**.

| Model and API group | Current offer | Tasks to try |
| --- | --- | --- |
| GPT-6 Sol · GPT PLUS | **Pay 2% of the platform model base rate** (98% off) | English papers, complex questions, writing revision |
| GPT-6 Sol · GPT PRO | **Pay 5.5% of the platform model base rate** (94.5% off) | GPT access through an eligible account group |
| MiMo-V2.6-Flash / Pro, MiMo-V2.5 / Pro · 福利模型（不定期） | **Pay 10% of the platform model base rate** (90% off) | Everyday Q&A, reasoning, organizing paper content |
| GLM-5.2 · 国产模型 | **30% off** the official reference price listed by the platform | Chinese Q&A, summaries, translation |
| GLM-5.1 / GLM-5.3 · 国产模型 | **20% off** the listed official reference price | Choose by paper difficulty and output quality |
| Qwen3.8-Flash · 国产模型 | **10% off** the listed official reference price | Everyday translation and text organization |
| Kimi-K2.6 · 国产模型 | **20% off** the listed official reference price | Long-form reading and summaries |
| DeepSeek-V4-Flash · 国产模型 | **20% off** the listed official reference price for the same time period, with lower night rates | Reasoning and paper analysis |

For example, GPT-6 Sol in GPT PLUS, with input length up to 272,000 tokens, costs approximately **CNY 0.28 per million input tokens** and **CNY 1.40 per million output tokens**. MiMo-V2.6-Flash in the promotional group costs **CNY 0.10 input / CNY 0.20 output per million tokens**. “Per million” is a unit price, not a minimum purchase. Input is what you send; output is the model's reply, billed separately.

- **Match the model and group:** the GLM, Qwen, Kimi, and DeepSeek offers above apply to the `bailian/` model aliases. GPT PLUS and GPT PRO are **API group names**, not ChatGPT Plus or Pro memberships.
- **Check eligibility:** available groups and cumulative top-up requirements depend on your account; check after signing in. The MiMo group is an intermittent promotion. GPT and MiMo discounts are relative to platform base rates, not an independently verified comparison with every original vendor price.
- **Check length and time tiers:** GPT has a separate long-context tier. The listed DeepSeek model's input/output rates from 22:00 to 08:00 the next day, Beijing time, are half its daytime rates. Cache and other charges follow model details; the table does not additionally apply top-up bonuses.

**[Compare current prices →](https://toodooai.com/price-comparison)** · **[Browse all models →](https://toodooai.com/pricing)**. Live prices, availability, and promotion terms take precedence over this dated snapshot.

### Prefer ChatGPT itself? Subscription purchasing assistance is also available

Toodoo AI also offers **GPT membership subscription purchasing assistance** for users who prefer chatting in the ChatGPT website or app. Ask the platform about plans, prices, delivery, and support.

Choose **API access** to connect models to Zotero; choose **membership subscription assistance** for ChatGPT's own website or app. These are billed separately: buying a membership does not automatically add API credit for the plugin.

**[Visit Toodoo AI and choose your assistant →](https://toodooai.com/)**. Try a short, familiar paper passage first, then choose your model and budget. See the [setup documentation](https://toodooai.com/docs) or contact the website's QQ group **658248617** for help. API use sends selected content to the service for processing; keep your key private and out of public screenshots or group chats.

<a id="requirements"></a>

## Start here: requirements, installation methods, and feature links

### Plugin requirements

- **Host application**: [Zotero Desktop 8.0–10.0.*](https://www.zotero.org/download/). Automatic figure detection additionally requires a compatible PDF reader in Zotero 10.0.1 or later.
- **AI access**: to use AI features, configure one AI service. Use [BYOK](docs/usage-guide.md#byok-provider) with a provider API key, base URL, and model ID—no Jadense account required—or [connect Jadense](docs/usage-guide.md#connect) with browser authorization. Model usage follows the billing and access rules of the selected provider or Jadense account.
- **Local OCR**: chat and default selection translation do not require Python; full Markdown, translation and reference extraction use the PDF text layer by default without Python; [optional OCR](docs/local-ocr.md) for scanned pages requires a local runtime, Python dependencies and models. The first setup needs network access and several GB of disk space.
- **Optional Zotero Connector**: Zotero Connector is not a dependency of this plugin. It only collects papers from the browser; whether it is installed does not affect reading local papers and PDFs in Zotero.

### Current installation methods

| Method | How | Notes |
| --- | --- | --- |
| [Official plugin page](https://jadense.cn/plugin/zotero) | Get the `.xpi` from the page's download entry, then follow [Zotero's plugin installation instructions](https://www.zotero.org/support/plugins) | Use the version, compatibility range, and availability shown on the official page |
| [GitHub Release](https://github.com/jadense-ai/jadense-in-zotero/releases/latest) | Download the current official XPI, then open it from Zotero **Tools → Plugins → gear → Install Plugin From File…** | The latest official release is [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22), with metadata and SHA-256 checksums |
| Zotero automatic update | In Zotero, open **Tools → Plugins → gear → Check for Updates** | Uses the [official Jadense update manifest](https://jadense.cn/plugins/zotero/jadense-in-zotero/updates.json); this channel is maintained separately from GitHub Releases, so use a manual method if the new version is not listed |
| Build from source | Follow the [contributor guide](CONTRIBUTING.md#开发与本机验证) and install the 0.6.22 XPI | Includes Frontier Radar and the offline demo |

All methods ultimately install the Zotero `.xpi` plugin. Do not treat GitHub's **Source code** archive as an install package, and do not enable the legacy `.com` plugin identity alongside the current one. See [upgrade instructions](#upgrade) for migration details.


<a id="ocr-installation"></a>

## OCR dependency installation

In 0.5.0, full Markdown, translation and reference extraction use the text layer by default; OCR is optional for scanned pages; ordinary chat and default selection translation do not need Python. Open **Settings → External dependencies → Enable local OCR**, wait for **Ready**, or inspect the logs and choose **Continue setup** after a failure. First setup downloads Python, dependencies and models and needs several GB of disk space. Preinstalled Python and CUDA are not required.

The **[detailed OCR installation guide (Chinese)](docs/local-ocr.md)** covers [settings](docs/local-ocr.md#settings), separate manual steps for [Windows](docs/local-ocr.md#windows), [Linux](docs/local-ocr.md#linux) and [macOS](docs/local-ocr.md#macos), [model verification](docs/local-ocr.md#models), and [repair/reinstallation](docs/local-ocr.md#repair). It explains v0.4.10 controls and differences from older versions.

<a id="pdf-engine-installation"></a>

## PDF layout engine setup (0.6.0)

1. **Automatic:** open **Settings → External dependencies → Layout parsing engine → Prepare PDF translation engine**. The v0.6.5 release XPI prefers its matching complete engine bundle on Windows x64; other platforms prepare isolated Python, locked dependencies, models and fonts from the included installers.
2. **Manual/offline:** choose **Import offline package** with the matching Windows x64 engine ZIP from [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22). No preinstalled Python or administrator access is required.
3. **Repository fallback:** use the [included installers and locked source](content/pdf-translation/) to install manually, then **Check installed engine**. This fallback still downloads dependencies and assets; it is not an offline binary mirror.

[Full installation, platform limits and troubleshooting](docs/pdf-engine.en.md). The layout engine is separate from OCR and does not affect ordinary text-layer reading.

### Installation environment and network settings

- **Windows x64: prefer the complete offline package on restricted networks.** Download the [complete v0.6.22 offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22-windows-x64-offline.zip), install the included XPI, then import the two engine ZIPs following the [guide](docs/usage-guide.md#windows-x64-zip-offline-installation). The matching standalone PDF engine ZIP is about 433 MiB. No preinstalled Python/uv or administrator access is required; allow about 6 GiB for the complete suite. A same-named engine ZIP from an older release may have a different checksum and must not be mixed with this XPI.
- **Check the download path, not just the home page.** Setup needs access to GitHub Release redirects; source-based setup also needs Python, PyPI and model resources. Working AI requests, browser access or changing the OCR download source do not establish connectivity for the PDF installer.
- **Configure the installation process's proxy.** A browser proxy extension does not configure Windows PowerShell. Use an HTTP proxy allowed by your network. For manual installation, configure both the .NET proxy and `HTTPS_PROXY` / `HTTP_PROXY` in the same PowerShell window; see [proxy instructions](docs/pdf-engine.en.md#network-environment). Setting terminal variables does not update an already running Zotero process or an unrelated desktop launch.
- **Managed computers:** setup needs permission to write to the current user's profile and run PowerShell/Python. Contact your administrator for explicit policy blocks; do not disable certificates, package checks or the firewall, or repeatedly elevate privileges to fix an ordinary download failure. Complete bundles for macOS, Linux and Windows ARM64 have not been validated.
- **`install.ps1:41 Invoke-WebRequest` cannot connect:** downloading the uv installation tool failed before the PDF engine was installed. Import the complete package or check the installer's network/proxy; changing the translation model will not fix it.

**Windows policy note:** The plugin starts its installer in a separate PowerShell process with `-ExecutionPolicy Bypass`; users normally do not need to change PowerShell policy. If organizational Group Policy, AppLocker/WDAC or security software still blocks PowerShell or writes to the Zotero profile, ask your administrator to allow the required per-user operation for the Jadense installation. Do not repeatedly elevate Zotero or permanently weaken computer-wide policy.

## Contents

- [API recommendation: Toodoo AI](#api-recommendation)
- [Start here: requirements, installation methods, and feature links](#requirements)
- [OCR dependency installation](#ocr-installation)
- [PDF layout engine setup](#pdf-engine-installation)
- [How to use this plugin](#quick-start)
  - [1. Install and open the workbench](#install)
  - [2. Choose an AI connection](#ai-connection)
    - [2.1 Bring your own key](#use-byok)
    - [2.2 Connect Jadense](#connect-jadense)
  - [3. Your first reading session](#first-reading)
  - [4. Language and theme](#display-language-and-theme)
- [Reading features](#read-and-analyze-papers)
- [Zotero introduction (中文)](docs/zotero-guide.md) · [Illustrated guide (中文)](docs/usage-guide.md)
- [FAQ](#faq) · [Upgrade](#upgrade) · [Changelog](CHANGELOG.md)
- [Continue your research](#continue-research)
  - [Meet Jadense](#jadense-introduction) · [Bring papers into a project](#research-project)
- [Support us](#support) · [WeChat / Alipay support page](support/README.md)
- [Contribute and share feedback](#contribute-and-share-feedback) · [Release workflow (中文)](CONTRIBUTING.md#发布正式版本)
- [License](#license)

<a id="quick-start"></a>

## How to use this plugin

**Install → configure one AI connection → select a model → open a PDF.** Chat and default selection translation do not require Python. For scanned pages, optionally prepare OCR dependencies and models under **Settings → External dependencies**; first setup needs several GB of disk space. See [OCR setup and troubleshooting (Chinese)](docs/local-ocr.md). BYOK requires access to your configured model API.

The [illustrated guide (Chinese)](docs/usage-guide.md) walks through provider, model, account connection and reader settings.

The workbench supports both English and Simplified Chinese. The steps below also include Chinese labels for reference; choose your display language in **Settings → General (设置 → 常规)**.

<a id="install"></a>

### 1. Install and open the workbench

1. Download the [v0.6.22 XPI plugin file](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22.xpi). The published release is **0.6.22**. If you have an older version installed, read the [upgrade instructions](#upgrade) first.
2. In Zotero's plugin manager, choose the option to install a plugin from a file and select the XPI.
3. Open the workbench from Zotero's Jadense entry and choose how to connect to a model service.

Both options use the same installation package and support paper Q&A, translation, analysis, and figure interpretation. Image support depends on the selected model.

| Connection | A good fit if you… | What you need |
| --- | --- | --- |
| Bring your own key (BYOK) | Already use a model service and want to choose your provider and models | The provider's API key, base URL, and model ID; no Jadense account required |
| Connect Jadense | Want to use your Jadense account's model services and bring papers into further research | A Jadense account and browser authorization |

Jadense AI requests require the temporary-execution V1 server protocol; older servers show an upgrade message. Recover result retrieves existing pending results, and opening history never resends a request automatically. BYOK works independently and does not automatically retry uncertain third-party requests. Batched reference AI is off by default and can be enabled in feature settings.

<a id="ai-connection"></a>

### 2. Choose an AI connection

<a id="use-byok"></a>

#### 2.1 Bring your own key (BYOK)

1. Open the workbench's gear menu, **Settings → BYOK (设置 → BYOK)**. Add a provider, choose the OpenAI Chat Completions, OpenAI Responses, or Anthropic Messages protocol, and enter your base URL and API key.
2. Add a model, enter its model ID, and set its output limit as required by the provider. You can use the connection test to check the configuration.
3. In **Settings → Feature settings (设置 → 功能配置)**, select your BYOK model for AI chat. **Automatically follow the current Chat model** is enabled by default, so other features use that model. Turn it off to choose independent translation, analysis and figure models.

![BYOK provider settings: protocol, API base URL and key](docs/images/guide-byok-provider.png)

Chinese UI shown from the current build's browser preview with fictional configuration. Replace the example URL and key; do not copy them. [Add a model and select feature models (中文)](docs/usage-guide.md#byok-model).

The plugin sends BYOK model requests directly to your configured provider. **Literature analysis → Analysis settings (文献解析 → 解析配置)** edits the same analysis model setting as Feature settings. Changing or deleting a model does not automatically redirect failed requests to another provider.

<a id="connect-jadense"></a>

#### 2.2 Connect Jadense

1. In Zotero, open **Settings → Connect Jadense (设置 → 连接攻玉)** and choose **Connect Jadense account**. If you use a manual token, you can keep it or choose **Switch to account authorization**.
2. In your browser, check the Jadense account, choose **Authorize and connect**, and return to Zotero. To disconnect one device, open **Settings → Integrations → Zotero** on the Jadense website.
3. In **Settings → Feature settings (设置 → 功能配置)**, choose models available to your account. **Jadense → Your account (攻玉学术 → 用户信息)** contains **Your Jadense (你的攻玉)**, with your account, subscription, available points and their source, check-in rewards, and streak.

The top of **Your account** provides links to the Jadense homepage, check-in page, and subscription usage, even before you connect an account. Complete check-in on the website, then refresh **Your Jadense** to view the updated status. Account and points information load separately, so one failed refresh does not hide the other.

<a id="first-reading"></a>

### 3. Your first reading session

Open a PDF with selectable text, select a paragraph you find difficult, and use the translation shortcut. Then click **Ask (提问)** in the PDF toolbar and enter:

> Explain this paper's central research question, and point out the methods and experimental results I should examine most closely.

When you are ready for a closer read, click **Analyze (解析)** to view the summary, notes, and annotations. For more instructions, open **Getting started (上手指南)** in the workbench.

For full translation, analysis, reference import and figures, follow the [step-by-step reading guide (Chinese)](docs/usage-guide.md#reading).

<a id="display-language-and-theme"></a>

### 4. Display language and theme

Open **Settings → General (设置 → 常规)** to choose your display language and theme. The native Zotero plugin settings share the same preferences.

- **Display language**: follow Zotero, Simplified Chinese, or English; the default follows Zotero. Chinese Zotero locales use Simplified Chinese, and other locales use English. Restart Zotero after saving; reopening the workbench alone does not switch languages. This does not change translation direction, AI output requirements, papers, or existing history.
- **Theme**: follow Zotero, light, or dark; the default follows Zotero and updates open plugin interfaces immediately. Existing light/dark choices are preserved. The sidebar button also saves your theme choice, while drafts and active generation continue.
- **Font size and translation panels**: choose a 12–24px plugin font, a standard or frosted-glass panel, and background transparency. Drag the selection-translation panel by its title or resize its edges and corners; the bottom-left Appearance menu offers the same style controls. Full translation uses an opaque, resizable sidebar with independent text settings. Transparency affects only the selection panel background. Frosted glass requires host graphics support and falls back to a standard background when unavailable.

The workbench, reader tools, guide, native settings, menus, and notices support both languages. Zotero continues to control window frames, system title bars, and PDF page appearance.

## Read and analyze papers

### [Keep the key points next to the original text](docs/usage-guide.md#paper-analysis)

Click **Analyze (解析)** in the PDF toolbar to get a summary and detailed notes, with native Zotero annotations that let you check the corresponding passages. Generated annotations can be edited, filtered, and exported with the PDF. They do not overwrite your manual annotations; findings that cannot be located in the original text remain available in the analysis notes.

### [Follow your questions into the methods and evidence](docs/usage-guide.md#paper-chat)

Click **Ask (提问)** to start a conversation about the current paper. You can also attach Zotero items, PDFs, or selected text and ask, “Why did the authors choose this method?” or “What assumptions does this conclusion depend on?” Conversation history is saved locally so you can return to it and keep asking questions.

### [Translate difficult passages as you read](docs/usage-guide.md#selection-translation)

Select text and click **AI translation (智能翻译)** in the selection popup, or press `Ctrl+Alt+T` (`⌘+Alt+T` on macOS), to view a translation in a floating reader panel. Choose from 32 language options for the current selection; existing per-paper language preferences remain effective. **Parallel translation (对照翻译)** in the reading actions opens layout translation; the sidebar's Full translation view provides paragraph translations. Use the selection popup or shortcut for selected text.

### [Translate a whole PDF and check the original passages](docs/usage-guide.md#full-translation)

Choose **Full translation** from the reading actions to read paragraph translations and navigate to their source. Translations now form a continuous document in the reader sidebar, with a table of contents, independent typography, and restored reading position. Reading mode keeps browsing separate from source navigation; Locate mode links paragraphs to the PDF. Hiding the sidebar keeps the task running; after interruption or restart, manually resume from translation history without losing completed parts. Choose AI or Bing/Google in Settings → Feature settings → Full translation. Full translation uses the PDF text layer by default, with optional OCR for scanned pages, then sends extracted text to the selected translation service. The first full translation asks you to confirm cost and stability considerations; canceling sends no request. This paragraph-reading flow is separate from the new PDF layout translation described below.

### [PDF parallel and in-place translation (0.6.0)](docs/usage-guide.md#pdf-translation-060)

Open **Parallel translation** from PDF reading actions to read original and translated pages side by side, switch to a full-width translation or a separate window for another screen. Toggle synchronized scrolling and save translated-only or bilingual PDFs without replacing the original attachment.

**Concise** is the default: translate body text, captions and academic footnotes while retaining publication details and references. **Full** translates all eligible prose. Interface font size now uses an 80%–200% slider with 1% steps and reset. Completed pages appear progressively; partial output remains readable/exportable, and **Translate remaining passages** reuses completed segments. Results need proofreading against the original, especially formulas, tables and complex layouts. Engine setup is required only for this feature.

### [Reading mode (0.6.9)](docs/usage-guide.md#simple-reading-069)

Reading mode keeps the native PDF on the left and shows Zotero's extracted HTML on the right. Start translation explicitly to replace only the right-hand text; partial output and local history remain available. The installed reader must support the required structure extraction.

### [Follow the evidence through references](docs/usage-guide.md#references)

**Analyze** also extracts the current PDF's references. Under **Literature analysis → Paper details → References (文献解析 → 论文详情 → 参考文献)**, inspect the source, verify DOIs, and select reviewed candidates to import into Zotero. “First result selected” identifies a fallback without an exact match and needs careful review. Original order, numbering, duplicates, and unconfirmed text are retained. Import deduplicates by DOI within the same library and saves metadata and links without downloading PDFs.

When reader space is limited, Bilingual PDF keeps an icon in the toolbar, while Reading mode, Ask, Analyze and Quote appear under **•••** reading actions. Click the Jadense icon to open the workbench directly. Collapsing Zotero's native context pane also closes the plugin sidebar; use a reading action to open it again.

### [Interpret figures with the paper's context](docs/usage-guide.md#figures)

Click an automatically detected image, or press `Ctrl+Alt+S` (`⌘+Alt+S` on macOS) to select a PDF region, then start a new conversation or add it to the current one. A new figure conversation links the current paper and extractable PDF text; when the text exceeds the model context, only question-relevant source passages are sent by default, without extra full-document summaries. You can also upload, paste, or drag PNG/JPEG images into a conversation. Images are saved locally with the conversation so you can view them and follow up after reopening it.

Figure interpretation requires a model that accepts images. Automatic detection requires a compatible PDF reader in Zotero 10.0.1 or later. When an image is not detected, you can select a region manually in a PDF reader that supports native cropping. Both capture and translation shortcuts can be customized in Settings.

<a id="continue-research"></a>

## From reading papers to pursuing a research question

<a id="jadense-introduction"></a>

### Meet Jadense

[![Jadense homepage in dark theme](docs/images/jadense-home-dark.png)](https://jadense.cn/)

The public Jadense homepage, captured in dark theme. Click the image to visit the website.


After a few papers, your question may shift from “What does this paper say?” to “How do these methods differ, and what evidence is still missing for my project?”

**Jadense (攻玉学术)** supports that next step: organize relevant papers in a research project and keep working on the same question. Use what you have read to compare methods, organize evidence, and plan what to investigate next.

<a id="research-project"></a>

### Bring papers into a research project

1. Select the relevant papers in Zotero and open **Jadense → Literature sync (攻玉学术 → 文献同步)** in the plugin.
2. Choose a Jadense favorites folder, decide whether to include PDFs, and upload the selected papers.
3. On the Jadense website, open or create a project, click **Add context (添加上下文)**, select these papers from your personal favorites, and start a conversation in the project.

For example, give the project a specific task:

> Based on the supplied papers, compare the study subjects, methods, and main evidence. Distinguish the authors' conclusions from inferences, list questions that need further literature searches, and draft an outline for a literature review. Clearly identify gaps in the available material.

Uploading is a **one-way operation from Zotero to Jadense**. You choose whether to include PDFs, and metadata and PDF upload results are reported separately. Plugin conversations, notes, and annotations are not automatically synced to the website with the papers. If you only need reading assistance inside Zotero, you can keep using BYOK independently.

[Continue your research in Jadense](https://jadense.cn/) · [Learn about projects and research materials (Chinese)](https://jadense.cn/docs/research-resources)

## FAQ

For endpoint configuration, authentication errors, model selection, scanned PDFs and sponsorship, see the [full FAQ (Chinese)](docs/faq.md).

### Do I need an account? Is it free?

BYOK works without a Jadense account. Donations are optional. Third-party providers set their model prices. Jadense services use account permissions, subscriptions and points.

Restricted Jadense models show **Upgrade required (需升级)** and the required subscription tier. Choose an available model or upgrade your subscription; adding points does not unlock a restricted model. If an older plugin token lacks points permissions, the account card will prompt you to switch to account authorization. Other functions already authorized by that token remain available.

<a id="data-and-credentials"></a>

### Data and credentials

The following describes data handling in the **Zotero plugin**.

| Operation | Where the data goes |
| --- | --- |
| Saving settings, conversations, image attachments, translation history, and analysis history | Your local Zotero profile. API keys and Jadense connection credentials are also stored there; do not share the profile publicly. |
| Cloud OCR | After upload/billing confirmation, relevant PDFs or page images go directly to the selected service. Keys use Zotero’s login manager, with a session-only fallback if persistence is unavailable. |
| BYOK model requests | Directly from the plugin to the selected provider, including the text, paper context, and images needed for the request. The API key authenticates with that provider. |
| Reference recognition, verification, and import | Uncertain fragments may be sent to the selected analysis model; Zotero lookup and Crossref verify DOI and bibliographic information. Exact matches or labeled first-result candidates are imported only after your review and explicit action. |
| Jadense AI features | Jadense receives temporary requests and their required context, authenticated with the plugin connection credential. It also receives the plugin version and feature type for troubleshooting. The server handles processing, billing, and operational records under its own rules. |
| Literature upload | The metadata of papers you explicitly upload, plus local PDFs only when you choose to include them. |
| Plugin updates | Zotero requests the update manifest and installation package from the Jadense website. |

Local history does not mean offline AI. Extractable text from an attached PDF can become model context, and follow-up questions with image context can resend the most recent readable image. Plugin conversations do not create persistent conversations in the Jadense web app. If you have configured a Jadense connection, account cards and other features can still make separate requests to Jadense; BYOK does not disable those requests or automatic updates. See [SECURITY.md (Chinese)](SECURITY.md) for credential handling and security reporting.

### Which versions are supported? What are the reading limits?

The manifest declares compatibility with **Zotero 8.0 through 10.0.\***. Some older screenshots use the local 0.4.4 build on Windows 11 / Zotero 10.0.2; the 0.6.9 Reading mode screenshot uses an isolated Windows 11 / Zotero 10.0.3 profile. All use synthetic data and mocked services. The downloaded [v0.6.10](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.10) draft XPI passed three cold starts, Reading mode, engine storage and BYOK thinking checks, and an in-place upgrade from 0.6.9 on Windows 11 / Zotero 10.0.3. Other platforms, Zotero 8/9, Zotero 10.0.4 and live paid providers were not tested.

Scanned PDFs need OCR before operations that depend on extracted text. Analysis depends on the extractable text and model output; check the results against the paper. If generation is interrupted or some annotations cannot be saved, the plugin attempts to retain the generated notes and reports the outcome. Each message can include one new image. Images that were not saved by older versions cannot be recovered automatically.

<a id="upgrade"></a>

### How do I upgrade from an older version?

In the same Zotero profile, install v0.6.22 over the older release with the same `.cn` plugin ID. This preserves your connection, settings and local history. Existing translations stay available, and manual tokens retain their original permissions and expiry. See the [release notes](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22) for this update’s details.

The one-time 0.6.10 migration set Jadense chat to `qwen-3.8-flash` and preserved BYOK chat and later manual choices.

If your installed version uses `jadense-in-zotero@jadense.com`—including website version 0.3.2—**disable the old Jadense plugin first, then manually install the latest published XPI**. The new ID is `jadense-in-zotero@jadense.cn`. Different IDs do not replace each other through automatic updates; do not enable both at once.

The new version retains the existing preference namespace and history location. Do not delete your Zotero profile. Saved models, routes, and BYOK choices are preserved except for the one-time Jadense chat model switch above. The plugin still reads the [official Jadense update feed](https://jadense.cn/plugins/zotero/jadense-in-zotero/updates.json); a GitHub release does not automatically change that feed. See the [changelog (Chinese and English)](CHANGELOG.md) for version differences.

<a id="support"></a>

## How to support us

Star the project, share it, report issues or contribute. Optional donations help maintain the plugin and documentation.

- Leave your preferred **nickname and message**, with explicit permission to publish them in a future supporter list. Otherwise, we keep your contribution anonymous.
- ☕ [Wechat / Alipay — support this project](support/README.md)

The link opens a separate project support page with payment codes and supporter-list information. Donations do not buy subscriptions, API credits.

## Star History

<a href="https://www.star-history.com/#jadense-ai/jadense-in-zotero&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date&amp;theme=dark">
    <img alt="Jadense in Zotero Star History Chart" src="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date">
  </picture>
</a>

## Contribute and share feedback

Report problems and suggest improvements through [Issues](https://github.com/jadense-ai/jadense-in-zotero/issues). Include your plugin version, Zotero version, operating system, and steps to reproduce, with account details and private materials removed. If the plugin helps your reading, consider starring the project or sharing it with colleagues who use Zotero.

### Independent development and validation

The plugin can be developed independently, without the main application's source code, a database, or an `.env` file. See the [contribution and GitHub release guide (Chinese)](CONTRIBUTING.md#开发与本机验证) for setup, builds, and isolated Zotero checks, and [DESIGN.md](DESIGN.md) for product design.

### Synchronization and releases

The [contribution guide (Chinese)](CONTRIBUTING.md) covers upstream synchronization, PR checks, draft releases, and artifact verification.

## License

Starting with 0.6.22, Jadense client code and documentation use the [Apache License 2.0](LICENSE). It permits commercial use, modification and redistribution subject to its terms. Access to hosted services and use of trademarks are separate.

The three Python PDF translation adapters retain AGPL-3.0-or-later. Dependencies, models and third-party assets retain their own licenses. The [notices](THIRD_PARTY_NOTICES.md) document earlier MIT grants and the non-commercial license carried by v0.4.4 through v0.6.21.
