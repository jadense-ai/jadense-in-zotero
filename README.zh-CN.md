<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">开源的 Zotero 桌面端论文翻译、AI 精读与文献追踪插件</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010%20%7C%2011-bb2222" alt="Zotero 8 / 9 / 10 / 11"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.md#byok-provider"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi"><strong>下载 v2.1.0 插件 (.xpi)</strong></a> ·
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip">Windows x64 完整离线套装 (.zip)</a> ·
  <a href="docs/quick-start.md">快速入门</a> ·
  <a href="docs/installation.md">安装指南</a> ·
  <a href="docs/usage-guide.md">完整图文手册</a> ·
  <a href="docs/faq.md">常见问题</a>
</p>

[繁體中文入門](docs/quick-start.zh-TW.md) · [36 秒英文演示](docs/media/zotero-tour.en.mp4) · [隐私与数据使用](docs/privacy.md) · [参与贡献](CONTRIBUTING.md)

**v2.1.0 支持 Zotero 11 和本地 MCP** · [连接桌面客户端](docs/local-mcp.md) · [语义模型和离线安装](docs/mcp-semantic.md) · [验证记录](docs/mcp-acceptance.md)

> **v2.0.0** 现在可以用中文操作、用英语提问，让 AI 用日语回答，同时把论文翻译成韩语。[设置三种语言偏好](#显示语言与主题)

Jadense in Zotero 是运行在 **Zotero 电脑桌面版（8.0–11.\*）** 内的开源科研阅读插件，提供多模式 PDF 翻译、带原文溯源的 AI 问答、结构化文献解析与原生批注、扫描件 OCR、参考文献核验导入、AI 文献分类及 13 个公开学术源的前沿文献追踪。

- **独立可用，不强制注册账号**：内置 6 种免密钥机器翻译，并支持接入任意兼容 OpenAI / Anthropic 协议的自备 API Key（BYOK）。
- **本地优先**：对话历史、解析笔记、翻译记录与凭据默认保存在本机 Zotero profile 目录。
- **完整客户端开源**：自有客户端代码与文档采用 Apache-2.0 协议，可在本地独立构建与验证。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme-feature-overview-dark.svg">
    <img src="docs/images/readme-feature-overview.svg" alt="Jadense in Zotero 核心功能全景：01 翻译与阅读、02 精读与求证、03 解析与整理、04 发现前沿" width="100%">
  </picture>
</p>

---

## 目录

- [核心功能介绍](#features)
  - [四大能力模块](#feature-modules)
  - [翻译与阅读模式选型](#translation-modes)
- [前置准备（安装与使用前必读）](#prerequisites)
  - [1. 基础运行环境](#requirements)
  - [2. 按功能查前置条件（速查表）](#feature-prerequisites)
  - [3. 接入方式与数据去向](#数据与凭据)
- [安装指南](#installation)
  - [1. 选择并下载安装包](#download-channels)
  - [2. 安装 `.xpi` 并确认入口](#install-xpi)
  - [3. 按需安装本地引擎（PDF 版面引擎 / 本机 OCR）](#local-engines)
- [功能使用攻略](#quick-start)
  - [路线 A：零密钥快速起步](#keyless-start)
  - [路线 B：配置自己的 AI 模型（BYOK）](#ai-connection)
  - [分场景使用攻略](#usage-playbook)
  - [界面语言、主题、字号与快捷键](#显示语言与主题)
- [最近版本](#recent-releases)
- [升级、兼容性与常见问题](#常见问题)
- [社区反馈、开发与支持](#参与和反馈)
- [许可证](#许可证)

---

<a id="features"></a>

## 核心功能介绍

<a id="feature-modules"></a>

### 四大能力模块

1. **多模式阅读与翻译**
   - **[划词浮窗翻译](docs/usage-guide.md#selection-translation)**：支持 32 种语言互译，保留公式渲染并解释关键术语，按文献记忆语言方向；可选开启本机选文公式 OCR 增强。
   - **[PDF 大纲翻译与编辑](docs/usage-guide.md#outline-translation)**：自动或手动翻译 Zotero 原生 PDF 目录大纲，支持手动编辑译文与切回原文；阅读器 Jadense 菜单还可编辑标题、页码、层级和顺序，保存副本或写回原 PDF。
   - **[简阅模式](docs/usage-guide.md#simple-reading-069)**：左侧保留可批注的原版 PDF，右侧展示提取后的流式正文 HTML，支持按需译文、字号缩放与断点补译。
   - **[PDF 原版面对照翻译](docs/usage-guide.md#pdf-translation-060)**：保留双栏版式、插图与公式，支持并排/整页/多屏对照、同步滚动、精简或完整模式、断点补译、中文译文局部重新排版，以及导出译文 PDF / 双语对照 PDF。
   - 内置 **Bing、Google、Microsoft Edge、Google GTX、MyMemory 与本机 LibreTranslate** 共 [6 种免密钥翻译接口](docs/usage-guide.md#update-0618)，也可接入 AI 模型翻译。

2. **AI 精读、原文溯源与图表解读**
   - **[论文问答](docs/usage-guide.md#paper-chat)**：围绕当前论文提问，可同时关联文库内其他条目或本地 PDF / DOCX / Markdown 等文件。发送时只登记来源，模型按需在本机检索和读取相关页或页图。
   - **[证据溯源](docs/usage-guide.md#update-0619)**：按需开启后，回复附带行内数字角标，悬停预览原句，点击自动跳页并高亮 PDF 对应段落。
   - **[图表与公式解读](docs/usage-guide.md#figures)**：点击自动识别插图（需 Zotero 10.0.1+）或按快捷键框选区域，结合论文正文背景提问。
   - **[快捷指令与本地对话管理](docs/usage-guide.md#update-070)**：工作台与阅读器共享提示词快捷指令（支持自定义、排序、复制与批量删除）；对话存储在本地 SQLite 数据库，支持搜索标题与消息正文、跳转到命中消息、置顶、归档与还原。

3. **文献解析、OCR 与文库整理**
   - **[文献解析与原生批注](docs/usage-guide.md#paper-analysis)**：生成全文总结、结构化笔记，并将可定位要点写入 Zotero 原生高亮批注（不覆盖手写批注）；默认按模型容量全文分块汇总，也可选「抽样截断」控制用量，批注建议数可配置（默认 30）。
   - **[参考文献核验与导入](docs/usage-guide.md#references)**：从解析结果提取文末引文，通过 Zotero 与 Crossref 核对 DOI，支持编辑重验与按 DOI 去重导入元数据。
   - **[扫描件 OCR](docs/local-ocr.md)**：普通可选中文字的 PDF 无需 OCR；扫描件可按需启用本机离线 OCR，或配置第三方云端 OCR（硅基流动、MinerU、智谱 GLM-OCR、阿里百炼、OpenAI 兼容接口）。
   - **[AI 文献智能分类](docs/usage-guide.md#unreleased-050)**：右键选中文献生成候选目录推荐预览，确认后再应用，支持一键撤销。
   - **[文献条目检查与整理](docs/usage-guide.md#item-management)**：检查选区和收藏夹的字段问题，查询 DOI 与书目候选，预览后补全字段并按批撤销；还可检查疑重、匹配附件、使用导出转换器、维护引文键和持续导出。

4. **发现前沿（13 个公开学术源）**
   - **[前沿追踪](docs/usage-guide.md#literature-radar)**：按研究关键词和检索模式（并集/交集）手动或每日定时扫描 **arXiv、PubMed、Crossref、OpenAlex、Europe PMC、HAL、DataCite、INSPIRE、NASA NTRS、PLOS、DOAJ、bioRxiv、medRxiv**。
   - 自动按相关性打分筛选、可选生成结构化 AI 评价，支持将入选论文及可用公开 PDF 一键收藏进指定 Zotero 分类；提供零配置的 **36 篇离线演示**。

<a id="translation-modes"></a>

### 翻译与阅读模式选型

| 模式 | 适用场景 | 是否需要版面解析引擎 | 是否支持免密钥翻译 | 补充说明 |
| --- | --- | --- | --- | --- |
| **划词翻译** | 精读时快速查看单句/段落译文 | 不需要 | 支持 | 浮窗支持拖动、独立字号（80%–200%）与透明度调节 |
| **PDF 大纲翻译** | 快速浏览外文论文目录结构 | 不需要 | 支持 | 沿用选文翻译所配置的服务，默认导入新 PDF 时自动触发 |
| **简阅模式** | 连续流式阅读，不想安装额外引擎 | 不需要 | 支持 | 依赖 Zotero 阅读器正文结构提取；沿用对照翻译的服务配置 |
| **PDF 对照翻译** | 保留双栏图表原版式阅读、导出双语 PDF | **需要** | 支持 | 支持精简/完整范围、断点补译、中文译文缓存重新排版 |

> 旧版侧栏「全文 Markdown 提取」入口已停用；历史已保存的 Markdown 与旧版侧栏全文译文仍可在阅读器侧栏和工作台只读查看或复制，新任务请使用**对照翻译**或**简阅模式**。

### 界面实机预览

<p align="center">
  <img src="docs/images/readme-showcase-collage.png" alt="Jadense in Zotero 实机界面组图：划词翻译、发现前沿、框选图表解读与深色模式文献分类" width="100%">
</p>

---

<a id="prerequisites"></a>
<a id="requirements"></a>

## 前置准备（安装与使用前必读）

安装前不需要一次性配齐所有组件。先确认基础环境，再按自己要用到的功能对照下表准备即可。

### 1. 基础运行环境

- **Zotero 版本**：v2.1.0 支持电脑桌面端 **[Zotero 8.0 至 11.\*](https://www.zotero.org/download/)**。PDF 插图自动识别框需要 **Zotero 10.0.1+**，低版本仍可手动框选截图。
- **Zotero Connector**：**不需要**提前安装。Connector 是浏览器抓文献扩展，与本插件相互独立。
- **Python / CUDA**：**不需要用户自行安装**。普通文字型 PDF 的翻译、问答、简阅和解析不依赖 Python；仅需本机 OCR 或 PDF 对照翻译时，由插件自动准备独立运行环境或导入官方离线包。
- **硬盘空间**：仅安装 `.xpi` 仅需数 MB；若在 Windows x64 使用完整离线套装（含 PDF 引擎与本机 OCR 引擎），建议预留约 **6 GiB** 可用空间（单独导入 PDF 引擎约 3 GiB）。

<a id="feature-prerequisites"></a>

### 2. 按功能查前置条件（速查表）

| 你想使用的功能 | 需要准备什么 | 是否需要账号 / 付费 |
| --- | --- | --- |
| **发现前沿（离线演示）** | 仅安装 `.xpi` | 免费，无需任何密钥或网络 |
| **免密钥翻译**（划词 / 大纲 / 简阅） | 安装 `.xpi`，并在「设置 → 功能配置」将**翻译方式**从默认的 `AI 生成` 切为 **`翻译接口`** | 免费，无需 API Key（本机 LibreTranslate 需先在 `127.0.0.1:5000` 启动） |
| **AI 论文问答 / 文献解析 / AI 翻译 / 图表解读** | 配置 **BYOK**，或连接 ChatGPT 订阅、攻玉账号 | 模型用量按所选服务的规则计算。图表解读需选择支持图像输入的模型 |
| **文献条目检查 / 疑重 / 附件匹配 / 引文键** | 无需账号或模型；联网元数据查询需确认 | 本地检查不写入；联网查询只发送已确认的 DOI、题名等信息，写入与撤销由 Zotero 原生字段完成 |
| **PDF 原版面对照翻译** | 在上述翻译渠道（免密钥接口或 AI 模型）之外，额外准备 **PDF 版面解析引擎** | 引擎本地免费运行；AI 翻译费用按所选模型计费 |
| **扫描版 PDF 识别（OCR）** | 准备**本机 OCR 引擎**，或在「OCR配置」填入第三方云 OCR（硅基流动 / MinerU / 智谱 GLM-OCR / 阿里百炼等）密钥 | 本机 OCR 免费离线运行；云 OCR 按第三方平台规则计费 |
| **AI 文献分类** | 在「设置 → 功能配置 → 常规设置」选择 AI 对话的默认文本模型 | 模型用量按所选服务的规则计算 |
| **发现前沿（实时检索）** | 在「设置 → 功能配置 → 发现前沿」选择文本模型，用于初筛、关键词翻译和可选 AI 评价 | 匿名检索学术源免费，模型用量按所选服务的规则计算 |

<a id="数据与凭据"></a>

### 3. 接入方式与数据去向

所有设置、聊天记录、截图附件、翻译历史和解析笔记均保存在本机 Zotero profile 目录中。设置写入 `jadense-settings.sqlite`，API Key 与令牌由 Zotero 密码管理器保存。**切勿将整个 Zotero profile 文件夹打包分享给他人。**

| 场景 / 模式 | 数据发送目标 | 说明 |
| --- | --- | --- |
| **本机存储与本地引擎** | 本机 Zotero profile | SQLite 对话库、解析笔记、本机 OCR 与 PDF 排版保存在本地。 |
| **[WebDAV 云同步](docs/usage-guide.md#webdav-sync)（试用，默认关闭）** | 你授权的 HTTPS 网盘 | 同步已完成的对话、文献定位和可选的自定义快捷指令。网盘服务商及有目录读取权限的人可查看正文。旧会话需手动选择。PDF、图片、上传文件和模型配置不随对话同步。 |
| **产品改进计划（默认关闭）** | 攻玉匿名遥测接口 | 仅在主动开启后上报匿名安装 ID、功能使用次数与结果、量化耗时、版本与平台环境、引擎就绪与接入类别，以及脱敏错误码、阶段和 HTTP 状态码。不发送论文内容、提问、译文、批注、参考文献、密钥、模型名称、自定义地址、本机路径或账号身份；设置页可预览完整样本。 |
| **免密钥翻译接口** | 所选在线翻译服务（Bing / Google / Edge / GTX / MyMemory）或本机 `127.0.0.1:5000` | 仅发送待译文本。 |
| **BYOK（自带密钥，推荐）** | **直接发送给你配置的服务商** | 仅发送当前请求所需的文本片段、关联文献内容或图片，不经第三方中转。 |
| **ChatGPT 订阅（可选）** | OpenAI | 在浏览器授权后，所选模型的请求直接发往 OpenAI。 |
| **文献分类 / 发现前沿** | 各功能所用的文本模型服务商。检索词通过匿名 HTTPS 发往所选学术源 | 分类发送标题、摘要、标签和候选目录层级。发现前沿发送检索兴趣及候选文献的标题和摘要。 |
| **参考文献核验** | 本地 Zotero 检索与公开 Crossref 接口 | 仅在手动开启「AI 参与参考文献识别」时，未识别引文才会发给解析模型。 |
| **第三方云 OCR** | 所选云 OCR 服务商 | 仅在你主动选择云 OCR 并确认上传提示后发送页面图片或 PDF。 |
| **可选攻玉账号（默认关闭）** | 攻玉服务端 | 默认关闭，不开启不影响全部本地与 BYOK 功能。开启后，文本模型经浏览器授权投影为 `${站点}/v1` 的标准请求，与 BYOK 同一无状态路径；账号、积分、收藏夹、攻玉 OCR 和文献同步仍走各自的扩展接口。余额不足只停止当前轮次，已完成内容保留，充值后直接继续。 |

> 注意：「历史保存在本地」不代表在线 AI 模型可以断网运行。密钥安全与漏洞报告流程见 [SECURITY.md](SECURITY.md)。

---

<a id="installation"></a>

## 安装指南

详细图文排查与系统核对见 [安装指南（docs/installation.md）](docs/installation.md)。如果你刚接触 Zotero，可先阅读 [Zotero 入门指南](docs/zotero-guide.md)。

<a id="download-channels"></a>

### 1. 选择并下载安装包

| 获取方式 | 适用人群 | 说明 |
| --- | --- | --- |
| **普通插件包 `.xpi`** | 所有平台（Windows / macOS / Linux），先用基础翻译与 AI 功能 | 下载 [v2.1.0 `.xpi`](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi)；需要 OCR 或 PDF 引擎时再按需准备 |
| **Windows x64 完整离线套装 `.zip`** | Windows 64 位（Intel/AMD），需要 PDF 对照翻译 / 本机 OCR，或访问 GitHub 较慢 | 下载 [v2.1.0 完整离线 `.zip`](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip)，内含同版 `.xpi`、PDF 引擎包、本机 OCR 引擎包及 [PDF 离线安装详细教程](<docs/jadense-in-zotero 离线安装详细流程.pdf>) |
| **国内网盘 / 内置更新** | 国内网络或已安装旧版的用户 | 已安装用户可在工作台「帮助 → 检查更新」直达夸克网盘与 GitHub 入口（支持一键复制提取码）；所有发行包校验值见 [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) |
| **从源码自行构建** | 开发者或需自行审计构建的用户 | Node 24 + pnpm 10.19.0 下执行 `pnpm install --frozen-lockfile` 与 `pnpm run build`，产物位于 `release/zotero/v2.1.0/`，详见 [CONTRIBUTING.md](CONTRIBUTING.md#开发与本机验证) |

> **下载注意**：Zotero 插件文件后缀必须为 **`.xpi`**。请勿将 GitHub 发布页底部的 `Source code (zip)` 或最外层离线 `.zip` 直接拖入 Zotero 安装。使用离线套装时，**只解压最外层套装**，里面的两个引擎 `.zip` 保持压缩状态供设置页导入。

<a id="install-xpi"></a>

### 2. 安装 `.xpi` 并确认入口

1. 打开 Zotero 桌面端，点击顶部菜单 **工具 → 插件**（Tools → Plugins）。
2. 点击右上角齿轮图标 → **从文件安装插件…**（Install Add-on From File…），选中 `jadense-in-zotero-v2.1.0.xpi` 并按提示重启 Zotero。
3. 点击 **工具 → Jadense → 打开攻玉工作台**，或点击 PDF 阅读器工具栏中的插件图标。首次打开工作台时会显示入门教学。也可从 **帮助 → 入门教学** 重新打开。

<a id="local-engines"></a>
<a id="ocr-installation"></a>
<a id="pdf-engine-installation"></a>

### 3. 按需安装本地引擎（仅特定功能需要）

**PDF 版面解析引擎**与**本机 OCR 引擎**相互独立，均在工作台 **设置 → 外置依赖配置** 中管理，无需预装 Python 或管理员权限：

| 引擎 | 用途 | 在线自动准备（海外网络顺畅时） | 离线包导入（Windows x64 / 国内网络推荐） | 详细文档 |
| --- | --- | --- | --- | --- |
| **版面解析引擎**（BabelDOC 0.6.4） | 仅用于 **PDF 原版面对照翻译** | **设置 → 外置依赖配置 → 版面解析引擎 → 准备 PDF 翻译引擎** | 下载同版本完整离线套装并解压外层，点击 **导入离线包** 选择 `jadense-pdf-engine-*.zip`，等待显示「已就绪」 | [PDF 引擎指南](docs/pdf-engine.md) |
| **本机 OCR 引擎**（Docling + RapidOCR） | 仅用于**扫描版 PDF / 选文公式 OCR**（也可改用第三方云 OCR 免装本地环境） | **设置 → 外置依赖配置 → OCR配置**，按需切换模型下载源（默认 Hugging Face，国内可选魔搭 ModelScope / HF-Mirror），点击 **启用本机 OCR**（中断可点 **继续准备**） | 在 **OCR配置 → 本机 OCR** 点击 **导入离线包** 选择 `jadense-ocr-engine-*.zip`，等待校验通过显示「已就绪」 | [本机 OCR 指南](docs/local-ocr.md) |

**受限网络与单位电脑要点：**
- **浏览器能开网页但在线安装失败**：浏览器代理扩展不会覆盖后台 PowerShell 进程。Windows x64 请直接改用同版本离线包导入；确需命令行走本机 HTTP 代理时，参见 [PDF 引擎代理配置](docs/pdf-engine.md#network-environment)（修改环境变量后需彻底重启 Zotero）。
- **报错 `install.ps1:41 Invoke-WebRequest` 连接失败**：属于在线拉取 `uv` 安装工具受阻，与翻译模型配置无关，改用离线包导入即可。
- **单位受管控电脑**：插件在当前用户目录内运行，无需管理员权限。若被组策略、AppLocker 或受控文件夹访问拦截，请检查 Windows 安全中心保护历史记录或联系 IT 管理员为 Zotero profile 目录放行，详见 [离线安装环境排查](docs/usage-guide.md#windows-x64-zip-离线安装)。完整离线套装目前仅提供 **Windows x64** 版本，macOS、Linux 与 Windows ARM64 请按对应文档在线或手动准备。

---

<a id="quick-start"></a>
<a id="usage"></a>

## 功能使用攻略

建议先选定一条起步路线跑通基础流程，再按需深入各功能场景。每一步的完整截图见 [完整图文手册](docs/usage-guide.md) 与 [快速入门](docs/quick-start.md)。

<a id="keyless-start"></a>

### 路线 A：零密钥快速起步（无需 API Key / 无需账号）

1. **开启免密钥翻译**：打开工作台 **设置 → 功能配置 → 选文翻译**，将 **翻译方式** 从默认的 `AI 生成` 改为 **`翻译接口`**，再在 **翻译服务** 中选择 `Bing`、`Google`、`Microsoft Edge`、`Google GTX`、`MyMemory` 或本机 `LibreTranslate`。（如需简阅/对照翻译也用免密钥接口，在 **对照翻译** 分类下做同样切换。）
2. **首次翻译测试**：在 Zotero 打开一篇能选中文字的英文 PDF，划选一两句话，点击弹出条 **智能翻译**（或按 `Ctrl+Alt+T` / `⌘+Alt+T`）即可查看译文；打开 PDF 左侧原生大纲即可体验大纲翻译。
3. **体验发现前沿离线演示**：在工作台左侧打开 **发现前沿 → 更多 → 运行离线演示**，无需联网或密钥即可回放 36 篇真实 arXiv 书目的筛选与评价流程。

<a id="ai-connection"></a>
<a id="使用-byok"></a>

### 路线 B：配置自己的 AI 模型（BYOK，推荐）

要使用 AI 论文问答、文献解析、图表解读或大模型翻译，在任意兼容服务商（如 DeepSeek、OpenAI、Anthropic、OpenRouter、硅基流动、阿里百炼、智谱等）后台取得 API 凭据后，按以下 3 步完成配置：

1. **保存提供商**：打开工作台 **设置 → BYOK**，点击提供商旁的新增按钮，按服务商文档填写：
   - **协议**：常用 `OpenAI Chat Completion`，另支持 `OpenAI Responses` 与 `Anthropic Messages`。
   - **API base url**：服务商 API 基础地址（保留 `/v1` 等版本前缀；**不要**填写网页聊天地址，也不要重复拼接 `chat/completions`、`responses` 或 `messages`，插件会自动追加并在下方预览实际请求地址）。
   - **API key**：该平台的 API 密钥（不是网页端登录密码）。填写后点击 **保存提供商**。
2. **添加并测试模型**：在下方模型目录点击 **添加模型**，填入服务商文档中的**精确模型 ID**（可选填上下文窗口、最大输出量与思考档位），保存后点击测试按钮验证连通性（测试会发送一次真实请求）。
3. **分配功能模型**：打开 **设置 → 功能配置 → 常规设置**：
   - 分别选择 **AI 对话** 模型（**图片解读始终沿用此对话模型**，如需看图请选择支持视觉输入的模型）与 **翻译模型**（独立于对话模型，供选文、简阅、对照翻译和大纲 AI 翻译共用）。
   - 默认勾选 **文献解析跟随对话模型**；如需给文献解析单独指定模型，取消勾选后到 **功能配置 → 文献解析** 中选择。

![在 BYOK 中配置提供商、协议、API 基础地址与密钥](docs/images/guide-byok-provider.png)

*上图为界面位置示例，请替换为实际服务商地址与密钥；添加模型与分配功能的详细截图见 [BYOK 图文配置](docs/usage-guide.md#byok-model)。*

<a id="连接攻玉"></a>

> 如需使用攻玉内置模型、攻玉 OCR 或文献单向同步，可在 **设置 → 连接攻玉** 点击 **连接攻玉账号**，通过系统浏览器完成授权。[连接攻玉说明](docs/usage-guide.md#connect)

如需使用 ChatGPT 订阅，在 **设置 → 订阅接入** 点击 **登录 GPT 订阅**，在浏览器授权，再在功能配置中选择模型。[订阅接入说明](docs/usage-guide.md#chatgpt-subscription)

<a id="usage-playbook"></a>

### 分场景使用攻略

#### 1. 划词翻译与 PDF 大纲翻译
- **划词翻译**：选中正文后点 **智能翻译** 或按 `Ctrl+Alt+T`（macOS：`⌘+Alt+T`）。浮窗顶部可切换 32 种语言方向（按论文自动记忆）；左下角 **外观** 可调译文字号（80%–200%）、毛玻璃与透明度；**设置 → 功能配置 → 选文翻译** 可改为划词自动翻译或开启选文 OCR 公式增强。
- **PDF 大纲翻译**：在 Zotero PDF 阅读器左侧打开原生大纲，工具栏提供一键翻译、手动编辑译文与切回原文按钮。默认导入新 PDF 时自动静默翻译，可在 **设置 → 功能配置 → 常规设置 → 大纲翻译** 改为手动；大纲使用选文翻译所配置的服务。

#### 2. 简阅模式与 PDF 原版面对照翻译
- **简阅模式（免装引擎）**：点击 PDF 工具栏 **简阅模式**（窄窗在 **•••** 菜单中），左侧保留原生 PDF 批注，右侧展示结构化流式正文 HTML（支持 80%–200% 字号与单栏/多屏切换）。点击 **翻译** 仅翻译右侧内容，中断后支持 **仅补译**。
- **PDF 对照翻译（需版面引擎）**：点击工具栏 **对照翻译**，在保留双栏、图表与公式布局的前提下逐页呈现译文。支持并排对照、整页译文、外接显示器多屏对照、同步滚动与 25%–500% 缩放；读完可导出 **纯译文 PDF** 或 **双语对照 PDF**（不修改原附件）。
  - **省额度技巧**：默认 **精简** 模式只翻译正文、图表说明与脚注，跳过出版抬头与参考文献；需要全翻时切为 **完整** 模式。中途断网或限流后，已完成页面可直接阅读和导出，点击 **补译未完成部分** 只翻译缺失段落。
  - **中文译文重新排版**：已完成的中文译文可在 **更多 → 保存 → 重新排版** 中基于本地缓存按段重新排版，不重新调用翻译接口。

#### 3. AI 论文精读、证据溯源、图表解读与对话管理
- **论文提问与多文档关联**：点阅读器顶栏 **提问** 打开侧栏，或拖选段落点 **引用选文**；可在输入框关联文库内其他论文或本地 PDF / DOCX / Markdown 文件（单文件上限 20 MB）。发送时首包只提供来源清单；普通问候不发送正文或页图，需要原文时模型再检索并读取相关页，回答下方会显示实际覆盖范围。历史 PDF 上传若只保存了提取文字，仍可搜索和读取，页图需重新添加原文件。
- **证据溯源**：在输入框下方打开 **证据溯源** 开关（默认关闭）再提问，回答中的关键依据将带行内数字角标——悬停预览原句，点击自动跳至 PDF 对应页并高亮原段。
- **图表与公式解读**：点击自动识别插图（Zotero 10.0.1+）或按 `Ctrl+Alt+S`（macOS：`⌘+Alt+S`）手动框选区域，选择「开启新对话」或「追加到当前对话」；也可直接粘贴或拖入 PNG / JPEG 图片（每条消息最多新附 1 张）。
- **快捷指令与对话历史管理**：点击输入框中的 **快捷指令** 可选用内置示例或自定义提示词，在 **设置 → 功能配置 → 快捷指令** 可排序、复制或批量删除。点击工作台对话列表旁的 **管理**（或阅读器 **管理对话**），可搜索全部历史对话的标题与正文、直接跳到命中消息，并执行置顶、归档、批量归档或还原。
- **[在另一台电脑续聊](docs/usage-guide.md#webdav-sync)**（试用，默认关闭）。先备份个人资料。在各台电脑登录同一 Zotero 个人账号，打开 **设置 → 功能配置 → 常规设置 → WebDAV 云同步**，确认使用同一网盘目录并开启。默认使用 Zotero 已验证的 WebDAV 配置，各台电脑可使用不同的应用密码。插件自动识别中国科技云数据胶囊，新空间使用 ZIP 格式，各端均需安装支持该格式的版本。

#### 4. 文献解析、原生批注与参考文献导入
- **文献解析**：点击阅读器 **解析**，在工作台 **文献解析** 查看「解析总结」「解析笔记」与同步写入 PDF 的 Zotero 原生高亮批注（不覆盖手写批注）。可在 **设置 → 功能配置 → 文献解析** 切换 **全文分块汇总**（默认）或 **抽样截断**，并调整批注建议数（默认 30，留空由模型决定）。未完成任务支持 **继续解析** 或 **重新解析**。
- **参考文献核验导入**：在 **文献解析 → 论文详情 → 参考文献** 中查看提取的引文及 Zotero / Crossref 核验状态。标有「已选首条」的记录未找到精确匹配，导入前请重点核对；支持手工编辑引文后点击 **重新核验**，确认后按 DOI 自动去重导入元数据与链接（不自动批量下载 PDF）。

#### 5. AI 文献分类与发现前沿
- **AI 文献分类**使用 AI 对话的默认文本模型。在 Zotero 文献列表选中条目，右键点击 **文献分类…**，挑选候选目录并生成预览，核对后应用。支持一键撤销。
- **发现前沿**：打开工作台侧栏 **发现前沿 → 编辑兴趣档案**，添加关键词或短语、选择检索模式（并集 / 交集）与 13 个公开学术源，保存后点击 **开始发现** 或启用每日定时追踪（需 Zotero 保持运行）。结果卡片可展开摘要与可选 AI 评价，一键收藏条目或连同公开 PDF 入库。

#### 6. 沿波讨源

从条目、收藏夹、PDF 阅读器或「工具 → Jadense」打开[引用脉络](docs/citation-lineage.md)。用星图、时间河或列表追溯引用。可先试用离线演示，确认授权后再查询 OpenAlex。

> **工具栏折叠提示**：阅读器窗口较窄时，顶栏保留 **对照翻译** 图标，将 **简阅模式、提问、解析、引用** 收进 **•••** 菜单；收起 Zotero 原生右侧栏会同步收起插件侧栏，再次点击任意阅读按钮即可重新展开。

<a id="显示语言与主题"></a>

### 界面语言、主题、字号与快捷键

在工作台打开 **设置 → 常规**。这里的选项与 Zotero 原生插件设置同步。

- **显示语言**默认跟随 Zotero，也可选简体中文、繁體中文、English、日本語或 한국어。重启 Zotero 后生效。
- **AI 输出语言**可跟随界面、跟随提问或固定为指定语言。选用跟随提问时，文献解析、定时评价等没有问题文本的任务采用界面语言。
- **默认翻译目标语言**跟随 Zotero 或使用指定语种。已为某篇论文保存的翻译方向优先。历史回答、译文与笔记保持原文。
- **自带密钥**支持 OpenAI、Anthropic、Google Gemini 和 DeepSeek 连接预设，也可以自定义地址。新连接的密钥栏默认为空。修改已有连接的地址可能沿用原密钥，更换服务商时请新建连接并核对请求地址。
- **主题**：支持跟随 Zotero、浅色、深色，切换后即时应用于所有已打开窗口（侧栏底部也提供快捷切换按钮），不中断正在生成的任务。
- **界面字号**：提供 **80%–200%** 缩放滑块即时生效；划词浮窗与简阅模式另提供各自独立的 80%–200% 阅读字号设置。
- **快捷键**：在 **设置 → 快捷键设置** 自定义选文翻译（默认 `Ctrl+Alt+T` / `⌘+Alt+T`）与框选截图（默认 `Ctrl+Alt+S` / `⌘+Alt+S`）组合键。

---

<a id="recent-releases"></a>

## 最近版本

<!-- release-summary:start -->
- [v2.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) — 适配 Zotero 11。授权本地 MCP 客户端后，可检索文库并按页核对 PDF 引文。
- [v2.0.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.0.0) — 新增繁体中文、日语和韩语界面。显示、AI 回答和翻译可分别选择语言，支持四种模型服务商预设。
- [v1.2.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.2.0) — 新增默认关闭的 WebDAV 云同步试用功能，可跨电脑同步已完成的对话与自定义快捷指令，保留个人库文献定位和冲突分支，支持中国科技云数据胶囊。
- [v1.1.1](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.1) — 长对话可在本机自动压缩，保留完整历史。连续追问可复用已读原文，文献解析减少进度刷新，加快批注校验，并改善中断后的恢复。
- [v1.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.0) — 新增默认关闭、可预览上报样本的匿名产品改进计划；文献解析可整理 Markdown、纯文本和 LaTeX 输出，并在有效完成后忽略尾随流事件，改善解析与续作稳定性。

[完整版本历史](CHANGELOG.md)
<!-- release-summary:end -->

---

<a id="常见问题"></a>

## 升级、兼容性与常见问题

更多关于 API 报错码（401 / 403 / 404 / 429）、扫描件处理、费用与商用条款的说明，请参阅 [完整 FAQ（docs/faq.md）](docs/faq.md)。

<a id="upgrade"></a>

### 如何从旧版本升级？

- 使用插件 ID `jadense-in-zotero@jadense.cn` 的用户可在原 Zotero 配置中安装 `v2.1.0` 的 `.xpi` 并重启。已有设置、BYOK 密钥、本地引擎、笔记与翻译历史会自动迁移并保留。从早于 v0.7.0 的版本升级时会导入仍保留的对话。[对话整理与备份](docs/quick-start.md#15-结果在哪里)
- **极早期版本（如 `0.3.2`，插件 ID `jadense-in-zotero@jadense.com`）**：新旧插件 ID 不同，Zotero 不会自动覆盖。**先在插件管理器禁用或移除旧版，再安装新版 `.xpi`**，切勿同时启用两者，也不要删除 Zotero profile 目录。

### 支持范围与客观限制

- 声明兼容桌面端 **Zotero 8.0–11.\***。[v2.1.0 发布说明](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0)
- **使用限制**：扫描版 PDF 需启用 OCR 后才可用于解析、翻译或参考文献提取；PDF 对照翻译中的扫描页保留原文。AI 输出受原文提取质量与模型能力限制，关键数据、公式与结论请对照原 PDF 核实后再引用。单条聊天消息每次最多新附 1 张图片。打开历史记录查看旧对话或旧译文不会重发计费请求。

### 高频问答速览

- **必须注册账号或付费吗？** 不需要。插件开源免费，内置 6 种免密钥翻译接口与发现前沿离线演示零费用；使用 BYOK 时由所选服务商按实际调用计费。
- **安装好了为什么点翻译报错？** 默认翻译方式为 `AI 生成`。若想用免费翻译，请先到 **设置 → 功能配置 → 选文翻译 / 对照翻译** 将翻译方式改为 **翻译接口**；若用 AI 翻译，请先完成 BYOK 配置并在 **常规设置** 指定翻译模型。
- **怎样使用 ChatGPT 订阅？** 通过 **设置 → 订阅接入** 授权。BYOK 的 API Key 仍由服务商的开发者控制台发放。[订阅接入说明](docs/usage-guide.md#chatgpt-subscription)

---

<a id="参与和反馈"></a>

## 社区反馈、开发与支持

- **问题反馈**：请先检索 [GitHub Issues](https://github.com/jadense-ai/jadense-in-zotero/issues)，提交时附上插件版本、Zotero 版本、操作系统及复现步骤。可在工作台 **帮助 → 错误诊断** 复制脱敏日志（发布前请再次检查并删去密钥与未公开论文内容）。
- **用户交流群**：QQ 群 `455214858`（插件内入门教学同款公开交流群）。
- **独立开发与贡献**：本仓库可直接独立运行测试与打包，无需私有后端或 `.env`。环境搭建、测试命令与发行包校验见 [CONTRIBUTING.md](CONTRIBUTING.md#开发与本机验证)，界面规范见 [DESIGN.md](DESIGN.md)。

<a id="support"></a>

### 支持与赞赏

如果项目对你的研究有帮助，欢迎在仓库右上角点 **Star** 或推荐给同行。如需自愿赞赏以支持持续维护，可前往 **[微信 / 支付宝赞赏页](support/README.md)**（纯属自愿，不构成使用门槛，也不兑换任何额度或付费服务；备注中注明「同意公开」的昵称与寄语才可能用于后续鸣谢，其余默认匿名）。

### Star 增长趋势

<a href="https://www.star-history.com/#jadense-ai/jadense-in-zotero&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date&amp;theme=dark">
    <img alt="Jadense in Zotero Star 增长趋势图" src="https://api.star-history.com/svg?repos=jadense-ai/jadense-in-zotero&amp;type=Date">
  </picture>
</a>

---

<a id="许可证"></a>

## 许可证

自 `v0.6.22` 起，本项目自有客户端代码与文档采用 [Apache-2.0](LICENSE) 协议，允许免费个人、学术及商业使用、修改与再分发（须按协议保留版权与声明）；品牌商标与可选外部在线服务独立管理。

`content/pdf-translation/` 下的 Python 排版适配脚本沿用上游 `AGPL-3.0-or-later` 协议；其余第三方依赖、模型与图标素材遵循各自原许可。历史许可记录详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
