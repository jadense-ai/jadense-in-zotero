<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">开源的 Zotero 论文阅读、翻译与文献追踪插件</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010-bb2222" alt="Zotero 8 / 9 / 10"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.md"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

**简体中文** · [English](README.en.md)

**新手文档：**[第 1 章：快速入门](docs/quick-start.md) · [第 2 章：如何安装](docs/installation.md) · [详细图文指南](docs/usage-guide.md) · [常见问题](docs/faq.md)

**在 Zotero 里读懂外文论文、核对每一处原文出处、持续跟进最新文献——不用在十几个网页和软件之间来回复制粘贴。**

Jadense in Zotero 是一款免费开源的 Zotero 电脑桌面端插件。无论你是刚开始读英文文献的学生，还是每天需要精读大量论文、紧跟课题进展的科研人员，都可以直接在 Zotero 阅读器里完成翻译、提问、看图、做批注、查引文和追踪新论文。插件完全独立运行，**不需要注册任何专属平台账号**，直接使用内置的免密钥翻译，或填上你自己在任意 AI 平台申请的接口密钥（BYOK）即可使用。

**完整客户端免费开源（Apache-2.0） · 内置 6 种免密钥机器翻译 · 支持自备任意兼容 API 密钥（BYOK） · 聊天与笔记默认保存在本地**

