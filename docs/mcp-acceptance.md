# 本地 MCP 2.1.0 候选版验收记录

以下记录来自正式发布前的候选包，基于 `3c5c00c` 开发。正式包摘要见 [v2.1.0 发布页](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0)。使用隔离的 profile 和数据目录、合成 PDF 与文献、模拟账号和服务响应。没有在个人资料上运行写入试验。

候选 XPI 为 `jadense-in-zotero-v2.1.0.xpi`，10,125,181 字节，SHA-256 为 `32c44b4f6b0c892765c78920e37dd2a1bf996585cc0fa302311fe3cbf45eeb32`。下文称其为修订包。上一份 2.1.0 的候选包摘要以 `39df2520` 开头。修订包补了后台任务选区和续页恢复、收藏夹类型核验、OCR 计费状态传递。两包之间的模型权重、分词方式、书目检索和向量排名相同。

## 十步开发清单

|步骤|已实施|核对范围|
|---|---|---|
|1 基线|原版科研冒烟、固定合成语料、预先标定的 PDF 内容与页码、同名多版本、一个个人库和两个不同群组库|1000、10000 规模分别统计。另测未启用时的宿主启动、阅读和管理器窗口。|
|2 本机服务|插件生命周期、回环 Socket、HTTP 长度和分块边界、Bearer、来源和主机校验、两代协议及 stdio|禁用时无监听、端口冲突、初次授权、错误令牌、重连、热升级、重启和卸载。独立端口，不调整 Connector 或 Local API。|
|3 本机模型|ONNX Runtime Web Worker、固定摘要清单、下载、离线导入、受控本机端口|实测内置模型与离线重启。Ollama 和 OpenAI 兼容接口使用模拟服务。详见[模型验证](mcp-semantic.md)。|
|4 共用接口|运行时权限、Zod 参数、授权版本、进度、中断恢复、服务派发和脱敏错误|同键异库、跨连接和撤权中的游标、证据、导出、回执、任务，用户账号变化、并发取消、停用与恢复。|
|5 阅读取证|复用原有 PDF 读取与定位，按附件内容、页码、文本位置复核|行坐标不完整时退回页级。验证窗口切换、重复短句、偏移页、图表、扫描页、尾页与附件替换。|
|6 渐进检索|书目、全文、授权 OCR、混合排序、相似推荐、反例、向量分片和候选模型切换|低磁盘及损坏记录用夹具验证。前台优先、暂停与恢复、过期文件检查、模型切换失败保留旧索引。万篇题名负载不代表万篇长 PDF。|
|7 原生写入|预览、校验、写前记录、幂等重放、逐项回读、冲突保护及条件撤销|分别验证写前、原生提交后、回执保存前和撤销中断。恢复时以文库实际状态为准。原生回滚后保留后续编辑和无法证明归属的文件。|
|8 已有成果与外部服务|原文、翻译、提取、OCR、分析、评审和阅读位置分开，引用匹配、本地引文图、OpenAlex、前沿雷达和受控下载|服务派发、账号或端点改变、超时、额度、待核费、预印本筛选、部分失败和重复操作使用合成响应。未发起真实付费调用。|
|9 设置、客户端与 Skills|两处设置共享运行时，客户端配置、授权范围、诊断、历史、索引管理与六项 Skills|检查中文、英文、浅色、深色、常规与 150% 缩放、键盘切换和多窗口。客户端实测范围单列。|
|10 统一验收|依赖锁、XPI、独立桥接、MCPB、Skills、离线模型、摘要与回退指引|构建、回归、独立复核和未验证组合见下文。|

## 61 项工具

以下列出最高权限下的工具。只读连接不列出写入、主动跳转及服务调用。服务还会逐项复查授权，工具可见不代表可在未授权时联网。

|能力|工具|
|---|---|
|连接与长任务|`connection_status`、`start_task`、`get_task`、`cancel_task`、`resume_task`|
|选区与书目|`get_context`、`list_collections`、`get_collection_items`、`get_recent_items`、`search_library`、`get_items`|
|检索与推荐|`search_fulltext`、`semantic_search`、`find_similar`、`get_related_papers`、`get_index_status`|
|精读与核验|`inspect_source`、`read_source`、`search_source`、`render_pdf_page`、`get_paper_figures`、`verify_evidence`、`open_evidence`、`get_notes`、`get_annotations`|
|多文献证据|`compare_papers`、`search_evidence`、`find_supporting_evidence`|
|引用和文献发现|`get_citations`、`format_citations`、`export_bibliography`、`extract_references`、`match_references`、`verify_references`、`resolve_import`、`get_citation_graph`、`expand_citation_graph`、`search_frontier`|
|自动写入与撤销|`preview_changes`、`apply_changes`、`create_note`、`update_note`、`create_annotation`、`update_metadata`、`manage_tags`、`manage_collections`、`create_collection`、`update_collection`、`import_references`、`manage_attachments`、`check_duplicates`、`get_changes`、`undo_changes`|
|成果和服务|`get_translation`、`get_analysis`、`get_review`、`get_extraction`、`get_reading_progress`、`get_ocr_text`、`run_research`、`get_service_status`|


