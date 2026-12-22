# 贡献与维护

[English](CONTRIBUTING.en.md)

本仓库是 Jadense in Zotero 客户端的开发主仓库。代码、测试、构建配置和用户文档都在这里维护。完整客户端可独立构建，无需 Jadense 服务端、数据库或 `.env`。

## 日常修改

| 改动 | 足够的验证 |
| --- | --- |
| README、文案、图片、链接 | 检查内容、相对路径和必要的显示效果；无需安装依赖、测试或构建 |
| 插件代码 | 相关测试或静态检查；影响宿主交互时验证对应 Zotero 场景 |
| 依赖、打包或更新代码 | 开发时检查构建、兼容性与相关行为 |
| 正式发行或补发渠道 | 复用开发验证与同一批制品，只核对包身份、上传及发布结果 |

只更新受影响的指南和语言版本。单纯换图无需更新 CHANGELOG 或版本号。沿用已有品牌素材和组件。

通过 PR 提交外部贡献，简述改动和验证步骤。

提交前查看差异，只提交本次文件。不提交凭据、真实用户数据、profile、日志、`build/`、`release/` 或生成的 `manifest.json`。保留第三方许可；贡献者须有权提交相应内容。新的自有客户端贡献按 [Apache-2.0](LICENSE) 分发；修改另有许可声明的组件时遵循该组件的许可。安全问题见 [SECURITY.md](SECURITY.md)。

<a id="开发与本机验证"></a>

## 开发与本机验证