**[下载 v0.6.24 插件安装包 (.xpi)](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24.xpi)** · [下载 Windows x64 完整离线套装 (.zip)](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24-windows-x64-offline.zip) · [功能全览](#features) · [三步快速上手](#quick-start) · [安装前准备](#requirements)

---

<a id="features"></a>

## 它能帮你做什么？（核心功能全览）

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme-feature-overview-dark.svg">
    <img src="docs/images/readme-feature-overview.svg" alt="Jadense in Zotero 核心功能全景图：边读边译、提问求证、提炼整理与发现前沿" width="100%">
  </picture>
</p>

所有的聊天记录、阅读笔记、批注和翻译历史，默认都保存在你自己电脑本地的 Zotero 数据文件夹中：

- **边读边译，不用填密钥也能直接翻**：支持[划词浮窗翻译](docs/usage-guide.md#selection-translation)（保留公式排版并拆解难懂术语）、[PDF 原版面对照翻译](docs/usage-guide.md#pdf-translation-060)（保留双栏图表位置并导出双语 PDF）、[简阅模式](docs/usage-guide.md#simple-reading-069)与[侧栏连续全文翻译](docs/usage-guide.md#full-translation)（中途断网可接着翻）；除了接入 AI 大模型，还内置了 **Bing、Google、Microsoft Edge、Google GTX、MyMemory 与本地 LibreTranslate** 共 [6 种免密钥机器翻译](docs/usage-guide.md#update-0618)。
- **带着问题精读，每处结论都能跳回原文核对**：在阅读器里直接[围绕当前论文连续提问](docs/usage-guide.md#paper-chat)，支持同时关联其他文献或本地 Word / PDF 文件；开启[证据溯源](docs/usage-guide.md#update-0619)后，鼠标悬停角标即可预览论文原句、点击自动翻页并高亮对应段落；看不懂实验图或长公式时，按 `Ctrl+Alt+S`（macOS：`⌘+Alt+S`）[框选图片](docs/usage-guide.md#figures)就能让 AI 结合整篇论文讲清楚。
- **一键整理批注、扫描件、参考文献与杂乱文件夹**：点一下「[解析](docs/usage-guide.md#paper-analysis)」自动生成全文总结笔记，并将重点直接存为 Zotero 自带的高亮批注；普通能选中文字的 PDF 免装任何额外环境，扫描版老文献可一键安装[本机离线 OCR](docs/local-ocr.md) 或连第三方云 OCR；支持自动提取并[核对 DOI 去重导入文末参考文献](docs/usage-guide.md#references)，以及批量预览推荐文件夹的 [AI 文献智能分类](docs/usage-guide.md#unreleased-050)。
- **跨 13 个公开学术数据库追踪课题新论文**：在工作台打开「[发现前沿](docs/usage-guide.md#literature-radar)」，填好研究方向关键词（写中文也会自动翻译成英文检索），即可手动或每天定时扫描 **arXiv、PubMed、Crossref、OpenAlex、Europe PMC、HAL、DataCite、INSPIRE、NASA NTRS、PLOS、DOAJ、bioRxiv、medRxiv**，按相关性打出 0–10 分并生成中文看点，支持连同公开 PDF 一键入库；刚装好插件还没填密钥时，可在「发现前沿 → 更多 → 运行离线演示」直接观看内置的 36 篇真实论文筛选效果。

### 实机界面速览

<p align="center">
  <img src="docs/images/readme-showcase-collage.png" alt="Jadense in Zotero 实机界面组图：划词翻译、发现前沿、框选图表解读与深色模式文献分类" width="100%">
</p>

---

### 数据去向与接入方式：不绑架账号，自己掌握密钥

| 使用方式 | 需要准备什么 | 数据去向与费用说明 |
| --- | --- | --- |
| **免密钥直接使用** | 无需注册任何账号、无需填密钥 | 可直接运行「发现前沿」离线演示，也可直接使用内置的 6 种免密钥机器翻译（翻译时仅将待译文字发给所选翻译服务）；本地 OCR 安装好后，扫描件图片全程在你自己电脑上识别。 |
| **使用自己的 AI 密钥（BYOK，主流推荐）** | 你自己在 DeepSeek、OpenAI、Anthropic、硅基流动、阿里百炼、智谱等任意兼容平台申请的接口地址和 API Key | 提问、翻译或看图时，选中的内容由插件**直接发送给你自己填写的服务商**，费用由该服务商按你的实际用量结算，中间不经过任何第三方中转。「文献分类」与「发现前沿」初筛也可直接填写你自己的 TypeSafe 密钥使用。 |
| **可选配套云端连接** | 默认关闭，普通用户无需配置 | 插件设置中保留了开发者维护的可选云端账号连接入口，仅在你主动授权开启时才会按所点功能通信（详见[使用指南](docs/usage-guide.md#connect)）；平时使用免密钥翻译或自己的 API Key 时忽略即可。 |

**关于完整开源代码（v0.6.22）**：当前完整插件客户端（包含发现前沿、论文解析、各类翻译、同步与本地引擎适配）已全部开放源代码，自有客户端代码采用宽松的 Apache-2.0 开源协议。如果你想从源码自行打包验证，安装 Node 24 与 pnpm 10.19.0 后在仓库根目录依次执行 `pnpm install --frozen-lockfile` 和 `pnpm run build`，再到 Zotero 插件管理器中从文件安装生成的 `release/zotero/v0.6.24/jadense-in-zotero-v0.6.24.xpi` 即可。Windows x64 完整离线套装内附有一份一步步配好截图的 [PDF 离线安装详细教程](<docs/jadense-in-zotero 离线安装详细流程.pdf>)。

<!-- release-summary:start -->
## 最近版本

- [v0.6.24](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24) — 工作台与阅读器共享对话快捷指令，文献解析可按模型容量分块或抽样。旧手工令牌用户升级后需重新授权。
- [v0.6.23](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.23) — 重做入门教学，接入原生 Auto，并支持使用本地缓存重新排版中文 PDF 译文。
- [v0.6.22](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.22) — 完整插件客户端现以源码提供，包含发现前沿、论文解析、翻译、同步和本地引擎适配。Jadense 自有客户端代码采用 Apache-2.0。
- [v0.6.21](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.21) — 更新提示和手动检查提供百度网盘、夸克网盘和 GitHub 下载入口。手动检查失败时仍可打开这些渠道。
- [v0.6.20](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.20) — 支持在浏览器中一次确认完成可选账号授权，并改进 BYOK 提供商和模型配置界面。

[完整版本历史](CHANGELOG.md)
<!-- release-summary:end -->

开发验证环境与兼容性说明见 [v0.6.24 发布页面](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24)。官方发布的安装包包含完整客户端功能，一键完整离线套装目前适用于 Windows x64 电脑。

---

<a id="requirements"></a>

## 先看：依赖、安装方式与功能入口

### 安装前需要准备什么？

- **电脑端 Zotero 软件**：需要先在电脑上安装 [Zotero 桌面版 8.0 至 10.0.\*](https://www.zotero.org/download/)。如果你希望阅读器自动帮你框出论文里的插图，建议使用 Zotero 10.0.1 及以上版本。
- **AI 服务或翻译渠道**：如果只用免密钥机器翻译，装好插件就能直接翻译；如果想用 AI 提问、解析论文或用大模型翻译，在「设置 → BYOK」填入你自己常用的 AI 平台密钥即可（[BYOK 配置方法](docs/usage-guide.md#byok-provider)，无需注册任何额外账号）。
- **需不需要装 Python 或其他组件？**：**绝大多数情况下完全不需要！** 只要你的论文 PDF 能用鼠标正常选中文字，提问、划词翻译、简阅模式、侧栏全文翻译和提取参考文献都是装好即用的。只有下面两个进阶功能需要额外下载独立运行组件（插件里点一下就能自动准备，也不用你自己去装 Python）：
  1. 想识别“扫出来的图片型 PDF” → 按需开启**本机 OCR**（或改用不用装软件的第三方云端 OCR）。
  2. 想保留原论文双栏排版做“左右对照 PDF 翻译” → 按需准备**版面解析引擎**。
- **需要装浏览器插件 Zotero Connector 吗？**：不需要。Zotero Connector 只是帮你从网页往 Zotero 抓论文的工具，装没装它都不影响你在电脑端用本插件读论文。

### 从哪里下载和安装？

| 下载与安装渠道 | 具体操作方法 | 补充说明 |
| --- | --- | --- |
| [GitHub Release 发布页](https://github.com/jadense-ai/jadense-in-zotero/releases/latest) | 下载最新正式版 `.xpi` 文件，打开 Zotero「工具 → 插件 → 右上角齿轮 → 从文件安装插件…」选中它即可 | 当前最新正式版为 [v0.6.24](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24)，附带离线包与 SHA-256 校验值 |
| 国内网盘与内置检查更新 | 已安装用户可在工作台「帮助 → 检查更新」获取百度网盘、夸克网盘与 GitHub 下载入口，或在 Zotero 插件管理器点击「Check for Updates」 | 网盘提取码支持一键复制；若自动检查暂未刷出最新版本，手动下载 `.xpi` 覆盖安装即可 |
| 从开源代码自己打包 | 按[贡献与维护指南](CONTRIBUTING.md#开发与本机验证)在本地运行构建命令并导入生成的 `.xpi` | 适合开发者或希望自行审计构建的用户 |

> **避坑提醒**：Zotero 插件安装文件的后缀一定是 **`.xpi`**。在 GitHub 下载时，请下载附件列表里的 `jadense-in-zotero-v0.6.24.xpi`（网络不好想连离线组件一起下的 Windows 用户可下载 `-windows-x64-offline.zip` 解压），**千万不要把最底下的 `Source code (zip)` 源码包当成插件直接往 Zotero 里装**。如果你电脑上装过非常早期的旧版插件，请先看一眼文末的[升级说明](#upgrade)。

<a id="ocr-installation"></a>

## 扫描件文字识别（OCR）安装说明（按需选装）

再强调一次：**平时读能选中文字的普通 PDF 论文，不用装这个组件。** 只有当你打开的是扫描版老文献、拍照合成的 PDF，或者文字复制出来全是乱码时，才需要用到 OCR（把页面图片里的文字识别出来）。

- **一键自动安装**：在插件工作台打开 **设置 → 外置依赖配置**，点击 **启用本机 OCR**，等状态变成「已就绪」就可以了。如果下载中途断了，点 **继续准备** 会接着之前的进度继续下。首次准备会自动下载独立的运行环境和识别模型，不需要你自己装 Python 或显卡驱动（CUDA），建议电脑留出几个 GB 的剩余硬盘空间。
- **不想占电脑空间？**：你也可以不在本地装组件，直接去 **设置 → OCR配置** 选择硅基流动、MinerU、智谱 GLM-OCR、阿里百炼等第三方云端 OCR 服务，填上对应平台的密钥即可。

如果自动下载遇到困难，可以查阅**[本机 OCR 详细安装与排障指南](docs/local-ocr.md)**，里面有 [Windows](docs/local-ocr.md#windows)、[Linux](docs/local-ocr.md#linux)、[macOS](docs/local-ocr.md#macos) 的分步手动安装方法，以及[模型检查](docs/local-ocr.md#models)和[损坏修复步骤](docs/local-ocr.md#repair)。

<a id="pdf-engine-installation"></a>

## PDF 对照翻译排版引擎安装说明（按需选装）

这个组件**只在使用「PDF 对照与原位翻译」（保留原论文排版生成双语 PDF）时才需要**，和上面的 OCR 互不影响，不装它也完全不影响划词翻译、简阅模式、侧栏全文翻译和论文提问。

1. **在线自动准备**：打开 **设置 → 外置依赖配置 → 版面解析引擎 → 准备 PDF 翻译引擎**，插件会自动帮你下载配置好所需环境（Windows 64 位电脑会优先下载打包好的完整引擎包）。
2. **离线包直接导入（国内网络或校园网最推荐）**：如果在线下载慢或者老是断，Windows 64 位用户可以直接去 [v0.6.24 发布页](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.24)（或通过更新弹窗里的百度/夸克网盘）下载同版本的完整离线包，再回到这个页面点击 **导入离线包** 即可，不需要管理员权限，也不用预装任何编程环境。
3. **脚本手动准备**：进阶用户也可以使用[仓库内置安装脚本](content/pdf-translation/)手动安装依赖，完成后点 **检测已安装引擎**（这种方式依然需要联网下载依赖包）。

更多系统兼容说明与报错排查，请参考 [PDF 版面引擎安装指南](docs/pdf-engine.md)。

### 国内网络、校园网或单位电脑安装小贴士

- **Windows 电脑网络不稳时，直接用「完整离线套装」最省心**：下载 [v0.6.24 Windows x64 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24-windows-x64-offline.zip)（压缩包里自带图文版 PDF 教程），解压后先安装里面的 `.xpi` 插件，再在「外置依赖配置」里把附带的 PDF 引擎包和 OCR 引擎包分别点「导入离线包」导进去就大功告成了（也可以只单独下载约 433 MiB 的 PDF 引擎包）。全程不需要管理员权限，完整套装建议预留约 6 GiB 硬盘空间。注意离线包要和当前插件版本配套，不要拿以前旧版本的同名压缩包混装。
- **为什么我浏览器能打开网页、AI 也能聊天，在线安装引擎却失败？**：因为在线安装器需要从后台直接下载 GitHub 发布附件（以及 Python 和模型文件）。很多浏览器代理扩展只管浏览器自己，不会替后台的 Windows PowerShell 安装程序走代理。如果你需要在线安装，请确保开启了系统级 HTTP 代理（手动在命令行安装时的设置方法见[代理配置步骤](docs/pdf-engine.md#network-environment)，改完环境变量后需要彻底关掉并重新打开 Zotero 才会生效）。
- **看到报错 `install.ps1:41 Invoke-WebRequest 无法连接到远程服务器` 怎么办？**：这只是说明在线下载安装小工具时连不上服务器，并不是你的翻译模型填错了。直接换成上面的「导入离线包」方式就能绕开这个问题。
- **单位或实验室受管控的电脑**：插件默认只在你自己的个人账户目录下安装组件，不需要右键“以管理员身份运行”。如果单位电脑装了严格的安全管控软件（如组策略、AppLocker 或杀毒拦截）禁止运行 PowerShell 脚本或写入 Zotero 文件夹，请找单位 IT 管理员为当前账户放行该目录即可，不要关闭系统防火墙或安全校验。目前完整离线套装仅提供 Windows x64 版本，macOS、Linux 与 Windows ARM64 暂未提供离线大包。

---

## 目录

- [核心功能全览](#features)
- [先看：依赖、安装方式与功能入口](#requirements)
- [扫描件文字识别（OCR）安装说明](#ocr-installation)
- [PDF 对照翻译排版引擎安装说明](#pdf-engine-installation)
- [三步快速上手](#quick-start)
  - [1. 安装插件并打开工作台](#安装)
  - [2. 配置你自己的 AI 密钥（BYOK）](#ai-connection)
  - [3. 开始读第一篇论文](#first-reading)
    - [划词翻译、提问与解析](#first-reading)
    - [对照翻译、查引文与看图表](#more-reading)
  - [4. 调整界面语言、深浅色与字号](#显示语言与主题)
- [阅读与解析：重点功能详解](#阅读与解析)
- [Zotero 新手入门](docs/zotero-guide.md) · [完整图文使用指南](docs/usage-guide.md)
- [常见问题解答](#常见问题)
  - [必须注册账号吗？是否免费？](#必须注册吗是否免费) · [隐私、数据与密钥安全](#数据与凭据)
  - [支持哪些版本？有哪些注意事项？](#支持哪些版本有哪些阅读限制) · [旧版本怎么升级？](#upgrade)
- [支持与赞赏](#support) · [微信 / 支付宝赞助页](support/README.md)
- [问题反馈与开源贡献](#参与和反馈) · [发行包校验说明](CONTRIBUTING.md#核对发行制品)
- [开源许可证](#许可证)

---

<a id="quick-start"></a>

## 如何使用本插件

第一次用不用把所有设置都研究透，跟着下面 **「装好插件 → 配好自己的 AI 密钥（或直接用免密钥翻译） → 打开一篇 PDF 试一下」** 三步走，几分钟就能上手。更细的每一步截图都在[完整图文使用指南](docs/usage-guide.md)里；如果你连 Zotero 本身也是第一次用，可以先看 [Zotero 新手入门](docs/zotero-guide.md)。

<a id="安装"></a>

### 1. 安装与打开工作台

1. 下载最新的 [v0.6.24 XPI 插件安装包](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.24/jadense-in-zotero-v0.6.24.xpi)（以前装过老版本的同学请留意文末[升级说明](#upgrade)）。
2. 打开电脑上的 Zotero，点击顶部菜单「工具 → 插件」，再点窗口右上角的小齿轮图标，选择「从文件安装插件…」，找到刚才下载的 `.xpi` 文件装进去。
3. 从顶部菜单「工具 → Jadense」或点击 PDF 阅读器右上角的插件图标即可打开工作台。你也可以点「帮助 → 入门教学」，跟着内置的四步互动引导走一遍。

<a id="ai-connection"></a>
<a id="使用-byok"></a>

### 2. 配置你自己的 AI 密钥（BYOK）

如果你想用 AI 提问、做全文解析、看实验图表或者用大模型翻译，只需要填上你在任意兼容 AI 平台（如 DeepSeek、硅基流动、阿里百炼、智谱、OpenAI、Anthropic、OpenRouter 等）申请的 API 密钥即可，**不需要注册任何额外账号**：

> **给非计算机专业同学的定心丸：什么是 API Key？不懂编程也能填吗？**  
> 完全不用懂编程！你可以把 **API** 想象成“Zotero 和 AI 大模型之间的专用电话线”，而 **API Key（密钥）** 就是你在模型平台办的一张“按量计费卡号”。在模型平台后台复制好「接口地址（Base URL）」、「密钥（API Key）」和「模型名称（Model ID）」这三样东西，粘贴到插件设置里保存就能用了。注意：**API Key 不是你登录聊天网页的账号密码**，另外千万不要把自己的密钥截图发到公开群聊里。

1. 点击工作台左下角的齿轮打开「设置 → BYOK」，新增一个提供商（Provider），按服务商文档选择接口协议（绝大多数平台选 `OpenAI Chat Completions`，此外也支持 `OpenAI Responses` 和 `Anthropic Messages`），填好 `Base URL` 和 `API Key`。
2. 在这个提供商下面点「添加模型」，填上准确的模型 ID（即平台文档里写的模型代号），按需设好最大输出长度，点一下「连接测试」确认能通。
3. 去「设置 → 功能配置」，把对话模型选成你刚添加的模型。默认开启了「自动跟随当前对话模型」，意思是翻译、解析和看图都会自动用它；如果你想省钱高效（比如日常翻译用便宜飞快的小模型，深度提问用最强的大模型），把这个开关关掉，就能给每个功能单独挑模型了（图片解读需要挑本身支持看图的视觉模型）。

![在 BYOK 中配置提供商、协议、API 基础地址与密钥](docs/images/guide-byok-provider.png)

*上图中的网址和密钥只是演示填写位置的假例子，请替换成你自己服务商提供的真实地址和密钥。[查看添加模型与分配功能的图文步骤](docs/usage-guide.md#byok-model)*

如果提问时遇到网络抖动、不确定刚才那次回复有没有生成完，可以点「恢复结果」取回已经生成好的内容；平时点开历史记录查看旧对话或旧译文，绝对不会在后台自动重发请求扣你的钱。

<a id="连接攻玉"></a>

*注：如果你在设置菜单或顶栏看到默认关闭的可选云端账号连接入口，那是开发者为自有云端环境预留的可选集成项，不开启完全不影响插件全部阅读功能；详细说明可按需参考[使用指南](docs/usage-guide.md#connect)。*

<a id="first-reading"></a>

### 3. 完成第一次阅读

#### 3.1 先试一下划词翻译和论文提问

在 Zotero 里随便打开一篇能用鼠标选中文字的英文论文 PDF，拖选两三句正文，点弹出条上的「智能翻译」（或按快捷键 `Ctrl+Alt+T` / `⌘+Alt+T`）看看译文。接着点击阅读器上方的「提问」按钮，把下面这句话发给它试试：

> 请用通俗易懂的话告诉我这篇论文要解决什么核心问题，并指出我接下来精读时最该重点核对哪几处方法设计和实验结果。

觉得这篇论文值得细读时，再点一下顶栏的「解析」，让它帮你生成全文总结、详细笔记和原文旁的高亮批注。

<a id="more-reading"></a>

#### 3.2 熟悉之后，试试这些进阶功能

- **[PDF 对照翻译](docs/usage-guide.md#pdf-translation-060)与[简阅模式](docs/usage-guide.md#simple-reading-069)**：保留原论文排版左右对照读译文，或者在右侧清爽的网页排版里读译文。
- **[侧栏全文翻译](docs/usage-guide.md#full-translation)**：在侧边栏一气呵成读完整篇译文，切到「定位模式」点哪段就跳回 PDF 哪段。
- **[核验并导入参考文献](docs/usage-guide.md#references)**：从解析结果里查看文末引文，自动核对 DOI 后把想追读的文献一键收进 Zotero。
- **[框选图片解读](docs/usage-guide.md#figures)与[发现前沿](docs/usage-guide.md#literature-radar)**：框住看不懂的实验图表让 AI 结合正文讲解，或者设好课题关键词每天自动筛新论文。

<a id="显示语言与主题"></a>

### 4. 设置显示语言与主题

打开「设置 → 常规」（或者从 Zotero 系统自带的插件设置进入，两边是互通的），可以把界面调成最顺眼的样子：

- **界面语言**：支持「跟随 Zotero」（默认，中文版 Zotero 自动显示简体中文，其他语言显示英文）、「简体中文」或「English」。改完界面语言保存后，**重启一次 Zotero 就会生效**；改界面语言不会影响你的论文翻译目标语言或历史记录。
- **深浅色主题**：支持跟随 Zotero、浅色模式或深色模式，点选后所有打开的插件窗口立刻变色（侧边栏底部也有一键切换明暗的小按钮），正在生成的回答和没发出去的草稿都不会丢。
- **字号大小与浮窗外观**：插件整体字号可在 12px–24px 之间调整；划词翻译的小浮窗可以按住标题栏随便拖动、拉边角改大小，点浮窗左下角的「外观」还能单独调译文字号（80%–200%）、切换毛玻璃效果和背景透明度。

---

## 阅读与解析

### [先把一篇论文的重点留在原文旁](docs/usage-guide.md#paper-analysis)

点一下阅读器工具栏上的「解析」，插件不仅会整理出整篇论文的要点总结和详细笔记，还会把重要论据直接标成 **Zotero 原生高亮批注**挂在对应段落旁边。你点一下批注就能回到原文核对上下文，也可以像自己平时做的批注一样编辑、筛选或连同 PDF 导出，完全不会覆盖你手写的批注。如果个别总结性内容没法精确对应到某一句原文，也会完整保存在解析笔记里供你查看。支持在多个历史解析版本间切换，未完成的任务随时可以继续。

### [带着问题读，每句关键结论都能跳回原文验证](docs/usage-guide.md#paper-chat)

点击「提问」即可围绕当前论文展开对话，也可以把文库里的其他条目、选中的段落或本地文档一起拖进来问：“作者为什么要这样设计对照组？”“这个结论成立需要什么前提条件？”。打开输入框下方的**证据溯源**开关后，AI 回答里的依据会带上数字角标——鼠标悬停就能看论文原话，点击角标直接翻到 PDF 那一页并高亮对应句子。所有聊天记录都存在你电脑本地，隔几天回来还能接着往下问。

### [遇到难懂的句子，划一下就地看译文](docs/usage-guide.md#selection-translation)

选中正文后点击弹出菜单里的「智能翻译」，或直接按快捷键 `Ctrl+Alt+T`（macOS：`⌘+Alt+T`），就能在浮窗里对照看原文、译文、公式和重点词汇解释。支持 32 种语言互译，单篇论文选过的语言方向会自动记住；你可以自由选择用大模型翻，还是用内置的 6 种免密钥机器翻译秒出结果。

### [保留原论文排版的 PDF 对照与双语导出](docs/usage-guide.md#pdf-translation-060)

从阅读器操作菜单进入「对照翻译」，论文原有的双栏结构、插图和公式排版都会保留下来。你可以左右并排对照着读、切成整页译文读，或者把译文窗口单独放到外接显示器上双屏对照读；支持双边同步滚动和 25%–500% 自由缩放，读完还能一键另存为「纯译文 PDF」或「原文+译文双语对照 PDF」（原论文附件完好不动）。

默认采用更省时省钱的「精简」模式（只翻译正文、图表说明和学术脚注，保留期刊出版抬头和文末长长的参考文献原文），需要全翻时也可以切为「完整」模式。译文翻好一页就立刻显示一页；万一中途遇到网络中断或接口限流，前面翻好的页面照样能看能导出，之后点「补译未完成部分」只会接着翻剩下的内容，绝不浪费前面花掉的额度。遇到特别复杂的公式和跨页大表格时，建议顺眼对照一下左边的原文。（注：只有使用这项原版面 PDF 翻译时，才需要提前装好前文提到的「版面解析引擎」。）

### [清爽不挤眼的简阅模式](docs/usage-guide.md#simple-reading-069)

在阅读器顶部点开「简阅模式」后，左边依然是可以随时画线批注的原版 PDF，右边则会把论文正文提取成排版舒展、字号可调（80%–200%）的清爽阅读视图（需要你当前安装的 Zotero 阅读器支持结构提取）。想看中文时点一下翻译，只有右边会变成译文，左边原 PDF 不受任何影响，同样支持断点接着补译和本地历史回看。

### [在侧边栏一气呵成通读全文译文](docs/usage-guide.md#full-translation)

在阅读操作中选择「全文翻译」，侧边栏会把整篇论文连成一篇带章节目录的连续文档，字号、行距都可以单独调，下次打开还会自动回到上次读到的位置。「阅读模式」让你安安静静往下看，「定位模式」下点哪一段译文，左边 PDF 就跟着跳到哪一段原文。阅读时把侧边栏收起来也不会打断后台翻译，关掉软件下次重开也能在翻译历史里手动接着翻。

### [顺着文末参考文献，把值得追读的论文收进文库](docs/usage-guide.md#references)

做完论文解析后，点进工作台「文献解析 → 论文详情 → 参考文献」，就能看到从文章末尾提取出来的全部引文。插件会自动帮你通过 Zotero 与 Crossref 核对标题、作者和 DOI 号（如果没有找到百分之百吻合的记录，会把最接近的第一条标上「已选首条」提醒你重点看一眼），也支持你手动修改识别偏了的引文再重新核验。勾选确认后即可一键导入指定文件夹，自动按 DOI 过滤掉文库里已有的重复条目（导入的是规范题录信息和原文链接，不会后台自动批量下 PDF）。

### [看懂复杂的实验图表与公式](docs/usage-guide.md#figures)

点击阅读器自动框出来的插图（需 Zotero 10.0.1+），或者按 `Ctrl+Alt+S`（macOS：`⌘+Alt+S`，快捷键可在设置里改）手动框选任意一块图表或公式，就能选择开启新对话或加进当前对话里追问；你也可以直接往聊天框里粘贴截图或拖入 PNG / JPEG 图片。围绕图表新建对话时，插件会自动把这篇论文的正文背景带上——如果整篇论文太长、超过了模型的输入容量，默认只会聪明地挑出跟你的问题最相关的原文片段发过去，不会白白消耗大量额度去概括整本书。

> **找不到按钮时看这里**：当你的 Zotero 阅读器窗口拉得比较窄时，顶栏会优先保留「对照翻译」图标，把简阅、提问、解析、引用等按钮整齐收进旁边的「•••」菜单里；点插件图标则能直接打开工作台。另外，如果你收起了 Zotero 自带的右侧边栏，插件侧栏也会跟着收起，需要时再点一下任意阅读按钮就会重新展开。

---

## 常见问题

更多关于接口地址怎么填、连接报错怎么查、扫描件怎么处理、能不能商用等细节，欢迎随时翻阅[完整常见问题解答（FAQ）](docs/faq.md)。

### 必须注册吗？是否免费？

**完全不需要注册账号！插件本身免费下载、开源使用，没有任何强制捆绑，赞赏也纯属自愿。**

- 使用内置的 6 种免密钥机器翻译，或者体验「发现前沿」离线演示，完全免费，装好就能用。
- 使用你自己的第三方 API Key（BYOK）时，插件直连你所填的那家 AI 平台（如 DeepSeek、硅基流动、百炼、OpenAI 等），模型调用费由对方平台按你的实际用量结算，本开源项目不收取任何中间差价。

### 数据与凭据

我们非常看重你的文献隐私与密钥安全。下面用大白话把每一步操作的数据去向说清楚：

| 你在插件里做的操作 | 你的数据和文件去哪儿了？ |
| --- | --- |
| 保存设置、聊天记录、截图附件、翻译历史和解析笔记 | **全部保存在你自己电脑本地**的 Zotero 用户数据文件夹（Zotero profile）里；你填的 API Key 也存在这里，所以请注意不要把整个 Zotero profile 文件夹打包发给别人。 |
| 使用本机离线 OCR / 第三方云端 OCR | 选择**本机 OCR** 时，扫描件识别全程在你自己的电脑上完成；只有你主动改选第三方云 OCR 并确认上传提示后，才会把待识别的 PDF 或页面图片直接发给那家云 OCR 服务。 |
| 使用自己的 API Key（BYOK）提问或翻译 | 插件会把当前问题、需要的论文片段或图片**直接发给你填写的那家 AI 服务商**，用你的 API Key 验证身份，不经过任何额外服务器中转。 |
| 提取、核对并导入文末参考文献 | 默认通过 Zotero 本地检索与公开的 Crossref 数据库核对 DOI 和论文信息（只有你手动打开了批量 AI 识别开关，认不清的引文才会发给你的解析模型）；核对完由你亲自勾选后写入本地文库。 |
| 检索「发现前沿」最新论文 | 按你选定的公开学术数据库（如 arXiv、PubMed、Crossref 等）发送匿名 HTTPS 检索词，不附带个人身份信息。 |
| 可选云端功能与检查插件更新 | 仅当你主动在设置中授权了可选云端账号或手动同步文献时，才会向对应服务端发送所选请求；插件检查更新时仅读取公开的最新版本号清单。 |

也请留意：「聊天记录保存在电脑本地」不等于「在线 AI 大模型断网也能算」——只要你使用的是在线 AI 模型或在线翻译服务，提问关联的论文文字和追问涉及的图片，肯定需要通过网络发给对应的服务商才能生成回答。关于密钥保护与安全问题反馈方式，详见 [SECURITY.md](SECURITY.md)。

### 支持哪些版本？有哪些阅读限制？

- **支持的 Zotero 版本**：兼容电脑桌面端 **Zotero 8.0 至 10.0.\***。当前 `v0.6.22` 正式版已在 Windows 11（64 位，Zotero 10.0.8）隔离测试环境中完成了冷启动、离线演示、旧版覆盖升级及两个本地引擎的离线包导入验证（文档里部分早期操作截图拍自 10.0.2 / 10.0.3 测试环境，使用的是合成示例论文）；macOS、Linux 以及 Zotero 8 / 9 未在每次发版时逐台真机回归，具体体验以你的系统与所连 AI 服务商状态为准。
- **使用时的客观限制**：扫描版 PDF 必须先启用 OCR 认出文字，才能做全文翻译、文献解析或提取参考文献。AI 生成的总结、译文和批注受限于原 PDF 文字提取质量与大模型自身能力，**论文里的核心数据、数学公式和关键结论，请一定结合原 PDF 核对后再写入你自己的论文或报告中**。目前单条聊天消息每次最多新附带一张图片。

<a id="upgrade"></a>

### 从旧版怎样升级？

- **绝大多数用户（直接覆盖安装即可）**：如果你之前装的是 `0.4.x`、`0.5.x` 或 `0.6.x` 版本（插件 ID 为 `jadense-in-zotero@jadense.cn`），直接在原来的 Zotero 里「从文件安装插件…」导入最新的 `v0.6.24` `.xpi` 文件即可自动覆盖升级。你之前配好的 BYOK 密钥、装好的本地引擎以及所有聊天、笔记和翻译历史都会原封不动保留下来，以前翻好的文章也不会重新扣费再翻一遍。
- **极早期版本用户（`0.3.2` 等旧身份版本）**：非常早期的版本使用的是旧身份 `jadense-in-zotero@jadense.com`，Zotero 不会拿新插件自动覆盖它。如果你在插件列表里看到两个同名插件，请**先把旧版插件禁用或移除，再安装最新正式版 `.xpi`**，千万不要两个同时开着，也不要去删你电脑上的 Zotero 数据文件夹。

每个版本具体改了什么，可以随时查看 [完整更新日志（CHANGELOG.md）](CHANGELOG.md)。

---

<a id="support"></a>

## 如何支持我们

如果这款开源插件让你读论文轻松了一点，欢迎在页面右上角点一颗 **Star ⭐**，或者把它分享给身边同样在用 Zotero 写论文、做研究的同学、师弟师妹和同事——你的每一次推荐对独立开源维护都是莫大的鼓励。

如果你愿意请开发者喝杯咖啡，也欢迎自愿赞赏支持项目的持续维护：

- 赞赏备注里可以写下你希望出现在未来感谢名单里的**昵称与寄语**；如果同意公开展示，请顺手注明「同意公开」，没注明的我们一律默认匿名保护。
- ☕ **[点此打开微信 / 支付宝赞赏页](support/README.md)**（赞赏纯属自愿心意，不是使用门槛，也不兑换任何付费服务或额度）。

## Star 增长趋势

<a href="https://www.star-history.com/#jadense-ai/jadense-in-zotero&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date&amp;theme=dark">
    <img alt="Jadense in Zotero Star 增长趋势图" src="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date">
  </picture>
</a>

## 参与和反馈

用的时候遇到任何卡壳的地方，或者有想要的新功能，都欢迎在 [GitHub Issues](https://github.com/jadense-ai/jadense-in-zotero/issues) 里告诉我们。提问题时建议写上你的插件版本号、Zotero 版本号、电脑系统（Windows / macOS / Linux）以及是怎么点出来的；你也可以在工作台「帮助 → 错误诊断」里复制脱敏后的报错记录贴上来（发出来之前记得检查一眼，把你自己的 API 密钥和未发表的论文隐私内容删掉）。

### 独立开发与代码贡献

本项目完全独立，不需要任何外部闭源后端、数据库或私有配置文件，克隆下来就能独立运行测试和打包构建。开发环境搭建、本地隔离验证及正式发行包校验流程详见[贡献与维护指南](CONTRIBUTING.md#开发与本机验证)，界面设计规范详见 [DESIGN.md](DESIGN.md)。

## 许可证

从 `v0.6.22` 版本起，本项目自有的客户端代码与文档采用宽松的 [Apache-2.0](LICENSE) 开源许可证，允许个人与机构免费使用、商业使用、修改和再分发（再分发时请按许可证要求保留原有版权与声明文件）；品牌商标与可选外部在线服务独立管理。

PDF 排版翻译目录下的三个 Python 适配脚本沿用原上游的 `AGPL-3.0-or-later` 许可；其余第三方开源库、模型与图标素材均遵循各自原有的开源许可。早期 MIT 授权组件及 `v0.4.4` 至 `v0.6.21` 期间的历史许可记录详见[第三方与历史许可声明](THIRD_PARTY_NOTICES.md)。
