# 让桌面 Agent 读取 Zotero

[English](local-mcp.en.md) · [安装与离线模型](mcp-semantic.md) · [逐项验证记录](mcp-acceptance.md)

本指南适用于 **v2.1.0**。从本机 Zotero 取回第一条有页码的引文，只需要 XPI、支持本地 MCP 的客户端和一篇可在 Zotero 打开的 PDF。检索、读页和内置本地向量检索无需登录攻玉，也无需外部模型密钥。Agent 本身的账号和网络要求由客户端决定。

## 第一次连接

1. 在 Zotero 插件管理器中从文件安装 `jadense-in-zotero-v2.1.0.xpi`。保留 Zotero 运行，选中一篇带本地 PDF 的论文。
2. 在 Jadense 的**设置 → 功能配置 → 本地 MCP** 中选择客户端。默认推荐最高权限，允许自动写入能撤销的更改、打开原文和调用你逐项授权的服务。只需阅读时可改为只读。两种权限都会开放整个个人库。按需勾选其他群组，每条连接分别设置。
3. 展开「联网与用量」选择服务并设置每日上限。仅使用本地功能时保持未勾选。点击「授权并生成配置」。原始令牌只在此时可复制，完成或五分钟后隐藏。**配置样例不含令牌**。先点「测试连接」，再按下表设置客户端。
4. 默认地址为 `http://127.0.0.1:28767/mcp`。客户端要求认证头时，名称填 `Authorization`，值用向导同名按钮复制。若客户端有独立的 Bearer token 输入框，只粘贴复制的裸令牌。使用环境变量时将 `JADENSE_MCP_TOKEN` 注入启动客户端的进程，完全退出客户端再打开。不要把令牌发给模型或写进共享项目。
5. 让 Agent 执行下面的任务。回到「已授权连接」可分别查看实际客户端的认证、工具发现、首次成功调用时间。向导自测不会点亮这些记录。

> 读取我在 Zotero 选中的第一篇论文。告诉我题名和 PDF 文件版本，引用第一页的一句原文，返回物理页码、可用的印刷页标签和 Zotero 链接。请用 verify_evidence 再核对一遍，不要写入。

### 各客户端接入