## 六项科研工作流

以下场景由隔离 profile 中的驱动器经真实 HTTP 调用 XPI，用 Zotero 原生对象回读。脚本扮演 Agent 组织调用。客户端检索、读写和技能发现另行实测，未用商业模型评判研究结论。

|任务|实际输入、操作与结果|结论|
|---|---|---|
|文献综述|在千篇库中筛到 20 篇。19 条结论依次核对原句、页码、文件版本。另一篇记录为缺 PDF。找到候选分歧。Zotero 10 上原生键和 Better BibTeX 两次筛选分别为 39、33 ms。|通过。失去全文的条目保留在缺口清单中。|
|论文精读|固定五篇选区并切换窗口，核对 20 段原文。实测双栏、重复位置、扫描页、偏移页码、第 2 页表格 33.6 和第 81 页尾部 7391。生成五条 BibTeX、五份笔记和五处高亮。|通过。重试仍为同一批。手工改一份笔记后撤销 9 项，保留该笔记。|
|引用核查|从文献 1 的第 2 页抽出文献 2 的引用，复核原文及本地图谱边。五组输入分别得到唯一匹配、DOI 冲突、同名预印本与正式版歧义、缺失、题名和 DOI 指向不同候选。|通过。未自动填充不确定引用。联网核验使用模拟响应。|
|LaTeX 写作|原生引用键和 Better BibTeX 9.0.77 分别保留旧键、补写增量、再次重放，重复增量为空。两份工程均用 Tectonic 0.17.0 以 `--untrusted --only-cached` 离线编译，用 PDF.js 回读。|两份工程各 5 条正文引用和 5 条书目全部对应，均无编译告警。另验 BibTeX、BibLaTeX、RIS、CSL JSON 及 APA 文内和书目输出。|
|证据检索|中英各 50 个跨语种问题，见下表。在两份 PDF 的第 2 页找回 38.1，定位其中一份第 1 页的否定结果。覆盖无文字的扫描页、不可用的附件与文件替换。|达标。扫描页可回看图像，旧版本证据会失效。缺少可靠坐标时禁止精确高亮。|
|文献整理|并发导入同一 DOI 后重放两次，最终只有一条。为 100 篇分组、加标签和记笔记，在任务进行中取消、恢复并重放。|300 项写入各一次。连同新收藏夹共核对 301 项，撤销 300 项，保留 1 份人工修订。|

### 五篇精读的逐条核对

以下均为合成试验。每个 DOI 前缀为 `10.5555/canopy.`，编号为后缀。每份 PDF 物理第 1 页均有同一句对照说明 “Control group without shade.”。页标签按原 PDF 记录。表中的摘要值来自同一页原文，完整文件指纹、20 条逐行引文和 20 篇筛选结果可通过带 `--mcp-workflows --keep-temp` 的报告中 `verifiedStudies` 与 `screenedStudies` 复查。

|编号|PDF SHA-256 前 8 位|页标签|方法|样本量|原文结论|
|---|---|---|---|---:|---|
|1|b80e512b|1|Randomized trial|120|Temperature decreased by 3 percent.|
|2|e1b5c8e4|42|Cohort design|121|No significant difference in temperature.|
|3|9df86f48|1|Controlled experiment|122|Temperature decreased by 5 percent.|
|4|ef0a9a8d|1|Randomized protocol|123|Temperature decreased by 6 percent.|
|5|875db631|1|Model simulation|124|No significant difference in temperature.|

1、3、4 报告降温，2、5 没发现显著差异。后者限定了结论的适用范围，不能推导出相反方向的效应。研究设计不同，也不宜直接合并百分比。五篇中每个样本量都经文本复核并在原文位置写入高亮。

### 中断和权限

