# 贡献与维护

本仓库是 Jadense in Zotero 客户端的开发主仓库。代码、测试、构建配置和用户文档都在这里维护。完整客户端可独立构建，无需 Jadense 服务端、数据库或 `.env`。

## 日常修改

| 改动 | 足够的验证 |
| --- | --- |
| README、文案、图片、链接 | 检查内容、相对路径和必要的显示效果；无需安装依赖、测试或构建 |
| 插件代码 | 相关测试或静态检查；影响宿主交互时验证对应 Zotero 场景 |
| 依赖、打包或更新代码 | 开发时检查构建、兼容性与相关行为 |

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

`build` 包含类型检查和完整 XPI 制品校验；产物在 `release/zotero/v<版本>/`。需要原生验证时使用 `smoke:installed` 或 `smoke:research`，仅运行与改动有关的场景。声明兼容范围不代表所有平台已实测。

本仓库包含完整客户端、提示词和测试。客户端测试使用合成资料和本地服务响应。文档配图请使用演示文库和演示账号，裁去本机路径及与步骤无关的内容。

文献条目管理使用独立 profile 和模拟元数据响应验证。基本场景覆盖选区、条目菜单、工具菜单、字段写入和条件撤销。扩展场景增加原生转换器无导入查询、回执恢复、原生未保存编辑和 100 条文献的分段预览。

```powershell
node scripts/smoke-research.mjs <Zotero可执行文件> --item-management-only --item-management-extended --screenshots
```

命令接受 `--appearance-language en-US`、`--upgrade-from <旧版XPI>` 和可重复传入的 `--item-management-addon <XPI>`。Zotero 8/9 的条目菜单上下文携带单个收藏夹树行，Zotero 10 提供行数组。条目管理从三个版本共有的 `items` 捕获条目，回执和撤销统一由插件维护。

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

长文专项覆盖 81 页提取、尾页证据、摘要缓存、冷启动复用及原生批注标签和去重。翻译专项通过已安装 XPI 的任务接口检查连续切片、跨页坐标、完整译文及阅读位置持久化。元数据专项检查中文匹配、按类型规则、引文键冲突和撤销。合成模型配置通过正常设置与凭据保存接口写入测试 profile。

## 当前 GitHub 自动化

涉及代码、依赖或 CI 配置的改动会执行测试、lint 与构建。仅修改 Markdown 或 `docs/images/` 配图时跳过完整构建。标签与手动运行会执行完整构建。

标签和手动运行将已验证的完整 XPI 与其清单固定的 Windows x64 引擎组装为离线套装。CI 制品供核验，正式发布由维护者单独操作。工作分支名称不限；正式标签及 Release 标题沿用 `vX.Y.Z`，标签仍校验包版本和 main 来源。

## 核对发行制品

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

发布前运行 `pnpm run release:notes:check -- <正文.md>`。README 正式版摘要保留最近五版，完整历史放 CHANGELOG；未发布功能明确注明。只更新本版实际变化，不把现有功能重新写成新增。