Node 和 pnpm 版本以 `.node-version`、`package.json` 为准。按需使用：

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm run lint
pnpm run build
```

`build` 包含类型检查和完整 XPI 制品校验，产物在 `release/zotero/v<版本>/`。声明兼容范围不代表所有平台已实测。

原生冒烟使用隔离 profile。日常验证只需选一条命令，每条默认安装一次、启动一次。

- `pnpm run smoke:installed "<Zotero 可执行文件路径>"` 快速检查插件注册和管理器启动。
- `pnpm run smoke:research "<Zotero 可执行文件路径>"` 已包含上述启动检查，并验证批注去重、对话和历史回读、参考文献导入、全文翻译及阅读位置。需要验证截图、图表解读和图片上传时单独加 `--figures-only`。

可用 `--xpi "<测试包路径>"` 指定已有安装包。只有验证跨进程恢复时才需要重启。全文翻译断点续传使用 `--documents-only --document-restart`。长文、功能设置、解析、简易阅读、PDF 翻译和Jadense 模式专项可在对应的 `--long-pdf-only`、`--feature-settings-only`、`--analysis-runtime-only`、`--simple-reading-only`、`--pdf-translation-only` 或 `--jadense-mode-only` 后追加 `--restart`。第二阶段复用已安装插件的 profile。

独立脚本 `smoke-chat-upgrade.mjs`、`smoke-outline-translation.mjs`、`smoke-pdf-upload.mjs` 和 `smoke-frontier-radar.mjs` 也用 `--restart` 启用冷启动回读。前沿雷达的模拟跟踪使用 `--live`。账号升级脚本保留旧版迁移和全新授权所需的独立启动，可用 `--official-only` 只测全新授权。

本仓库包含完整客户端、提示词和测试。客户端测试使用合成资料和本地服务响应。文档配图请使用演示文库和演示账号，裁去本机路径及与步骤无关的内容。

WebDAV 同步可用 `pnpm exec vitest run src/cloud` 验证空间发现、合并、网络故障和旧空间兼容。使用 `node scripts/smoke-research.mjs "<Zotero 可执行文件路径>" --xpi "<测试包路径>" --webdav-only --documents-only --restart` 在两套隔离 profile 间验证不同应用密码下的同步、文献关联、续聊、重启恢复与空间清理。追加 `--webdav-capsule` 验证 Zotero 原生请求和 ZIP 读写。两种场景均使用合成账号和本机 WebDAV 模拟服务，不连接个人网盘。

文献条目管理使用独立 profile 和模拟元数据响应验证。基本场景覆盖选区、条目菜单、工具菜单、字段写入和条件撤销。扩展场景增加原生转换器无导入查询、回执恢复、原生未保存编辑和 100 条文献的分段预览。

```powershell
node scripts/smoke-research.mjs <Zotero可执行文件> --item-management-only --item-management-extended --screenshots
```

命令接受 `--appearance-language en-US`、`--upgrade-from <旧版XPI>` 和可重复传入的 `--item-management-addon <XPI>`。Zotero 8/9 的条目菜单上下文携带单个收藏夹树行，Zotero 10/11 提供行数组。Zotero 11 还会验证同一窗口内两个文库标签的独立选区。条目管理从各版本共有的 `items` 捕获条目，回执和撤销统一由插件维护。

用 `--item-management-followups` 验证收藏夹范围、按类型规则、同库疑似重复、DOAJ、附件和本地导出。建议同时传入 `--expected-zotero-version <版本>`，并在旧版测试程序的独立副本中关闭应用更新。验证引文键时分别运行 Better BibTeX 启用与未安装的场景。Better BibTeX 启用时由它负责原生引文键，Jadense 的缺键预览、写入和撤销随之停用。

DOAJ 中文检索需要从联网确认中显式启用，只发送原文题名。繁简转换在本地用于比较，DOAJ 的索引范围和元数据权利见其[使用条款](https://doaj.org/terms/)和[中文期刊示例](https://doaj.org/toc/1002-137X)。

阅读器的 Jadense 操作菜单提供「PDF 大纲」。默认保存副本。写回前需关闭正在打开源文件的阅读器，并确认覆盖。插件会先保存原文件备份，恢复时会核对当前文件内容。可用 `--pdf-bookmarks-only` 单独验证大纲工作流。

要核对 0.6.22 正式安装包，从 `v0.6.22` 标签的干净源码开始，在 PowerShell 设置 `$env:SOURCE_DATE_EPOCH = "1795910400"` 后运行 `pnpm run build`。核验使用 Windows x64、Node 24.10.0、pnpm 10.19.0 和锁文件。构建时间会影响 XPI 内嵌的构建标识。

### 0.6.22 发行验证

Windows 11 x64、Zotero 10.0.8。离线演示从无凭据的新 profile 回放 36 条文献、显示 16 条入选论文，重启后回到同一历史记录。使用已发布 v0.6.21 XPI 和隔离的测试账号验证了原位升级、浏览器授权保留、解析笔记迁移及收藏夹接口。模型付费服务与其他平台未做本轮实测。

固定上述构建时间时，完整 XPI 的 SHA-256 为 `075a3572879f61fa0156f010ad31bb33fc0dbc4b5741b16a6fdd4e58810d17cd`。可通过 `node scripts/smoke-frontier-radar.mjs <Zotero可执行文件> <XPI>` 复验内置演示。

### 性能验证

在修改前记录基线，修改后在同一台机器、同一 Node 版本下比较；测量时暂停其他测试和构建：

```powershell
pnpm run benchmark --output reports/performance/before.json
pnpm run benchmark --baseline reports/performance/before.json --output reports/performance/after.json
```

也可用 `--ref HEAD` 读取当前提交中的 `src/` 源码并记录基线，无需切换工作区；依赖仍使用当前安装的锁定版本，因此仅用于依赖未变的源码比较。

基准覆盖合成附件上下文、长文分块与证据选择、翻译分片和阅读投影、元数据合并与匹配。每项预热三次后采样五次，在计时外执行垃圾回收，报告中位耗时。完整输出用保留共享对象引用的序列化结果核对 SHA-256，避免重复复制页面导致测量失真；输出不同则比较失败。可用 `--case long-document-context` 单独测量，或用 `--samples 9` 增加采样。报告留在忽略的 `reports/performance/`，临时运行包位于 `build/performance/`；打包不包含它们。

报告同时记录实际耗时和进程 CPU 时间；后台负载造成实际耗时明显波动时，应检查采样范围和 CPU 时间，避免将系统调度差异算作代码收益。这些数据衡量指定大数据场景的本地计算，不包含网络、模型生成、OCR、PDF 引擎和宿主渲染时间，不能作为所有功能端到端加速的承诺。

这组路径的原生专项使用隔离 profile 与本机合成模型响应：

```powershell
node scripts/smoke-research.mjs <Zotero可执行文件> --long-pdf-only --documents-only
node scripts/smoke-research.mjs <Zotero可执行文件> --document-performance-only --documents-only
node scripts/smoke-research.mjs <Zotero可执行文件> --item-management-metadata-only
```

长文专项覆盖 81 页提取、尾页证据、摘要缓存及原生批注标签和去重，追加 `--restart` 可检查冷启动后的摘要复用。翻译专项通过已安装 XPI 的任务接口检查连续切片、跨页坐标、完整译文及阅读位置持久化。元数据专项检查中文匹配、按类型规则、引文键冲突和撤销。合成模型配置通过正常设置与凭据保存接口写入测试 profile。

## 当前 GitHub 自动化

拉取请求和手动运行额外执行 Windows 与 [macOS arm64](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 的类型检查与客户端测试。macOS 还检查两个引擎的安装脚本语法和 PDF 通信协议。Linux 保持单次打包。CI 不代表已在各系统实际启动 Zotero 或装好引擎。

涉及代码、依赖或 CI 配置的改动会执行测试、lint 与构建。仅修改 Markdown 或 `docs/images/` 配图时跳过完整构建。标签与手动运行会执行完整构建。

标签和手动运行将已验证的完整 XPI 与其清单固定的 Windows x64 引擎组装为离线套装。CI 制品供核验，正式发布由维护者单独操作。工作分支名称不限；正式标签及 Release 标题沿用 `vX.Y.Z`，标签仍校验包版本和 main 来源。

## 正式发行（仅发版时使用）

1. 确认版本、变更说明、下载入口与制品对应，复用开发阶段的验证结论。发行不重跑测试、lint、类型检查、安装/启动/升级验收或引擎健康检查，不要求新的测试报告；版本号变化或源码推送本身不创建 Release。
2. 复用正式完整 XPI：`distribution=full`、`buildMode=production`，包含 `literature-tracking`。只有缺少合适产物时才打包一次，不能调用隐含 typecheck 的 `build` 作为发行步骤。独立 XPI、离线套装内 XPI 和引擎摘要一致；未变引擎直接复用，基础包、测试包不得替代官方附件。
3. 新正式版本先创建草稿，上传 XPI、Windows x64 离线 ZIP、PDF/OCR 引擎 ZIP 以及四份元数据/摘要文件。复用本地摘要并比对上传回执；有服务端摘要时不重新下载整批附件。写明实际开发验证范围后公开，未知写入结果先查询再补缺失项。
4. 正式发布默认使用同一批制品推进 GitHub、Dashboard 官网及百度/夸克分发，迅雷可选；官网发布会推进自动更新。用户明确指定单一或部分渠道时仅执行指定渠道。网盘通过既有官方 SDK/CLI 和账号授权上传，保留旧版本，优先复用固定目录分享；各渠道失败独立续传，不能跳过后宣称全渠道完成。
5. 已公开版本补渠道时，复用该版本 GitHub Release 或已核验的原件，不重新构建、不升版、不覆盖同名不同内容的文件。记录各渠道的目标、文件标识、大小、可比摘要及分享入口；上传完成后回读结果，区分已上传、已发布和失败。

维护者本地多渠道操作入口为 `jadense-zotero-release` Skill，发布运维和账号配置留在本地或所属私有项目。迁移仓库时同时更新技能发现链接和路径，确保本仓库能够发现入口。账号首次授权与环境配置只在接入时处理，不在每次发行重复。现有远端 CI 若仍自动执行，遵循实际保护，不额外手动重跑，也不以发版为由临时关闭保护。

已公开版本的标签和附件保持不可变；更换制品使用新版本。未公开标签仅在维护者明确要求时纠正。同名草稿或写入结果不明时先查询状态，避免覆盖。官网自动更新独立操作。

### 核对发行制品

正式 XPI 的 `release-metadata.json` 中，`distribution` 为 `full`，`buildMode` 为 `production`，功能清单包含 `literature-tracking`。可用发行附件中的 `SHA256SUMS` 核对 XPI，用 `DISTRIBUTION-SHA256SUMS` 核对 XPI、Windows x64 离线套装及两种引擎。离线套装中的 XPI 与同版独立附件一致。下载入口见 [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases) 和[安装指南](docs/installation.md)。

### Release 正文格式

现有插件按标题提取中英文更新内容，因此保留以下五个标题。前两节各写 1–4 条面向用户的变化，其他节简述入口、兼容性和验证；不需要重复内部操作日志。

```markdown
## 本次更新

- 本版对用户的变化。

## What's new

- The same user-facing change in English.

## 操作与配置

入口、配置和指南链接。

## 升级与兼容

升级方式与已知限制。

## 验证与下载

实测环境、附件和 SHA-256。
```

发布前运行 `pnpm run release:notes:check -- <正文.md>`。英文首页 [README.md](README.md) 和[中文](README.zh-CN.md)、[日文](README.ja.md)、[韩文](README.ko.md)版的正式版摘要保留最近五版，完整历史放 CHANGELOG；未发布功能明确注明。只更新本版实际变化，不把现有功能重新写成新增。