- 100 篇整理任务在 Windows Zotero 10.0.11 的原生键组进度 1 时取消，含恢复的写入耗时 79.507 秒，按任务撤销耗时 61.572 秒。Better BibTeX 组在进度 3 时取消，分别为 93.653、57.241 秒。两组均检查了回执和原生条目。
- 在 20 份笔记和 3 项 DOI 更正的后台任务运行时强制终止隔离的 Zotero 进程。重启后在 8.0.4、9.0.3、10.0.11 分别读到 9、8、8 份已提交笔记。三个版本都成功恢复原任务并复用原标识重试。最终每篇恰有一份笔记，两条 DOI 更新，一条因冲突保留人工值。手改第一份笔记后撤销 21 项，手改笔记及冲突 DOI 均未覆盖。
- 在两个群组放入同键、同 DOI、不同笔记和批注的合成条目。分别限制连接，再在导出和后台任务进行中撤权。检查计数、收藏夹、导出、图谱、缓存和重启后旧授权拒绝。使用另一连接读取证据、OCR、任务或回执均被拒绝。撤权不能收回此前已交给客户端的数据。
- 单元测试另覆盖写前持久化失败、原生提交与回执之间的故障、撤销中断、同键不同参数、附件变更、复用现有导入、群组权限、服务未授权零派发、认证刷新、请求超时、费用状态待确认与重复发送保护。

## 实测性能

Windows x64（系统内部版本 26300）、Intel Core i5-12600KF、约 32 GiB 内存，Zotero 10.0.11。使用本地量化多语言 MiniLM 与真实回环 HTTP。下表每行各 100 次热查询，计时包含往返和首批结果。书目使用精确题名，语义工具使用默认混合模式。

|库规模|查询|中位数|P95|最慢|准确性|
|---|---|---:|---:|---:|---|
|1,003|书目|80 ms|127 ms|153 ms|100/100|
|1,003|混合|78.5 ms|279 ms|545 ms|中查英 48/50，英查中 49/50|
|10,003|书目|231 ms|259 ms|287 ms|100/100|
|10,003|混合|71 ms|136 ms|615 ms|中查英 48/50，英查中 49/50|

- 万篇库热查询两项 P95 分别低于 1 秒和 3 秒。跨语言前十命中率为 96% 和 98%，达到两个方向各 90% 的目标。独立 Node 基准中同语料仅关键词的跨语种命中均为 0/50。千篇和万篇的并发背景负载不同。
- 千篇修订包新建索引用时 96.135 秒。万篇全量冷建的 456.480 秒为上一候选包实测值。修订包在新 profile 核验并复用同一万篇库的 10,006 条索引记录，用时 5.439 秒。重启后首次查询用时 5.339 秒。万篇组主进程驻留内存采样最大值 1,286,701,056 字节，索引库及 WAL 为 9,207,808 字节，另计权重和 Zotero 数据库。
- 每个库只有三份全文 PDF，性能和命中率仅代表本组合成语料。另见[模型、分词、磁盘、重启与未命中的问题](mcp-semantic.md)。

### 禁用 MCP 时的阅读回归

在上述电脑依次启动全新的隔离 profile，每个版本各三次，均完成原科研冒烟。取各阶段三个样本的中位数。启动到文献库就绪从冒烟计时点计算，PDF 和管理器取各自阶段差值。驻留内存取 PDF 就绪时的单点，不是峰值。

|版本|库就绪|打开 PDF|首开管理器|复用管理器|PDF 就绪时驻留字节|
|---|---:|---:|---:|---:|---:|
|2.0.0|2,104 ms|966 ms|873 ms|13 ms|799,703,040|
|2.1.0|2,124 ms|979 ms|819 ms|12 ms|779,034,624|

原有 PDF 阅读、翻译投影、原生标注、引文导入、聊天和窗口复用均通过。样本量有限，时间差不能解释为稳定的性能变化。开发前还用 `pnpm run benchmark --ref 3c5c00c --output reports/performance/before-mcp.json` 记录了纯计算基线。附件上下文、分段、长文上下文、翻译分段、翻译阅读、元数据合并、元数据匹配的中位耗时依次为 37.66、16.02、33.42、35.08、17.36、1.12 和 14.70 ms。

## 兼容性与未验证项

|宿主|Windows x64 修订包|macOS|Linux|
|---|---|---|---|
|Zotero 8.0.4|启停、热升级、冲突端口、授权、两群组、设置、五篇精读与写回、引文核查、进程中断恢复、重启、离线模型通过|无设备，未测|无设备，未测|
|Zotero 9.0.3|同上。另检查英文、放大显示与键盘。早期测试重启遇到 profile 锁，等待原进程释放后复测通过|无设备，未测|无设备，未测|
|Zotero 10.0.11|同上。另测原有科研功能、六项工作流、客户端、万篇负载、联网下载和 Better BibTeX|无设备，未测|无设备，未测|

以下客户端测试均为 Windows 同机执行。CLI 测时从测试驱动启动相应客户端到首次检索完成，连接凭据已在隔离 profile 内生成。**三分钟上手目标仍缺真人从首次授权到首次检索的完整计时**。