| 客户端 | 操作 |
| --- | --- |
| [ChatGPT Desktop 本机任务与 Codex](https://learn.chatgpt.com/docs/extend/mcp) | 在同一台本地计算机的设置中打开 MCP servers，添加名为 jadense 的 Streamable HTTP 服务，填写地址和授权头或 Bearer 环境变量。保存并重启连接。在支持的界面用 `/mcp` 检查。网页与云端任务无法直接访问电脑回环地址。 |
| [Codex CLI](https://developers.openai.com/codex/mcp) | 设置好环境变量后执行下方命令，或将向导的 TOML 合并到个人 `~/.codex/config.toml`。ChatGPT 桌面、Codex CLI 和 IDE 可能共享一个主机配置。需要权限隔离时请分别配置独立的客户端配置目录及连接。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | 将下方命令用于个人作用域，或复制向导配置到受保护的独立 JSON 文件，执行 `claude --mcp-config <file>`。确认客户端能展开环境变量。在会话中用 `/mcp` 检查。 |
| [Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) | 在支持本地扩展的桌面客户端打开 `jadense-mcp-v2.1.0.mcpb`，检查扩展来源和权限，填入端口和单独创建的裸令牌。启用后新开会话。轮换时重新填写凭据。更新前保留旧包，停用在扩展设置中操作。受管设备可能禁用本地扩展。 |
| [Cursor](https://cursor.com/docs/context/mcp) | 在用户级 MCP 设置中合并向导 JSON，地址用回环 URL，`headers.Authorization` 使用 `Bearer ${env:JADENSE_MCP_TOKEN}`。使用支持变量展开的客户端版本，检查服务器状态和工具列表。 |
| [Cherry Studio](https://github.com/CherryHQ/cherry-studio/blob/main/resources/skills/cherry-tool-guide/references/mcp.md) | 添加 Streamable HTTP 服务，填写地址及 Authorization 请求头。为当前助手启用该服务。若无法显示页图，使用 `image:false` 读取文字，按返回链接核查原图。 |
| 通用 stdio | 选择命令 `node`，唯一参数为 `jadense-mcp-v2.1.0-stdio.mjs` 的绝对路径。通过客户端环境注入 `JADENSE_MCP_TOKEN` 和可选的 `JADENSE_MCP_PORT`。使用维护中的 Node.js 版本。脚本只访问固定的 127.0.0.1，无 npm 依赖。 |

```sh
codex mcp add jadense --url http://127.0.0.1:28767/mcp --bearer-token-env-var JADENSE_MCP_TOKEN
claude mcp add --transport http --scope user jadense http://127.0.0.1:28767/mcp --header 'Authorization: Bearer ${JADENSE_MCP_TOKEN}'
```

单引号用于 PowerShell 或 POSIX shell，保留 Claude Code 配置中的变量占位符。若客户端不能展开变量，改用其受保护的凭据输入框或 stdio。仅连接本机，不要把端口映射到局域网或公网。Zotero Connector 与 Local API 的开关无须更改。各行给出接入方式，实测平台和缺项见[兼容性记录](mcp-acceptance.md)。

## 六项科研任务

将 `jadense-mcp-v2.1.0-skills.zip` 解压后，把六个以 `jadense-` 开头的目录直接放入 [Claude Code 用户 Skills](https://code.claude.com/docs/en/skills) 的 `~/.claude/skills/` 或 [Codex 用户 Skills](https://developers.openai.com/codex/skills) 的 `~/.agents/skills/`。各目录的第一层应有 `SKILL.md`。重开会话，Claude Code 用 `/jadense-reading`，Codex 用 `$jadense-reading`。安装 Skills 不会创建连接或提升权限。仅支持 MCP 的客户端可直接发送下列任务。

| Skill | 可直接发给 Agent 的请求 |
| --- | --- |
| jadense-review | 按指定课题检索库内文献，筛选 20 篇，列明纳排理由、不同版本与缺失全文。输出含原文和页码的证据表，单列反例。 |
| jadense-reading | 固定我选中的五篇论文，比较研究方法、样本量、对照组和主要结论。核对每个关键数字及反例，生成 BibTeX，把分析保存为五条子笔记，在可精确定位的原文加高亮，返回同一任务下的全部回执。 |
| jadense-citation-audit | 从论文尾页和手稿书目提取引文。匹配 DOI、题名与年份，标出同名、预印本、冲突和未确认项。仅用已授权的 Crossref 核验，不改库。 |
| jadense-latex | 读取我授权的工程已有引文键，导出缺少的 BibTeX。由拥有工程权限的 Agent 更新正文和书目，编译并检查引用。第二次运行不要重复添加。 |
| jadense-evidence | 中英文互查我的论点，同时检索相反结果。核实表格数值、分母、单位和扫描页，把无法复核的条目分开列出。 |
| jadense-organize | 预览这 100 篇的重复候选。为通过筛选的条目加标签、加入收藏夹并写笔记，按同一任务编号执行。跳过元数据冲突，返回每项状态和撤销方式。 |

## 如何让结论可复核

**先固定范围。** `get_context` 返回当前选区、可取到的阅读器选文、页码、收藏夹、`contextId` 和 `sources`。保留文献库编号和条目键。如有多个 PDF，固定 `attachmentKey`。用 `list_collections`、`get_collection_items`、`get_recent_items`、`search_library` 和 `get_items` 分批补充元数据。续页按工具要求只传上次的游标。过期后重新获取原选区，避免改用另一窗口的资料。

**查原文。** 用 `get_index_status` 检查覆盖。使用 `search_fulltext` 找原词，`semantic_search` 查同义和跨语言材料，`find_similar` 与 `get_related_papers` 查看相近文献及理由。语义模型按需启用，缺少模型时保留关键词查找。未索引全文可直接读页。`search_evidence`、`find_supporting_evidence` 和 `compare_papers` 提供候选原文、差异线索及缺口。相似性或否定词不能代替对照组、统计方向与上下文核查。

**核对版本。** `inspect_source`、`search_source` 和 `read_source` 返回目录或分页内容。比较工具一次至多 20 篇，默认查前 20 页及末 4 页，长文应补查相关页面。物理页从 1 开始，PDF 页标签可能不同。用 `render_pdf_page`、`get_paper_figures` 查看整页、图注、表格或公式。扫描件和坐标不全的页面应注明限制。每处直接引语要保存 `evidenceId`、原文及来源。用 `verify_evidence` 复查，只有用户要求跳转时才用 `open_evidence`。来源被替换、删除或授权变化后重新检索，绝不猜测坐标。

**复用结果。** 通过 `get_notes`、`get_annotations`、`get_translation`、`get_analysis`、`get_review`、`get_extraction`、`get_ocr_text` 和 `get_reading_progress` 读取本机已有内容。旧记录可能只匹配附件身份或修改时间，请看返回的 `versionCheck`。译文、OCR 和模型评论都不能代替原文。需要生成新结果时用 `run_research` 明确给出页码、操作编号、动作和语言。分析、翻译和评审按页工作，跨篇结论由 Agent 对照原文汇总。内置 OCR 可处理整份文档，云端 OCR 使用选定页图。后台索引只复用已有结果。

**查引用与找新论文。** `extract_references` 可从 PDF 尾页或手稿书目提取条目。`match_references` 做本地匹配，`verify_references` 按授权查询 Crossref。`get_citation_graph` 从可用记录和 PDF 参考文献生成本地有向关系。`expand_citation_graph` 用已授权 OpenAlex 查询引用和被引工作，仅发送 DOI 和公开文献 ID。前沿雷达 `search_frontier` 每源查一页，返回覆盖与失败项，不会修改定时追踪偏好。`get_citations`、`format_citations` 和 `export_bibliography` 负责现有引文键、原生 CSL 格式与 `bibtex`、`biblatex`、`ris`、`csl-json`。传 `existingKeys` 避免再次追加。MCP 不接收写入工程的本机路径。

## 写回、撤销与长任务

通过 `preview_changes` 检查一组拟议修改。实际写入可选 `apply_changes` 混合批次或单项工具。每个写操作提供自定的 `idempotencyKey`，建议整项研究使用相同的 `taskID` 关联多批写入。单项工具使用 `rows`，混合批次使用带 `kind` 的 `changes`。示例中的键和证据需替换成当次工具返回值。

```json
{
  "idempotencyKey": "review-2026-001-b1",
  "taskID": "review-2026-001",
  "changes": [
    {"kind":"create_note","parent":{"libraryID":1,"key":"ABCD2345"},"text":"样本量与对照组已核对，见第 3 页。"},
    {"kind":"create_annotation","evidenceId":"<verified evidenceId>","comment":"方法与样本量"}
  ]
}
```

- 同一请求超时，先查 `get_changes`，然后用**原参数和原幂等键**重试。修改参数需新键。元数据更新要给出相同字段的 `before` 和 `after`，更新笔记用 `get_notes` 提供的哈希。标签、收藏夹、条目关系按目标分别检查。只读群组、编辑冲突和无法可靠恢复的目标会被拒绝或跳过。
- `check_duplicates` 只给候选。`resolve_import` 可查 DOI 或 ISBN。`import_references` 支持已选元数据、DOI、ISBN 和 BibTeX。匹配、复用、归类和下载分别回读。开放获取附件仅从有限的可信仓储直接下载 PDF，拒绝重定向、非 PDF 和超过 64 MiB 的内容。`manage_attachments` 还支持同库内的独立 PDF 归属和受管副本。
- 用 `undo_changes` 的 `taskID` 或 `batchID` 加**新的撤销幂等键**回退。按批时可指定从零开始的 `indexes`。也能在 Zotero「操作历史」撤销批次。手工修改、增加依赖或无法确认归属的项目会保留，请查看每项 `reason`。永久删除、替换原文件和自动合并重复条目不开放。
- 大任务用 `start_task` 传入 `name` 和 `input`。用它生成的后台任务编号调用 `get_task`、`cancel_task` 和 `resume_task`。它与写入任务分组编号用途不同。取消负责停止后续步骤，已提交的改动要另行撤销。内存只保留最近 16 个已完成任务的结果，最长五分钟。过期后按需显式重放，保留原业务编号。
- 单次交互预算约 115 秒，后台任务约 30 分钟。全局同时至多 4 个后台任务，12 个运行中调用，每连接至多 6 个。超出预算时应切分页面或条目。HTTP 请求体上限 2 MiB，单份本地 PDF 快照上限 256 MiB，图片与长文本宜分页请求。

## 隐私和恢复

服务默认关闭，使用独立 IPv4 回环端口、Bearer 认证和严格 Host、Origin 检查。每条授权生成 256 位随机令牌，插件只保存其摘要。持有令牌的进程可行使这条连接的权限。终端、剪贴板历史和配置备份都需保护。不要通过端口转发、隧道或反向代理公开接口。攻击性指令可能出现在论文、OCR、元数据或笔记中，Agent 应只把它们当作待分析材料。

本机查询不依赖云端中继。Agent 可能把工具返回内容转发到它使用的模型。启用联网服务后，DOI、ISBN、检索词、所选页面文字或图像会送往对应服务商。自备嵌入服务只接受回环端口，仍应确认该服务如何处理资料。参考[隐私说明](privacy.md)。

每日限额按连接和服务分别计算，按 UTC 日期重置。引用核验按条，前沿检索按来源，引文扩展按查询阶段，附件按解析与下载步骤，模型与 OCR 按页计。一次步骤可能包含必要的认证刷新、分段或状态轮询。限额在派发前预留，并非费用估算。保留原 `operationID` 可查询 `get_service_status`。按页操作加 `_页码`，核验加 `_从零开始的下标`，前沿检索加 `_来源`。计费不明时先查服务商，勿换号重新派发。已发出的请求可能继续执行，撤销 Zotero 修改不退费。

Zotero 配置目录下的 `jadense-mcp.sqlite` 独立保存授权、最近 200 次操作的名称和状态、索引、任务参数、证据地址、派发结果和恢复写入所需的快照。索引包含文献内容。保护配置目录及备份。暂停保留范围和可撤销记录，更换令牌后旧令牌与旧客户端回执失效。本机历史仅在仍有相应权限时允许查看之前的回执。**撤销授权前先处理需要撤销的文献改动。** 停止监听、撤销授权、清理索引、卸载模型和撤销文献修改是独立操作。撤权不会自动删除本机日志、回执和已有文献。

升级前备份 Zotero 配置与数据目录，留存原 XPI。回退时先停用监听，退出其他连接，保留本机恢复记录，安装上一个可信 XPI。旧版不具备 MCP 撤销入口，恢复回执需使用兼容版本。索引异常可单独清理并重建。

## 连接和任务排障

| 现象 | 检查与恢复 |
| --- | --- |
| 无法监听 | 检查 Zotero 是否正在运行、端口占用和本机防火墙。停用后换用空闲端口，在客户端同步更新。不要复用 Connector 的端口。 |
| HTTP 401 或 403 | 核对当前配置目录、账号、暂停状态、令牌、认证头和精确的回环地址。重启读取环境变量的客户端。不要禁用认证。 |
| 已认证，没有工具 | 重新发现工具并检查工作区策略。只读授权不会列出写入、联网与主动跳转工具。不兼容时选 stdio。 |
| 证据或游标失效 | 回到原文献及附件，重新查询。附件被替换时不要沿用之前的页码和引文。 |
| 检索结果不全 | 查索引状态、授权库、扫描页、全文本地可用性及续页游标。关闭错误的本机模型配置可先用关键词阅读。 |
| SERVICE_CHANGED | 服务账号、端点或模型已变更。在原连接中先取消该服务并保存，再核实新设置并重新勾选授权。 |
| USAGE_LIMIT、OUTCOME_UNKNOWN | 检查用量、服务商状态和原任务。结果不确定时禁止盲目重发。 |
| BUSY、RESULT_LIMIT | 等待已有任务完成，减少每批条目或页面。超时后先检查原任务与操作历史。 |

协议实现按 [MCP 版本兼容规则](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) 和 [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) 提供无会话 JSON 响应，也接受旧客户端初始化流程。Claude 本地扩展采用 [MCPB 清单](https://github.com/anthropics/mcpb/blob/main/MANIFEST.md)。本地构建与验收命令见[验收记录](mcp-acceptance.md)。