|客户端或通道|实测范围与结果|
|---|---|
|Codex CLI 0.179.0|真实 app-server、隔离 CODEX_HOME，认证、发现全部六项 Skills、读取选区、检索、读页、异步页图、笔记及撤销通过。首次检索 763 ms。|
|Claude Code 2.1.214|真实 CLI 与本机模拟模型，独立用户设置，六项 Skills 可发现。选区、检索、读页、笔记及撤销通过。首次检索 2,684 ms。最终一轮工具错误重试 0 次。|
|通用 stdio|Windows Node 24.10.0 通过协议转发、坏令牌、宿主离线、stdout 分流和关闭 stdin 后退出。其他系统未测。|
|Claude Desktop|MCPB 清单通过官方工具校验，解包后的桥接完成回环调用和退出。缺桌面客户端，安装、配对、更新、停用与重连未测。|
|Cursor 3.33.34|在隔离目录用 CLI 添加用户级 MCP 配置，回读授权头环境变量成功。未用真实账号验证工具发现、长任务和图片。|
|ChatGPT Desktop 本机任务、Cherry Studio|已提供配置、授权和诊断指引。本机缺可联调的客户端，均未实测。共享配置不代表已在另一客户端验证。|

模型下载方面，中文环境经 ModelScope 成功，英文环境使用离线包成功。当前网络直连 Hugging Face 试验未在 300 秒内完成。服务账户、请求派发、OCR 计费、用量上限、Ollama 和 OpenAI 兼容接口采用模拟响应。未用真实付费服务、商业模型或真实群组同步账号。未测实体设备休眠唤醒、万份完整 PDF 以及各种外部服务的实际质量。没有通过公开隧道或第三方中继测试。

## 独立审查与回归

独立审查按三份清单检查了通信与停用、授权和缓存、检索、证据、对外派发、写入恢复及客户端交付，再用合成对象和宿主回读检查修订。主要修复包括端口占用和启动竞争、旧窗口覆盖新授权、轮换后本机回执丢失、导入标识冲突、撤销附件只处理归属明确的副本、选区与游标跨重启重放、收藏夹与条目类型区分、PDF 版本和坐标不完整时的定位限制、服务端点或账号变更以及 OCR 核费结果传递。对审查后的变更重新构建并以修订包执行上述回归。

- `pnpm test` 通过 161 个测试文件，1,173 项测试。
- `pnpm run lint` 通过。`pnpm run build` 完成类型检查、打包和制品验证。
- `pnpm run smoke:research` 的原有 19 项通过。MCP 专项按上表分 profile 运行。
- 固定构建时间和相同依赖后连续两轮 XPI、MCPB、stdio、Skills、两个摘要文件及构建元数据逐字节一致。离线权重包独立重复打包的 SHA-256 也一致。以上为同一台机器上的可复现性验证。

## 复验与回退

使用 Windows x64、Node 24.10.0、pnpm 10.19.0 和仓库锁文件。在仓库根目录打开 PowerShell，`$Zotero` 指向目标版本的 zotero.exe。脚本为每次测试创建新的 profile 和 dataDir。多实例需指定不同的空闲回环端口。`--keep-temp` 只适用于本机排查，保留的合成令牌、资料和日志不要提交。传入的 Better BibTeX 包应另行从可信来源获取。

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm run lint
$env:SOURCE_DATE_EPOCH='1797811200'
pnpm run build
$Xpi=(Resolve-Path 'release/zotero/v2.1.0/jadense-in-zotero-v2.1.0.xpi').Path
pnpm run smoke:research "$Zotero" --xpi "$Xpi"
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-lifecycle --mcp-settings --mcp-scope --restart --timeout-ms 420000
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-clients --timeout-ms 240000
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-crash --restart --timeout-ms 240000
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-citations --mcp-workflows --timeout-ms 480000
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-citations --mcp-workflows --item-management-addon "$BBT" --timeout-ms 480000
node scripts/mcp-semantic-package.mjs --mirror
pnpm run smoke:research "$Zotero" --xpi "$Xpi" --mcp-only --mcp-semantic-dir reports/performance/jadense-minilm --mcp-semantic-offline --restart --timeout-ms 300000
```

在生命周期命令中加 `--upgrade-from <2.0.0 XPI 路径>` 检查不重启升级。加 `--appearance-language en-US --display-scale 1.5 --screenshots` 检查放大显示。普通科研冒烟可加 `--measure-local` 记录冷启动和阅读器阶段。实际 CLI 测试需安装 Codex CLI、Claude Code 和同一批 MCPB、stdio、Skills 制品。使用临时用户目录和本机模型替身。万篇语义测试见[独立说明](mcp-semantic.md)。

安装、授权、六项工作流与恢复步骤见[中文](local-mcp.md)和[English](local-mcp.en.md)。模型可清理重建，文献撤销需保留原操作日志。停用或升级插件前应先确认长任务状态，并在回退前保留旧版 XPI、配置和数据备份。安装制品和验收日志留在本机。
