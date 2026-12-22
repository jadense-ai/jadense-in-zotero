# 更新说明 / Changelog

## 2.1.0 — 2026-12-22

- 适配 Zotero 11 的文库标签页、独立阅读器和凭据存储。在多个文库标签页之间切换时，条目操作保留发起操作时的选区。
- 新增本地 MCP。按客户端授权文库和操作权限，可检索文献、按页核对 PDF 引文、管理笔记，并可选用本机语义检索。
- 更新提示和离线引擎安装帮助保留 GitHub、夸克网盘两个下载入口。
- Added Zotero 11 support for library tabs, detached readers and credential storage. Item actions keep the selection from the originating tab.
- Authorized local MCP clients can search libraries, check PDF citations by page and manage notes. On-device semantic search is optional.
- Update and offline engine dialogs now offer GitHub and Quark Drive downloads.

## 2.0.0 — 2026-12-21

- 界面新增繁體中文、日本語、한국어，补齐英语引导与帮助。显示语言、AI 输出语言和默认翻译目标语言可分别设置，保留单篇文献的翻译方向和既有历史。
- 新增四种自带密钥服务商预设。配置新连接时不会沿用其他服务商的密钥。新增英文安装、操作、隐私和引擎指南，以及带字幕的演示视频。README 默认以英文展示，可切换至中文、日文或韩文。
- Added Traditional Chinese, Japanese and Korean interfaces, independent language settings, and localized onboarding. Per-paper translation choices and saved content are preserved.
- Added provider presets with separate credentials, English setup and privacy guides, and a captioned walkthrough. The README opens in English and is also available in Chinese, Japanese and Korean.

## 1.2.0 — 2026-12-21

- 新增 WebDAV 云同步试用功能，默认关闭。登录同一 Zotero 个人账号的桌面端可通过同一个 HTTPS 网盘目录同步已完成的问答、标题、置顶、归档及个人库文献定位。旧对话与自定义快捷指令分别选择同步。
- 默认沿用 Zotero 已验证的 WebDAV 配置，也支持独立连接和不同电脑使用不同应用密码。中国科技云数据胶囊的新空间采用 ZIP 格式。
- 跨设备并行续聊时保留冲突分支，删除会话后其他设备保留归档副本；支持手动同步、暂停、断开和空间清理。附件、图片、模型配置与凭据留在本机。新空间正文由网盘权限保护，可被有读取权限的人查看。

- Optional WebDAV sync (preview, off by default) keeps completed chats, titles, pin/archive state, and personal-library source links available across desktops signed in to the same Zotero account. Older chats and custom quick commands have separate opt-in controls.
- Reuse Zotero's verified WebDAV connection or configure a separate one, with different app passwords on each computer. New CSTCloud Data Capsule spaces use ZIP files.
- Concurrent replies keep separate branches, and deleted chats are archived on other devices. Sync manually, pause, disconnect or clear the space. Attachments, images, model settings and credentials stay local. New cloud records are readable by anyone with folder read access.

## 1.1.1 — 2026-12-14

- 长对话接近模型输入上限时，插件会在本机摘录早期目标和相关内容，尽量保留最近的完整问答。压缩只影响本次发送，完整历史仍保存在本机，也不会为压缩额外调用模型。
- 连续查阅文献时，优先读取与问题相关的段落，并复用本轮已读内容。达到检索或页图上限后，仍可在剩余空间内读取正文。回复下方会区分完整读取、部分读取、仅搜索和已查看的页图。
- 文献解析合并高频进度刷新，按需加载解析笔记，并加快大量批注的原句校验。查看历史版本时，新进度不会切走手动选定的版本。
- 解析中断后，若模型在补齐时明确确认没有遗漏，插件会沿用已核验的结果。自动重试达到上限后保留进度，可手动继续。

- When a conversation nears the model’s input limit, the plugin selects relevant excerpts locally and keeps recent exchanges together when possible. This uses no extra model call and leaves the full local history intact.
- Chat prioritizes relevant passages and reuses material read during the current turn. It can still read text after reaching the search or page image limit. Coverage distinguishes full and partial reads, searches, and page images.
- Paper analysis batches progress updates, loads notes on demand, and checks large sets of annotations faster. New progress leaves a manually selected historical version in view.
- After an interruption, analysis keeps verified results if the model explicitly confirms that nothing is missing. When automatic retries run out, progress is saved for manual resumption.

## 1.1.0 — 2026-12-11

- 新增默认关闭的「产品改进计划」：可在入门完成页或「设置 → 常规」开启，匿名上报功能使用次数、结果状态、量化耗时、版本环境与脱敏错误码。独立随机安装 ID 与账号隔离，关闭时清除并在再次开启后重新生成；设置页可预览本地样本。
- 提升文献解析对非标准模型输出的兼容性：可整理 Markdown、纯文本、LaTeX 转义、思考标签、包装对象以及字段和分类别名。含可读内容的分块不再因缺少完整 JSON 而反复重试或被丢弃，PDF 批注仍只写入经过本地原句校验的条目。
- 流式响应在收到有效完成事件后忽略尾随的非法事件或调试文本，并兼容缺少空行分隔、空结束原因和大小写变体，减少已完成输出被误判为解析失败的情况。
- 区分流式事件解析错误与译文结构错误；诊断仅记录响应帧形态、长度和不可逆摘要，便于排查且不保存正文、密钥或本机路径。

- Add an off-by-default Product Improvement Program in onboarding or **Settings → General**. It reports anonymous feature counts, outcomes, coarse duration buckets, version environment, and sanitized error codes. A separate random install ID is isolated from your account, cleared on opt-out, and regenerated after re-enabling; a full sample payload is available in Settings.
- Improve paper analysis compatibility with non-standard model output, including Markdown, plain text, LaTeX escapes, thinking tags, wrapper objects, and field or category aliases. Chunks with readable content are no longer retried or discarded solely for lacking complete JSON, while PDF annotations still require locally verified source passages.
- After a valid completion event, streaming responses now ignore trailing malformed events or debug text and tolerate missing blank-line separators, empty finish reasons, and casing variants, reducing false parse failures for completed output.
- Distinguish stream-event parse errors from translation structure errors. Diagnostics record only response-frame shape, length, and one-way digests, making failures easier to triage without storing content, credentials, or local paths.

## 1.0.1 — 2026-12-11

- 划词默认保留 Zotero 原生工具条，并追加翻译与引用；可在阅读偏好中切换为单行工具条，保留高亮、下划线与颜色偏好。
- 修正选区边界、跨行与跨栏批注矩形及浮窗定位；对照翻译和简阅改善自动缩放、滚动联动、模式切换与退出后的阅读器恢复，选文时暂停同步干扰。
- 校准中文 PDF 文字层字宽，并在屏幕 DPI 变化时刷新译文视图、保留阅读位置。
- 修正本机 OCR 对非零 CropBox 和旋转页面的坐标投影；新翻译使用当前提取版本，已有 Markdown 继续保留，旧版坐标成果可重新翻译更新。

- Keep Zotero's native selection toolbar by default with Translate and Quote appended, or choose a single-row toolbar in reading preferences while retaining highlight, underline, and color preferences.
- Correct selection boundaries, line and column annotation rectangles, and popup anchors. Parallel PDF translation and Simple Reading improve automatic zoom, linked scrolling, mode changes, and Reader restoration while suspending synchronization during selection.
- Calibrate Chinese PDF text-layer widths and refresh translated views after display DPI changes while preserving the reading position.
- Correct local OCR coordinate projection for offset CropBoxes and rotated pages. New translations use the current extraction version; saved Markdown remains readable, and older coordinate results can be updated by translating again.

## 1.0.0 — 2026-12-10

- 新增沿波讨源：在星图、时间河和可访问列表中追溯引用，支持仅本地、离线演示和经明确授权的 OpenAlex 扩展；可定位条目、导入文献、导出图谱，并统一管理 OpenAlex 与缓存设置。
- AI 对话与文献精读改用统一流式基础层：工作台和阅读器按顺序展示思考、文献检索与页面读取步骤，恢复长对话时保留已完成过程、覆盖范围和可核对来源。
- 全界面统一浅色与深色主题：工作台、阅读器、设置、独立窗口、侧栏与浮层采用无绿色偏色的中性画布和功能性玉绿强调，改善长时间阅读的层次、对比度及键盘焦点辨识。
- PDF 对照翻译同步当前阅读器主题，选文工具栏保留批注样式并适配译文尺寸；沿波讨源在缩放和平移大型图谱时保持响应。
- 文献解析默认跟随对话模型；从旧版升级到 1.0.0 时会在首次启动恢复一次勾选，之后仍可手动关闭。

- Citation Lineage adds a constellation, chronological timeline, and accessible list for tracing references. Use local or offline data, or opt in to OpenAlex expansion; open saved items, import papers, export graphs, and manage OpenAlex and cache settings in one place.
- Chat and literature reading share a streaming timeline that shows reasoning, source searches, and page reads in order. Restored long chats keep completed process steps, coverage, and verifiable sources.
- A unified light and dark theme now spans the workspace, reader, settings, standalone windows, sidebars, and overlays, with neutral surfaces and functional jade accents for clearer long-session hierarchy, contrast, and keyboard focus.
- Parallel PDF translation follows the live Reader theme, the selection toolbar retains annotation styles and adapts to translation size, and large Citation Lineage graphs stay responsive while zooming or panning.
- Paper analysis follows the Chat model by default. Upgrading to 1.0.0 restores this setting once on first launch; you can turn it off again afterward.

## 0.8.5 — 2026-12-09

- 工作台与 PDF 阅读器统一聊天消息样式，生成状态和中断提示更清楚；长对话在滚动时按需显示复杂历史消息，降低内存占用。工作台「帮助」中的「错误诊断」与其他选项统一靠左。
- 文献解析连续 5 分钟没有收到可用结果文本时会停止等待，已完成分块保留，可手动继续，无须从头重做。
- 定时导出、PDF 上传恢复、大纲待下载和发现前沿改用本机数据库保存，并在写入前检查 Zotero 字段和附件大小；本机保存不代表云端同步完成。
- PDF 对照翻译和简阅可单独删除历史版本，不影响已导出的副本；旧版本清理会保留最新可读成果、未完成任务及当前正在阅读的版本。

- Chat uses a consistent layout in the workbench and PDF reader, with clearer generation and interruption states. Long chats use less memory, and Error Diagnostics now aligns with the other Help items.
- Paper analysis stops waiting after five minutes without usable result text. Completed chunks are kept so you can resume without starting over.
- Scheduled exports, PDF upload recovery, pending outlines, and Frontier Radar use a local database. Zotero field and attachment limits are checked before saving.
- Delete individual PDF translation and Simple Reading versions without removing exported copies. Cleanup keeps the latest readable result and protects unfinished and open versions.

## 0.8.4 — 2026-12-07

- 攻玉文本生成改用标准 `/v1` 接口，与自带 API Key 共用模型调用入口；聊天、翻译、文献解析、分类与发现前沿使用一致的模型和思考档位配置。
- 攻玉模型选择器只展示具体模型，旧版 Auto 和路线选择自动迁移；保留已选具体模型、思考档位及并发、RPM 和组批容量设置。
- 翻译和解析中断后按本地已完成内容续作；余额不足或权限受限时停止并保留已完成分块，处理后可手动继续补足缺失内容，解析汇总失败无需重做已完成分块。重连账号或轮换密钥不再使已有任务内容失效。
- 区分授权失效、余额不足和模型权限限制的提示，限流重试遵守服务端等待时间；停止任务或关闭窗口会中止本机请求。

- Jadense text generation now uses standard `/v1` endpoints and shares its client with BYOK, keeping model and thinking settings consistent across chat, translation, paper analysis, classification, and Frontier Radar.
- The Jadense model picker lists concrete models and migrates legacy Auto and route selections while preserving specific models, thinking effort, concurrency, RPM, and batching settings.
- Translation and analysis resume from locally completed content. Balance and permission errors stop work while preserving completed chunks; after resolving the issue, manually continue to fill missing content without repeating completed analysis chunks. Reconnecting or rotating keys no longer invalidates task content.
- Errors distinguish expired authorization, insufficient balance, and model access restrictions. Rate-limit retries honor the server's wait time, and stopping a task or closing its window aborts the local request.

## 0.8.3 — 2026-12-07

- 划词翻译浮窗改用紧凑双行标题：标题行显示生成进度，语言选择与「重新翻译 / 停止」合并为一行；完成后可直接重新翻译。
- 浮窗默认随译文和原文展开自动调整高度，最高 560px；手动拖动上下边缘后会记住固定高度，位置与宽度偏好继续保留。
- 点击浮窗外部会收起并取消尚未完成的翻译；图钉继续保持浮窗打开，关闭与 Esc 行为不变。

- The selection translation panel now uses a compact two-row header: streaming status shares the title row, and language selectors share one contextual Retranslate/Stop action.
- The panel grows with streamed output and source text up to 560 px by default; after a vertical resize it remembers a fixed height while keeping position and width preferences.
- Clicking outside dismisses the panel and cancels unfinished translation. Pinning keeps it open, while Close and Escape remain available.

## 0.8.2 — 2026-12-07

- 新增「检查文献条目」：从 Zotero 选区或收藏夹检查字段问题，按 DOI、Crossref、DataCite、DOAJ 和 Zotero 转换器查询候选，预览后应用所选字段，并可按批次撤销。
- 条目管理支持同库疑重、独立 PDF 与本地附件匹配、Zotero 导出转换器、持续导出，以及空引文键预览、写入和撤销。联网检索仅在确认后发送书目信息。
- 阅读器 Jadense 菜单新增「PDF 大纲」：可编辑标题、目标页码、层级和顺序，保存带大纲的副本或写回原 PDF，并从本机备份恢复。
- 工作台、阅读器与原生设置改用统一的 `jadense-settings.sqlite` 配置库，BYOK 密钥、订阅、攻玉账号和云 OCR 凭据改由 Zotero 密码管理器保存；首次升级自动迁移已有配置。文献解析的 BYOK 请求继续使用用户配置的输出上限，而非仅用于输入规划的估算值。
- AI 对话改为按需查阅文献：首包只发送来源清单，模型通过原生工具在本机检索、读取页面或查看页图，并在回答下显示实际覆盖范围与可跳转引用。

- Check literature items from a Zotero selection or collection, review local findings and DOI / Crossref / DataCite / DOAJ / Zotero translator candidates, apply selected fields, and undo changes in batches.
- Find possible duplicates, match standalone PDFs or a local folder to attachments, export with Zotero translators including recurring exports, and preview, write, or undo empty citation keys. Online lookup sends bibliographic data only after confirmation.
- Edit PDF bookmarks from the reader's Jadense menu, including titles, destination pages, hierarchy, and order. Save a copy, replace the source PDF, or restore the local backup.
- Store shared workbench, reader, and native-settings preferences in `jadense-settings.sqlite`. BYOK keys and account, subscription, and cloud OCR credentials now use Zotero's password manager, with automatic migration on upgrade. BYOK paper analysis requests again honor the configured output limit instead of the input-planning estimate.
- AI Chat now reads literature on demand. The first request contains only a source list; native tools search, read pages, or view page images locally, and each answer shows the actual coverage and traceable citations.

## 0.8.1 — 2026-12-05

- ChatGPT 订阅接入可查看 Codex 已用比例、重置时间和可用积分，支持手动刷新。
- 修复订阅模型目录遗漏仅向订阅用户开放的模型。模型列表保存在本机，手动刷新失败时保留上一次成功读取的列表。

- View Codex usage, reset times, and available credits in your ChatGPT subscription settings, with an option to refresh usage.
- The catalog now includes subscription-only models. It saves the last successful model list locally and keeps it available if a manual refresh fails.

## 0.8.0 — 2026-12-05

- 新增 ChatGPT 订阅接入。通过浏览器授权后，插件自动读取账号可用模型，可在模型选择器中用于对话、翻译和文献功能。
- 文献分类改用 AI 对话的默认文本模型。发现前沿可单独选择模型，用于相关性初筛、中文检索词翻译和可选 AI 评价。
- 入门教学增加交互式功能演示，可先选择想尝试的功能，再按需配置模型、翻译服务或本机引擎。
- 划词翻译完成后，点击浮窗外可收起，也可用图钉保持打开。工作台与设置页统一了主按钮和主题强调色。

- Connect a ChatGPT subscription in your browser. The plugin loads your available models for chat, translation, and literature features.
- Paper classification uses the default chat model. Frontier Radar has its own model selection for relevance screening, Chinese search-term translation, and optional AI reviews.
- The interactive tutorial previews features and guides you through the model, translation service, or local engine setup for the features you choose.
- Click outside a completed selection translation to dismiss it, or pin the panel to keep it open. The workbench and settings share an accent color and primary button styling.

## 0.7.0 — 2026-12-04

- 对话历史迁入本地数据库，可搜索标题与正文、跳转到命中的消息，并置顶、归档、批量归档或还原对话。首次升级会导入旧版仍保留的记录。
- 对话快捷指令新增管理页面，可排序、复制所选提示词和批量删除。
- 阅读器支持翻译 PDF 大纲，可手动触发或配置自动翻译，编辑并保存译文，以及切回原文。
- 攻玉模式和每日签到集中在「设置 → 连接攻玉」。

- Search local chat titles and messages, jump to matches, pin chats, or archive and restore them in batches. The first upgrade imports available chat history.
- Reorder chat quick commands, copy selected prompts to the clipboard, and delete commands in bulk from their settings page.
- Translate PDF outlines manually or automatically, edit and save translations, and switch back to the original titles.
- Find Jadense mode and daily check-in under **Settings → Connect Jadense**.

## 0.6.24 — 2026-12-02

- 工作台与阅读器共享 AI 对话快捷指令。可使用四条内置示例，也可保存自己的提示词，点击后填入当前草稿。
- 文献解析默认按模型容量处理全文，超长文献分块后汇总。也可选「抽样截断」以节省用量，结果会注明覆盖范围。整篇批注默认建议 30 条，清空后由模型决定。
- 攻玉账号统一使用系统浏览器授权。使用旧手工令牌的用户升级后须重新连接。

- The workbench and reader share chat quick commands. Choose from four examples or save your own prompts and insert them into the current draft.
- Analyze papers in model-sized sections or sample passages to save tokens. The default suggestion is 30 annotations per paper.
- Jadense accounts now use browser authorization. If you used a manual token, reconnect after upgrading.

## 0.6.23 — 2026-11-30

- 入门教学新增功能介绍。AI 配置和文档引擎安装均可按需跳过，攻玉账号可在系统浏览器授权。
- 攻玉模型选择接入原生 Auto。旧标准和高阶路由迁为 Auto，默认选项、指定模型和 BYOK 沿用原配置。
- 中文 PDF 译文按段调整字号。已完成的中文译文可用本地缓存重新排版，无需再次调用翻译服务。

- The getting-started guide introduces the workbench and lets you skip AI setup or document engine installation. Authorize your Jadense account in your browser.
- The model picker supports native Auto. Saved standard and premium routes migrate to Auto, while default, specific model, and BYOK selections are preserved.
- Chinese PDF translations fit each paragraph individually. Reflow completed translations using cached passages without calling the translation service again.

## 0.6.22 — 2026-11-29

完整插件客户端现以源码提供，包含发现前沿、论文解析、翻译、同步和本地引擎适配。Jadense 自有客户端代码采用 Apache-2.0。 在「发现前沿 → 更多」可回放 36 条演示书目并查看 16 条入选结果。

The complete plugin client is available as source, including Frontier Radar, paper analysis, translation, sync and local engine adapters. Jadense client code is licensed under Apache-2.0. The offline demo replays 36 records and selects 16 papers.

## 0.6.21 — 2026-11-25

- 新版提示展示当前版本、可用版本、更新内容，以及百度网盘、夸克网盘和 GitHub 下载入口。中文界面优先显示网盘。
- 工作台手动检查失败时仍可打开下载渠道，网盘提取码可一键复制。

- The new-version prompt shows your current version, the available version, release highlights, and download links for Baidu Netdisk, Quark Drive, and GitHub. The Chinese interface lists the mirrors first.
- Download links remain available when a manual update check fails. Copy either mirror’s access code directly.

## 0.6.20 — 2026-11-25

- 在 Zotero 发起连接，在浏览器核对账号并确认。使用同一 Zotero 配置升级或重启后继续登录。旧版手工令牌继续按原权限和期限使用，也可切换到账号授权。
- 在攻玉网站查看已连接的 Zotero 设备、最近使用时间，并单独断开设备。
- 工作台和 Zotero 原生设置改进自带 API Key 的提供商和模型编辑，可在列表查看模型能力摘要。

- Connect from Zotero, confirm your Jadense account in the browser, and stay signed in across upgrades and restarts in the same Zotero profile. Existing manual tokens retain their original permissions and expiry and can be switched to account authorization.
- View connected Zotero devices and recent activity on the Jadense website, and disconnect devices individually.
- Edit BYOK providers and models in the workbench or Zotero preferences and see model capabilities in the list.

## 0.6.19 — 2026-11-24

- 开启证据溯源后，每处可定位的 PDF 引用显示原文角标。鼠标悬停或聚焦角标可预览原文，点击可跳回 PDF。已有回复中紧挨有效角标的旧来源和页码标签也会收起。
- 阅读器侧栏保留未发送的草稿和附件，可返回正在生成回复的会话。切换解析版本时，总结、笔记和参考文献一起切换。
- 工作台可从保留笔记跳到匹配的 PDF 批注，上传前可核对所选条目、目标和 PDF 选项，诊断列表支持复制单条脱敏记录。

- Evidence tracing now shows a marker for each cited PDF passage. Hover or focus it to preview the passage, or click to jump to the PDF. Saved replies also hide duplicate source and page labels immediately before a valid marker.
- The Reader sidebar keeps unsent drafts and attachments and lets you return to a reply in progress. Switching analysis versions updates the summary, notes and references together.
- In the workbench, open a matching PDF annotation from a saved note, review the items, destination and PDF option before upload, or copy a single redacted diagnostic entry.

## 0.6.18 — 2026-11-18

- 免密钥机器翻译新增 Microsoft Edge、Google GTX、MyMemory 和本机 LibreTranslate，保留 Bing 与 Google。
- 选文翻译和对照翻译可分别选服务。简阅与 Markdown 全文翻译沿用对照翻译的设置。
- 长文本会按所选服务的长度限制切分，保留段落顺序和已有翻译进度。

- Keyless machine translation now supports Microsoft Edge, Google GTX, MyMemory, and local LibreTranslate alongside Bing and Google.
- Choose separate services for selection and parallel translation. Simple Reading and full-text Markdown translation use the parallel translation setting.
- Long text is split to fit each service's limits while preserving paragraph order and existing translation progress.

## 0.6.17 — 2026-11-16

- 长文已逐段解析完毕后，即使最后的汇总失败，也会保留完整分段笔记，并写入能与原文核对的批注。
- 文献解析不再固定最多 32 条批注。现在可按内容自动选择，也可在设置中填写整篇论文的建议数量。
- 改进 Windows 上的 OCR 与 PDF 版面引擎准备流程，能更清楚地区分安装包损坏、系统依赖和模型缺失。
- 停用独立的全文提取入口。旧的 Markdown 仍可阅读、复制；查看历史不会重新启动提取或 OCR。

- When every source batch has finished, a failed final summary no longer prevents delivery of the complete batch notes and annotations verified against the text.
- Paper analysis no longer caps annotations at 32. Leave the count automatic or suggest a number for the whole paper.
- Windows OCR and PDF layout setup now distinguishes a damaged archive from missing system dependencies or models.
- Standalone full-text extraction has been retired. Saved Markdown remains readable and copyable without starting extraction or OCR.

## 0.6.16 — 2026-11-16

- 新增「重新解析」：卡住或未完成的任务可由用户主动放弃继续，使用当前模型创建全新解析请求。
- 将恢复未完成任务的入口统一为「继续解析」，与重新生成明确区分；旧任务放弃后不会在重启或配置变化时自动恢复。
- 保留已有解析笔记与批注，重新解析前提示可能再次消耗积分，并改善窄侧栏、大字号和浅深色下的操作布局。
- Add Reanalyze: explicitly leave a stuck or unfinished task and start a fresh analysis request with the current model.
- Label unfinished-task recovery as Continue analysis. Abandoned tasks no longer resume after restart or configuration changes.
- Retain saved notes and annotations, explain possible new charges before reanalysis, and improve action layout in narrow sidebars, enlarged text and light/dark themes.

## 0.6.15 — 2026-11-12

- 对话、文献解析与翻译按所选模型的上下文容量和输出预算安排输入；解析按容量分批处理可读全文，并保存分批进度。
- 长消息和关联来源正文完整保存在本机，请求时选取适合本轮问题的材料；覆盖不足会提示，旧版已经截断的内容无法自动恢复。
- 修复 Zotero 原生设置的布局、滚动、关闭后重开与 OCR 进度显示，改善中英文、大字号及 BYOK 思考档位弹层。
- 统一阅读器、工作台和原生侧栏的 Jadense Logo，改善浅深主题下的图标一致性。
- Plan chat, analysis and translation input around the selected model's context and output budgets. Analysis processes readable text in batches and retains batch progress.
- Keep long messages and linked source text locally in full, selecting material for the current question and reporting incomplete coverage. Text already truncated by older versions cannot be recovered automatically.
- Fix native Zotero settings layout, scrolling, reopening and OCR progress; improve Chinese/English, enlarged text and BYOK thinking controls.
- Unify the Jadense logo across the Reader, workspace and native sidebar, improving consistency in light and dark themes.

## 0.6.14 — 2026-11-04

- 新增默认关闭的「证据溯源」：开启后，AI 回复可显示行内数字引用，预览原句并跳转 PDF 对应文段；同一原文重复引用沿用编号。
- 回复操作栏新增按需展开的来源列表，区分不同论文与原文片段；改善窄侧栏、跨 PDF 定位和浮层关闭，移除旧阅读范围与页码列表。
- 新增三步互动入门教学：选择攻玉或 BYOK、主动发送「你好」、按需准备文档引擎；进度可继续，老用户不会被升级强制打断。
- 入门教学与 OCR／PDF 引擎设置提供统一离线安装帮助，包含下载渠道、两个引擎分别导入及就绪检查说明。
- Add opt-in evidence tracing: inline citation numbers preview original passages and navigate to the corresponding PDF text. Repeated citations to the same passage reuse their number.
- Add an on-demand source list in reply actions, distinguishing papers and passages. Improve narrow sidebars, navigation across PDFs and popover dismissal; remove the old reading-coverage and page lists.
- Add resumable, three-step onboarding: choose Jadense or BYOK, explicitly send Hello, and optionally prepare document engines. Existing users are not forced through the guide after upgrading.
- Share offline installation help across onboarding and OCR/PDF engine settings, covering download channels, separate engine imports and readiness checks.

## 0.6.13 — 2026-10-21

- 文献解析与 PDF 对照翻译保存任务进度；可恢复的暂时故障等待后继续，重启后恢复此前明确运行的任务，用户暂停的任务等待手动继续。已完成的模型结果只补本地保存、批注或 PDF 排版。
- 解析完成状态不再被抽样说明误标为失败；保留缺页、生成与保存错误，解析详情提供「继续解析」，并区分暂停与等待恢复。
- 选文浮窗与简阅新增 80%–200% 的独立文字大小；PDF 对照翻译新增 25%–500% 译文缩放，同步滚动开启时两侧一起缩放。调整显示不触发翻译。
- PDF 来源或配置失效时，恢复入口明确为「按当前设置重新翻译」，保留旧成果；未确认的 BYOK 请求仍提示可能重复计费。未修改文件或设置却收到配置变化提示的原始原因仍在调查，本版不宣称已解决。
- Paper analysis and bilingual PDF translation retain task progress, wait before resuming recoverable temporary failures, and restore previously running tasks after restart. User-paused tasks require manual continuation. Completed model results only need local saving, annotations or PDF typesetting.
- Sampling notices no longer mark completed analysis as failed. Missing pages and generation/save errors remain visible; analysis details offer Continue analysis and distinguish paused tasks from tasks waiting to resume.
- Add separate 80%–200% text size for selection translation and Reading mode, plus 25%–500% zoom for translated PDFs. Sync scroll zooms both PDFs together. Display changes do not request translation.
- PDF tasks blocked by source or configuration checks offer Translate again with current settings while retaining old results. Unconfirmed BYOK requests still warn about possible duplicate charges. Reports of configuration-change errors without file or settings changes remain under investigation; this release does not claim to resolve their original cause.

## 0.6.12 — 2026-10-18

- 发现前沿侧栏入口回到首页，进行与结果独立显示；进度页保留停止操作，历史在首页回看。
- 更新结果文献卡片、摘要与 AI 评价展开、原文入口和收藏／PDF 操作，改善浅深色、窄窗与字号缩放。
- 兴趣档案新增交集／并集检索模式；默认并集，帮助提示说明关键词与完整短语的匹配方式，并改善弹窗关闭图标对齐。
- Discover frontiers opens at home, with separate progress and result views, a stop action during a run and history on the home page.
- Refresh result cards, abstract/review expansion, original-paper links and save/PDF actions across themes, narrow windows and font sizes.
- Add all-keyword and any-keyword modes to interests, defaulting to any-keyword matching; contextual help explains keyword/phrase matching and the dialog close icon is centered.

## 0.6.11 — 2026-10-15

- 发现前沿更新小玉欢迎页、兴趣摘要、逐篇扫描与发现历史，修复说明段落偏左、滚动区和窄窗布局；保留来源选择、模型设置与收藏功能。
- 改进收藏 PDF 的预检、未完成上传恢复、已保存文件关联重试及逐项结果反馈；需要配套服务端支持。
- 改进简阅与 PDF 翻译的部分结果保留、停止及未确认请求提示，模型选择器统一展示 Auto 与直接模型。
- Refresh Discover frontiers with a welcome page, interests, per-paper scanning and history; fix paragraph centering, scrolling and narrow-window layout while retaining sources, model settings and favorites.
- Improve PDF upload preflight, pending-intent recovery, saved-file association retries and per-item feedback; matching server support is required.
- Improve partial translation retention, cancellation and unconfirmed-request feedback; show Auto alongside direct models in model menus.

## 0.6.10 — 2026-09-30

- PDF 版面引擎与本机 OCR 可分别选择存储位置；移动已有安装时先复制、校验并检查健康状态，失败保留原位置。
- BYOK 模型可配置并按功能选择思考档位；未明确选择时由提供商决定，已有配置继续可用。
- 首次启动 0.6.10 时，攻玉对话模型一次性改为 `qwen-3.8-flash`。BYOK 对话目的地、翻译等独立模型不变；之后的手动选择不会在重启或后续更新时再次被覆盖。
- PDF layout and local OCR engines can use separate storage locations. Moving an installation copies and verifies files and checks engine health before switching; failures keep the old location.
- BYOK models now support configurable thinking levels per feature. Without an explicit level, the provider decides; existing configurations remain usable.
- The first 0.6.10 launch sets Jadense chat to `qwen-3.8-flash` once. BYOK chat and independent feature models stay unchanged, and later manual choices are preserved across restarts and subsequent updates.
- 已正式公开发布；Windows 11 / Zotero 10.0.3 上，草稿原包通过三次冷启动、0.6.9 原位升级、简阅、引擎存储、BYOK 思考档位和原生解析侧栏专项，两种引擎通过离线安装检查。其他系统、Zotero 8/9、Zotero 10.0.4 和真实付费服务未实测。
- Released publicly. On Windows 11 / Zotero 10.0.3, the original draft assets passed three cold starts, an in-place upgrade from 0.6.9, Reading mode, engine storage, BYOK thinking and native analysis sidebar checks. Both engines passed offline installation checks. Other systems, Zotero 8/9, Zotero 10.0.4 and live paid services were not tested.


## 0.6.9 — 2026-09-30

- PDF 阅读器新增「简阅模式」：左侧保留原生 PDF，右侧显示 Zotero 提取的结构化 HTML；只有主动点击翻译才替换右侧文字，可查看部分成果、补译和历史版本。缺少所需阅读器能力时会提示不可用。
- 模型选择新增思考档位与可搜索列表；选文、简阅及 PDF 对照翻译的进度、停止和失败反馈更清楚。简阅与 PDF 对照的翻译上下文预算分别可调，默认各为 128K。
- PDF 对照翻译改进单行控制栏、视图切换及侧栏宽度变化后的适宽；工具栏入口使用 Languages 图标。文献解析与 AI 请求中断后的恢复反馈也更明确。
- 现有设置和历史保留；官方完整 XPI 继续包含前沿雷达，公开源码基础构建不包含该模块。
- PDF Reading mode keeps the native PDF on the left and Zotero's extracted HTML on the right. Translation starts only on request and replaces right-hand text; partial results, remaining passages and local history remain available. Unsupported reader capabilities produce a clear message.
- Model selection adds thinking controls and searchable choices. Selection, Reading mode and bilingual PDF translation show clearer progress, stop and failure feedback. Reading mode and bilingual PDF each have an editable 128K default context budget.
- Bilingual PDF improves its compact toolbar, view switching and fit-to-width after sidebar resizing, and uses the Languages icon. Analysis and interrupted AI requests provide clearer recovery feedback.
- Existing settings and history are retained. Official full packages continue to include Frontier Radar; public-source base builds omit it.
- 已正式公开发布；Windows 11 / Zotero 10.0.3 上，草稿原包通过三次冷启动、0.6.8 原位升级、简阅、PDF 对照翻译、选文工具栏、前沿雷达专项及两种引擎的离线安装检查。其他系统、Zotero 8/9、Zotero 10.0.4 和真实付费服务未实测。
- Released publicly. On Windows 11 / Zotero 10.0.3, the original draft assets passed three cold starts, an in-place upgrade from 0.6.8, Reading mode, bilingual PDF, selection toolbar, Frontier Radar checks and offline installation checks for both engines. Other systems, Zotero 8/9, Zotero 10.0.4 and live paid services were not tested.

## 0.6.8 — 2026-09-29

- 前沿雷达开放双模式：通用模式追踪 arXiv，攻玉模式可选择 13 个公开文献来源；两种模式均可手动或每日追踪、查看历史和收藏。
- 前沿雷达新增独立模型配置与结构化 AI 预评阅读，兴趣档案默认最近 3 天、最多 30 篇候选。攻玉模式还为文献分类提供账号 Jev 判断，并在本机 OCR 未就绪时提供攻玉 OCR 选择。
- 改进模型选择反馈、阅读器工具栏与 PDF 翻译交互。官方完整 XPI 包含前沿雷达；公开源码基础构建不含该模块。
- Frontier Radar now runs in both modes: arXiv in standard mode and a choice of 13 public sources in Jadense mode, with manual or daily runs, history and saving in either mode.
- Add separate radar model settings and structured optional AI reviews; research interests default to the last three days and 30 candidates. Jadense mode also provides account based Jev classification and an OCR option when local OCR is unavailable.
- Improve model selection feedback, reader toolbar and PDF translation interactions. The official full XPI includes Frontier Radar; public source builds omit this optional module.
- 已正式公开发布；Windows 11 / Zotero 10.0.3 上，草稿原包通过三次冷启动、0.6.7 原位升级、雷达原生专项及两种引擎的离线安装检查。其他系统、Zotero 8/9 和真实付费服务未实测。
- Released publicly. On Windows 11 / Zotero 10.0.3, the original draft assets passed three cold starts, in-place upgrade from 0.6.7, native radar checks and offline installation checks for both engines. Other systems, Zotero 8/9 and live paid services were not tested.

## 0.6.7 — 2026-09-27

- 新增文献雷达：兴趣档案、arXiv 发现、相关性评分、可选 AI 评价、每日执行、历史与文献/PDF 收藏。仅支持 arXiv；多源及来源选择 UI 于下一版本开放。
- 新增默认关闭的攻玉模式；文献雷达的真实追踪需要连接攻玉并开启该模式，关闭时可查看演示。
- 本机 OCR 环境检查、安装与模型准备支持停止；PDF 翻译改进中断恢复与成果状态反馈。
- Literature Radar adds research interests, arXiv discovery, relevance scores, optional AI reviews, daily runs, history and paper/PDF saving. Only arXiv is supported; multiple sources and their selector are planned for the next version.
- Jadense mode is off by default. Live radar requires a Jadense connection and this mode; a demo is available while it is off.
- Stop local OCR setup/model preparation and improve PDF translation recovery and result feedback.
- 官方完整安装包包含文献雷达；公开源码基础构建不含该模块。Official complete packages include Literature Radar; public-source base builds do not.

## 0.6.6 — 2026-09-26

- 修复设置页“GitHub 下载与手动安装指南”点击后不打开系统浏览器的问题。
- 修复 PDF 离线检测请求带 UTF-8 BOM 时的解析错误，以及深层 Zotero profile 下 PDF/OCR 引擎解压路径过长的问题。
- 用户手动选择的官方离线引擎 ZIP 可直接导入并完成离线健康检查；自动下载继续验证下载结果。OCR 安装失败时显示实际错误，而不再用解压进度淹没原因。
- 更新 Windows x64 离线安装与环境排障指南；本版仍提供包含 XPI、PDF 引擎和 OCR 引擎的完整套装。
- Fix the PDF engine guide link so it opens the system browser from Zotero settings.
- Accept a leading UTF-8 BOM in the PDF engine's offline-check request and shorten extraction paths for both engines under deep Zotero profiles.
- Allow a user-selected official engine ZIP to proceed to offline health checks; automatic downloads still verify downloaded bytes. OCR installation errors now show the actual failure instead of extraction progress.
- Update Windows x64 offline setup and troubleshooting guidance; the release includes the XPI and both engines in one suite.
- 已公开发布；完整离线套装仅覆盖 Windows x64。Windows 11 / Zotero 10.0.3 的草稿原包通过三次冷启动、0.6.5 原位升级及两种引擎的普通用户离线安装和健康检查；其他系统及 Zotero 8/9 未实测。
- Released publicly. The complete offline suite targets Windows x64. Draft assets passed three cold starts, in-place upgrade from 0.6.5 and offline installation/health checks for both engines on Windows 11 / Zotero 10.0.3; other systems and Zotero 8/9 were not tested.

## 0.6.5 — 2026-09-26

- Windows x64 新增包含插件、PDF 版面引擎与全文 OCR 引擎的完整离线 ZIP。解压后安装其中的 XPI，再分别导入两个引擎 ZIP；无需预装 Python/uv 或管理员权限。
- PDF 引擎优先使用固定版本的完整包，并改进代理继承、可恢复下载及阶段化错误说明。完整性或离线健康检查失败时保留已有引擎。
- 本机 OCR 增加匹配版本的离线引擎导入，包含全文识别模型；选文公式增强仍在首次使用时另行下载。AI 翻译仍需要服务与网络。
- 固定 Docling TableFormer 的 ModelScope 下载提交，避免镜像分支前移导致离线引擎构建摘要不匹配。
- Windows x64 gains a complete offline ZIP containing the plugin, PDF layout engine and full-document OCR engine. Extract it, install the included XPI, then import each engine ZIP; preinstalled Python/uv and administrator access are unnecessary.
- PDF setup prefers the fixed full bundle, with improved proxy inheritance, resumable downloads and stage-specific errors. The existing engine is retained if integrity or offline health checks fail.
- Local OCR can import the matching offline engine bundle, including full-document recognition models. Selection formula enhancement still downloads separately on first use; AI translation still requires a service and network access.
- Pin the Docling TableFormer ModelScope commit so offline engine builds do not drift when the mirror branch advances.
- 已公开发布；完整离线套装仅覆盖 Windows x64。Windows 11 / Zotero 10.0.3 通过 XPI 冷启动、普通用户环境下两种引擎离线安装与识别/渲染检查；其他系统及 Zotero 8/9 未实测。
- Released publicly. The complete offline suite targets Windows x64. Windows 11 / Zotero 10.0.3 passed XPI cold starts and both engines' offline installation and recognition/rendering checks in a standard-user environment; other systems and Zotero 8/9 were not tested.

## 0.6.3 — 2026-09-24

- 关联 PDF 超出模型上下文时，AI 对话和图片解读默认选取问题相关的原文片段，不再自动发起多轮全文概括；新建图片对话本身不会整理全文。
- 如需分批概括全文，可在「设置 → 功能配置 → AI 对话 → 关联 PDF 长文处理」明确开启；图片解读沿用同一设置。开启后按模型输入容量尽量填满每批，减少不必要的整理请求及等待。
- AI 请求长时间没有输出时会结束等待并提示；停止请求后界面及时解除加载。长文结果仍需对照 PDF 原文核查，真实 Provider 的速度和质量取决于服务端。
- Linked PDFs that exceed the model context now use question-relevant source passages by default in chat and figure interpretation, without automatic full-document summaries. Starting a figure conversation alone does not summarize the PDF.
- Opt in to full-document batch summaries under Settings → Feature settings → AI chat → Linked PDF long text. Figure interpretation shares this setting; enabled batches fill the model input budget more efficiently.
- Requests with no output for an extended period end with a visible notice, and stopping a request clears the loading state. Check answers against the PDF; provider latency and quality vary.

## 0.6.2 — 2026-09-24

- 自动更新提示和手动检查更新窗口显示 GitHub 最新正式版的更新要点；Release 正文从本版起使用固定的中英文 Markdown 栏目，旧版说明仍可回退读取。更新内容获取失败时仍可查看版本和下载入口。
- 「对照翻译」归入统一阅读操作，窄窗口下进入「•••」菜单；运行时图标显示进度，阅读器侧栏遵循 Zotero 原生侧栏的收起与重新展开状态。
- 不新增设置或数据迁移；继续使用现有 PDF 排版引擎，Windows x64 离线引擎包仍见 v0.6.0 附件。GitHub 发布不会自动更新官网安装清单。
- The automatic update prompt and manual update check show highlights from the latest GitHub Release. Release bodies use fixed bilingual Markdown sections from this version onward, with a fallback for older notes.
- Parallel translation joins the reading actions menu when space is tight; the running icon shows progress, and the plugin sidebar follows Zotero's native pane state. Existing settings and the v0.6.0 layout-engine bundle remain compatible.

## 0.6.1 — 2026-09-23

- 移除设置 → 功能配置底部的“查看待恢复 AI 请求”按钮及专用结果面板，清理关联样式；任务与聊天内部的恢复机制不变。
- 不增加配置项或数据迁移；已有 AI 服务、字号、历史与版面解析引擎可继续使用。引擎离线包继续使用 v0.6.0 附件。
- Remove the “Show pending AI requests” button and its dedicated panel from feature settings; task and chat recovery remain unchanged. Existing settings, history and the v0.6.0 layout-engine bundle remain compatible.

## 0.6.0 — 2026-09-23

## 本次更新

v0.6.0 相比 v0.5.1，重点新增 **PDF 对照与原位翻译**：保留论文版面阅读译文，边生成边查看，失败后保留已有成果并继续补译。同时改进翻译请求调度、长文处理和设置体验。

### PDF 对照阅读与导出

- 从 PDF 阅读操作进入「对照翻译」，并排查看原文和译文；可切换为整页译文，也可打开独立窗口用于多屏阅读。
- 支持连续滚动、同步/解除同步滚动，方便按自己的节奏对照核读。
- 「保存译文」导出仅译文 PDF，「保存对照」导出原文与译文对照 PDF；不会覆盖原附件。
- 新功能与原有侧栏段落翻译并存，可根据阅读习惯选择。

### 精简、完整与部分成果

- 默认「精简」：翻译正文、图表说明和学术脚注，出版信息与参考文献保留原文；「完整」翻译所有可译文字。
- 整理文段并聚合请求，减少碎片化翻译；完成内容逐步显示，不必等待全文结束。
- 部分段落失败时，已完成成果仍可阅读和导出；点击「补译未完成部分」复用已完成片段。
- 改进临时网络错误、限流、模型输出不完整和版面处理异常的恢复提示。重试和补译可能继续产生服务费用，不代表原请求一定未计费。

### 翻译与设置体验

- 全文翻译新增「请求与速度（高级）」：按服务地址设置并发、每分钟 HTTP 请求数和 PDF 每批原文 token，并查看在途及排队状态。多个翻译入口共享相应服务额度。
- OCR 与 PDF 排版引擎集中到「外置依赖配置」，功能设置提供跳转入口。
- 「界面字号」改为滑块：80%–200%、1% 微调，显示当前百分比，拖动即时生效，可恢复 100%；工作台与原生设置共用偏好。
- 改进长文提取、翻译成果读取与文件处理，减少重复工作；保留已有设置及历史。

## 操作与配置

### 1. 安装与升级

下载本页 `jadense-in-zotero-v0.6.0.xpi`，在 Zotero「工具 → 插件 → 齿轮 → 从文件安装插件」选择它，安装后重启 Zotero。

GitHub v0.5.1 用户可直接覆盖安装；相同 `.cn` 插件身份保留设置及本地历史。不要删除 Zotero profile。仍使用 `jadense-in-zotero@jadense.com` 的旧版用户，先禁用旧插件再安装，避免两套插件同时启用。GitHub Release 与官网自动更新渠道独立；未收到更新时请手动安装。

### 2. 选择翻译服务、模型与范围

1. **BYOK**：在「设置 → BYOK」添加服务商，填写 API Key、Base URL、协议与模型 ID；不需要攻玉账号。也可在「设置 → 连接攻玉」保存插件令牌，使用账号可用模型。
2. 在「设置 → 功能配置 → 全文翻译」选择翻译接口、AI 模型和精简/完整范围；目标语言按翻译入口选择。选文翻译与全文翻译独立配置。
3. 检查模型输出上限及服务商额度。首次建议保持默认速度，用较短的文字版 PDF 验证；遇到限流时降低并发或 HTTP 请求/分钟，不要同时启动大量任务。
4. 若需调整，展开「请求与速度（高级）」并保存：并发数为 1–8；RPM 包含检查和恢复请求。新速度用于尚未发送的请求，单批原文容量用于新任务。Bing/Google 网页翻译保持串行。

模型 Key 只填自己的服务商凭据，不要使用文档示例。翻译会将所需文字发送到选定服务；本机排版不代表 AI 离线运行。

### 3. 安装 PDF 版面解析引擎

普通问答、选文翻译及文字层 Markdown 提取不需要排版引擎；对照翻译需要它。**排版引擎与 OCR 独立**。

**自动安装**：在「设置 → 外置依赖配置 → 版面解析引擎」点击「准备 PDF 翻译引擎」，等待“已就绪”。也可从「功能配置 → 全文翻译 → 外置依赖」跳转。此版本自动准备使用随插件的安装器，下载独立 Python 3.12、锁定依赖、模型和字体，无需预装 Python；需能访问相关下载站。

**手动离线安装（Windows x64）**：下载本 Release 的 `jadense-pdf-engine-0.6.4-1-windows-x64.zip`，点击「导入离线包」选择 ZIP，无需解压、管理员权限或预装 Python/uv。可以在另一台电脑下载后复制过来。插件按固定 SHA-256 校验，在临时目录检测模型及 PDF 渲染，通过后替换引擎，保留任务成果及原 PDF。

- 包大小：462102143 字节（约 441 MiB）；建议至少预留 3 GiB。
- SHA-256：`b9b160f727f3bb962df8011a14131250c20753f64faac1793e902dbf6b6cf887`。
- 完整 ZIP 的自动下载开关在本版本仍未开启；自动准备与离线导入是两条不同安装路径。

**库内备用安装**：使用仓库 `content/pdf-translation/` 内的安装器、锁文件和适配器，按指南手动安装后点击「检测已安装引擎」。此备用源是安装源码，仍需联网下载依赖和资产，不是另一份模型镜像。请勿混用不同插件版本的文件。

检测不下载、不调用翻译服务；缺少模型或字体时使用「修复引擎」或重新导入匹配的离线包。不要关闭哈希校验或自行创建就绪标记。

详细步骤：[中文安装指南](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/pdf-engine.md) · [English setup](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/pdf-engine.en.md) · [操作指南](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/usage-guide.md#pdf-translation-060)。

### 4. 开始对照翻译

打开文字版 PDF → 阅读操作「对照翻译」→ 选择目标语言和范围 → 等待译文逐步显示。可随时核对原文；部分完成时使用「保存译文 / 保存对照」，失败后再点「补译未完成部分」。更换范围仅影响新任务，旧历史不会自动重译。

扫描页保持原文；安装 PDF 引擎不会自动开启扫描 OCR。需要识别扫描文字时，请单独配置本机/云 OCR，并使用相应的原文提取与段落翻译流程。公式、表格和复杂版面应人工核对。

## 升级与兼容

- Manifest 声明支持 Zotero 8.0–10.0.*；实测范围见下方验收记录。
- Windows x64 提供完整引擎离线包；macOS、Linux、Windows ARM64 暂无本次验证的完整包，手动安装路径不等于已完成对应平台验收。
- 新版可复用兼容的历史成果；旧版未完成任务可能按新的分片策略重新开始，界面会提示，旧缓存仍保留。
- 原件和文献资料库不会因导出译文而被替换；翻译质量与网络可用性取决于所选模型/服务。真实付费 Provider、其他操作系统与 Zotero 8/9 不在本次实测范围。

## 验证与下载

- 使用标签 CI 原始 XPI，在 **Windows 11 build 26200 / Zotero 10.0.3** 验证三次冷启动、v0.5.1 原地升级、后台解析、中英文设置、窄窗与深浅色、150% 字号及重启保存。
- PDF 专项通过真实离线引擎导入、离线健康检查、真实排版、逐步成果、模拟 AI 批处理与共享限流、部分失败后仅补缺、同步滚动、原位切换、多屏往返、缓存与冷重启复用。翻译服务为合成回复，不代表真实模型译质。文件选择器初始化和导出流程已验证，人工确认保存对话框未端到端点击。
- 完整 PDF 专项首次在等待最新成果版本时超时，同一原包复验通过；原升级脚本的旧工具栏宽度/菜单断言已按新增入口修正，页码命中与遮挡检查保留。
- 1002 项 TypeScript 测试、Python 测试 37 项通过（1 项需显式资产路径的端到端用例跳过）、lint、类型检查、构建及制品校验通过；[发布 PR #25](https://github.com/jadense-ai/jadense-in-zotero/pull/25)、main 与[标签 CI](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/35823684830)通过。
- XPI：4291117 字节；SHA-256：`e1ebc1b3b88cbef8f04c63ef37df2981e2f36444aa61abe933e658da15c9292d`。用附件 `SHA256SUMS` 核验 XPI；引擎 ZIP 使用同名 `.sha256` 文件。
- 附件包括 XPI、元数据、XPI 校验和、Windows x64 完整引擎 ZIP 与校验和、排版适配器/安装器源码包。其他平台、Zotero 8/9、真实云 OCR 与付费 Provider 未在本次验收。

---

### English

v0.6.0 adds layout-preserving parallel/in-place PDF translation, full-width and multi-screen reading, synchronized scrolling, and translated-only/bilingual PDF export. Concise mode translates body text, captions and academic footnotes while preserving publication details and references; Full mode translates all eligible prose. Results appear progressively. Partial output stays readable/exportable, and **Translate remaining passages** reuses completed segments.

Configure a provider under **Settings → BYOK**, or connect Jadense with a plugin token. Choose your translation service/model and scope under **Feature settings → Full translation**. Advanced request settings control concurrency (1–8), HTTP requests/minute and source tokens per PDF batch. Limits are shared by translation tools using the same service; Bing/Google remain serial. Retries may incur further charges.

Prepare the layout engine under **External dependencies → Layout parsing engine**. Automatic setup downloads isolated Python, locked dependencies, models and fonts. For Windows x64, import this release's complete engine ZIP without extracting it; preinstalled Python/uv and administrator access are not required. The full-bundle automatic-download switch is not enabled in this version. Repository-source manual installation still requires network downloads. See the [English installation guide](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/pdf-engine.en.md).

The interface font setting is now an 80%–200% slider with 1% steps and an instant reset to 100%. Upgrade from v0.5.1 by installing the XPI and restarting Zotero; settings/history are retained. Do not enable the old `.com` plugin alongside the current `.cn` identity. Website automatic updates are maintained separately.

Scanned pages remain original; OCR is separate. Proofread formulas, tables and layout against the source. Windows x64 is the validated engine platform; other operating systems, Zotero 8/9 and live paid providers are not covered by this release's validation.


## 0.5.1 — 2026-09-22

- 新增可选云 OCR：MinerU、智谱 GLM-OCR、硅基流动、阿里百炼和 OpenAI 兼容服务；使用前配置密钥、模型和 HTTPS 地址，并确认文档上传及费用。普通文字层提取仍无需 OCR。
- 选文翻译和全文翻译独立配置；旧设置自动迁移，不覆盖已有独立设置。工作台与 Zotero 原生设置按任务分组，OCR 用途与引擎配置分开。
- 改进 Markdown、提取结果和更新弹窗显示。
- Optional cloud OCR supports MinerU, GLM-OCR, SiliconFlow, Alibaba Bailian and OpenAI-compatible services. Configure credentials/model/HTTPS endpoint and confirm upload and billing before use; ordinary text-layer extraction needs no OCR.
- Selection and full-document translation have separate settings. Existing settings migrate without overwriting independent preferences; workbench and native preferences group controls by task.
- Improve Markdown, extraction results and update-dialog presentation.
- 从 0.5.0 安装升级后重启；已有成果不会自动重算。Restart after upgrading from 0.5.0; existing results are not regenerated.
- [操作与配置 / Setup](docs/usage-guide.md#settings-051)。真实云服务、OCR 准确率、其他系统及 Zotero 8/9 尚未实测 / Live providers, OCR accuracy, other operating systems and Zotero 8/9 are not validated.

## 0.5.0 — 2026-09-21

## 本次更新

v0.5.0 相对 v0.4.10，新增文献分类和对话文件附件，让长 PDF 问答能按模型容量准备正文，并把全文任务的 OCR 改为按需使用。参考文献的原文、检索候选和选择状态也更清楚，便于导入前核对。

### 1. 独立文献分类窗口：先预览，再应用

- 在 Zotero 文献列表选择条目，右键「文献分类…」打开独立窗口，不必先打开对话工作台。
- 从当前文库选择候选分类目录，生成推荐后逐项核对，再应用到资料库；生成推荐本身不会修改条目，支持撤销本次归类。
- 分类独立使用 TypeSafe 的 Jev 服务，只发送所选文献的标题、摘要、标签和候选目录信息，不发送 PDF。需单独配置 TypeSafe API Key，不跟随对话模型或攻玉连接。
- 请求失败会停止后续请求，已完成的预览仍可查看；应用前会重新检查条目与目录状态，避免把过期预览写入资料库。

### 2. 对话可附文件：从论文扩展到研究材料

- 可在对话中添加 PDF、Word DOCX、HTML、Markdown 和常用文本文件，包括 CSV、TSV、JSON、BibTeX、TeX、XML、YAML、RIS；PNG/JPEG 图片入口继续可用。
- 文字在本机提取，附件信息与提取文字随本地对话保存，后续问题可继续使用相应上下文。
- 单个上传文件最大 **20 MB**，最多保留前 **60,000 字符**，超出或无可提取文字会提示。DOCX 只提取正文，不含嵌入图片、批注、页眉页脚；旧 `.doc` 请先另存为 `.docx`。
- 上传文件与关联 Zotero PDF 是两个入口。需要完整长文阅读时，请关联 Zotero PDF；上传附件仍受上述提取上限约束。

### 3. 关联长 PDF：分层阅读与页码来源

- 关联 Zotero PDF 后，在本机缓存可提取正文；短文直接准备上下文，长文按模型容量分块概括，并根据问题召回相关原文。
- 显示阅读进度、缺页提示与页码来源；追问可复用已保存的正文和概括，避免每次从头准备。
- 模型窗口、历史消息与图片共同影响本次可用上下文。分块概括和回答可能产生多次模型请求及费用，不等于一次请求读取全部原文。
- 扫描页无文字层时仍需 OCR；缺页、提取或缓存问题会提示。模型回答和页码引用仍应回到原文核对。

### 4. 全文任务默认文字层，OCR 按需开启

- 全文 Markdown、全文翻译和参考文献提取默认读取 PDF 文字层，不再要求先安装 Python、OCR 依赖和模型。
- 原文提取工具栏可为本次提取选择「不使用 OCR / 使用 OCR」；OCR 需先配置就绪。扫描文献可在「设置 → OCR配置」启用全文 OCR 增强。
- OCR 失败时尝试文字层，并保留不可读页提示；完善准备等待、取消与重试处理，避免准备状态妨碍普通阅读。
- 首次全文翻译增加积分消耗与稳定性提示，取消发生在提取和翻译请求之前；确认记录保存在当前 profile。建议先选中需要精读的段落翻译。

### 5. 参考文献更容易核对

- 修复独立年份行、跨行年份被误拆成新引用或序号的问题。
- 将「原文引用」和「检索结果」分开展示，选择框放在行首；缩短长作者列表的显示，导入使用的完整元数据仍保留。
- 优先采用精确匹配；无精确匹配时选用首条有效检索候选并显示「已选首条」。**这不是准确匹配的保证**，请核对题名、作者和年份后再导入。
- 编辑原始引用会清除旧候选，重新核验后再导入；导入仍需用户主动操作。

### 6. 阅读侧栏与本机诊断

- 改进侧栏首次加载、失效后的恢复、成果读取重试，以及阅读器重开时的初始化。
- 扩充本机生命周期与 OCR 诊断信息，便于区分界面挂载、资料读取和依赖准备问题；可从工具菜单或「帮助 → 错误诊断」查看、导出。
- 诊断保存在本机，导出后请检查内容再主动分享；没有自动上传诊断。

## 操作与配置

1. **分类**：在工作台「设置 → 功能配置」保存 TypeSafe API Key，再从 Zotero 文献右键菜单进入「文献分类…」，选择候选目录、生成预览、核对并应用。测试密钥会发送示例请求，可能消耗服务额度。
2. **文件问答**：在对话输入区添加文件；长论文优先使用「关联文件」选择 Zotero PDF。检查提取范围与缺页提示后提问。
3. **OCR**：普通文字层任务可直接开始。只有需要识别扫描页时才准备 OCR 依赖和模型，首次安装需要联网和数 GB 磁盘空间。
4. **AI 服务**：对话、解析和翻译继续使用各自配置的攻玉或 BYOK 服务；分类密钥独立配置。本地保存历史不代表离线 AI，准备好的上下文会发送到所选服务。

详细步骤见[使用指南](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/usage-guide.md#unreleased-050)及[本机 OCR 指南](https://github.com/jadense-ai/jadense-in-zotero/blob/main/docs/local-ocr.md)。

## 升级与兼容

- 从 GitHub 0.4.0–0.4.10 使用相同 `.cn` 插件身份安装升级，保留现有设置与本地历史；建议安装后重启 Zotero。旧译文与已经拆分的参考文献不会自动重新生成，需要时主动重新提取或翻译。
- 旧 `.com` 身份安装应先禁用旧插件，再手动安装本包，不要同时启用两个身份。
- Manifest 声明支持 **Zotero 8.0–10.0.***；PDF 图片自动识别仍需 Zotero 10.0.1+ 的兼容阅读器。声明范围不等于各版本均已实测。
- 此次发布仅更新 GitHub Release，不推进官网更新清单；若 Zotero 自动更新没有出现本版，请手动安装 XPI。
- 继续遵守项目非商业使用许可证；模型、分类与翻译费用按所选服务规则计算。

## English

Compared with v0.4.10, v0.5.0 adds a standalone paper-classification window, document attachments in Chat, layered reading of linked long PDFs and optional OCR for full-document tasks.

- **Classify papers with a preview:** select Zotero items, open Paper classification from the context menu, choose candidate collections, review recommendations and apply. Undo is available. Configure a separate TypeSafe API key in Settings → Feature configuration. Classification uses Jev and sends titles, abstracts, tags and candidate collections, not PDFs. Key testing and recommendations may incur service charges.
- **Attach research files:** PDF, DOCX, HTML, Markdown and common text formats are supported. Uploaded files are limited to 20 MB and the first 60,000 extracted characters. DOCX extracts body text only; convert legacy DOC files first. Extracted text is stored locally with the conversation and used as model context.
- **Read linked long PDFs:** link a Zotero PDF to cache its extractable text, prepare chunked summaries within model limits and retrieve relevant source passages for questions. Progress, missing-page notices and page references help you check coverage. Follow-ups reuse saved text and summaries. This differs from uploaded files, whose extraction limits remain in place. Long-document preparation can require multiple billed requests; verify answers against the original.
- **Use OCR when needed:** full Markdown, translation and reference extraction default to the PDF text layer without Python. Choose configured OCR in the extraction toolbar or enable it in OCR settings for scanned pages. Failed OCR falls back to the text layer with unreadable-page warnings. The first full translation asks you to acknowledge cost and stability considerations; canceling starts no request.
- **Review reference candidates clearly:** standalone year lines remain with their citation. Original citations and search results are labeled separately. Exact matches take priority; otherwise “First result selected” identifies the fallback candidate and does not guarantee a correct match. Review before importing. Editing the citation clears its previous candidate.
- **Recover reading sessions:** improve sidebar initialization/recovery, saved-result retries, OCR cancellation/waiting and local diagnostics. Diagnostics are not automatically uploaded.

Upgrade over GitHub 0.4.0–0.4.10 using the same `.cn` plugin ID; existing settings and local history remain. Restart Zotero after installation. Existing translations and reference extractions are not regenerated automatically. Disable the legacy `.com` add-on before installing this identity. The manifest supports Zotero 8.0–10.0.*; automatic figure detection requires a compatible Zotero 10.0.1+ reader. GitHub publishing does not update the website's automatic-update channel. Local storage does not mean offline AI: selected context is sent to the configured service. The non-commercial license remains in effect.


## 验证与下载

- 发布 PR：[#21](https://github.com/jadense-ai/jadense-in-zotero/pull/21)。PR、main 与 [v0.5.0 标签 CI](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/35561916138) 均通过：880 项单元测试、6 项发布边界测试、lint、类型检查、构建与制品验证。
- 从草稿下载的同一 XPI 在 **Windows 11 Pro x64 build 26200 / Zotero 10.0.3** 完成三次冷启动；分类、文件附件、81 页长 PDF 与冷重启缓存复用、v0.4.10 原位升级及后台解析、侧栏恢复、诊断、中英文外观共 **107 项专项检查**通过。
- 原生测试使用隔离 profile、合成文献与模拟服务。旧综合脚本仍等待已取消的“解析自动打开工作台”，在该步骤超时，**未全程通过**；后台解析的当前行为已由专项验证。首次完整 OCR 下载与识别、完整全文翻译链路、真实 TypeSafe/模型/翻译服务、macOS/Linux 和 Zotero 8/9 未在本次发布实测。
- 下载 **`jadense-in-zotero-v0.5.0.xpi`**，在 Zotero「工具 → 插件 → 齿轮 → 从文件安装插件」中安装，完成后重启。`Source code` 压缩包不是插件安装包。
- 附件包含 XPI、`release-metadata.json`、`SHA256SUMS`。XPI 大小 **3,219,781 bytes**，SHA-256：

```text
fd743ff4cab1ab30fe89a7268f5d367e11dc19e9d8a43527be24fdf831272705
```

Validation: PR/main/tag CI passed (880 unit tests, six release-boundary tests, lint, typecheck and build). The exact draft XPI passed three cold starts and 107 targeted checks on Windows 11 Pro x64 build 26200 / Zotero 10.0.3, including an in-process upgrade from v0.4.10. Tests use synthetic data and mocked services. The legacy combined smoke timed out waiting for the removed automatic Manager opening and did not complete; current background-analysis behavior passed its targeted test. First-time complete OCR setup/recognition, the complete full-translation flow, real providers, macOS/Linux and Zotero 8/9 were not validated for this release. Download the XPI asset, install it from Zotero's Plugins menu and restart.


## 0.4.10 — 2026-09-19

### 简体中文

- OCR 准备显示阶段、文件/批次、下载量、平均速度与等待时间；为环境检查、依赖安装和模型验证增加有界等待，复用已就绪缓存。
- 新增依赖删除与重新安装，默认保留模型，可选择同时删除模型；已保存文献成果、PDF、日志及用户自行安装的 Python/uv 保留。
- 扩展 [OCR 安装指南](docs/local-ocr.md)：设置操作、Windows/Linux/macOS 分环境手动安装、锁定依赖、模型验证与排障；中英文 README 增加独立入口。
- 验证：766 项单元测试及 CI 通过；Windows 11 / Zotero 10.0.3 的标签原包通过三次冷启动、后台解析专项及从 v0.4.9 原地升级。旧综合脚本期待已取消的自动打开工作台，完整翻译专项缺少 OCR 就绪环境，英文选文 12px 布局断言在本版与 v0.4.9 均未通过。首次完整 OCR、其他平台及真实服务未验收，详见 [Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.10)。

### English

- Show OCR setup stages, files/batches, download size, average speed and elapsed time; bound environment checks, dependency installation and model verification, and reuse confirmed caches.
- Add dependency removal and reinstallation, retaining models by default with optional model removal; keep saved results, PDFs, logs and user-installed Python/uv.
- Expand the [OCR guide (Chinese)](docs/local-ocr.md) with settings, separate Windows/Linux/macOS manual steps, locked dependencies, model checks and troubleshooting; add dedicated sections to both READMEs.
- Validation: 766 unit tests and CI passed. The tag-built XPI passed three cold starts, background-analysis checks and in-process upgrade from v0.4.9 on Windows 11 / Zotero 10.0.3. Legacy combined checks expect the removed automatic Manager opening; full translation lacked a ready OCR environment; the English selection popup 12px layout assertion failed on both this version and v0.4.9. First-time full OCR setup, other platforms and real providers remain unverified. See the [Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.10).

## 0.4.9 — 2026-09-18

### 简体中文

- 全文翻译正确处理流式结束，保留已完成进度；模型配置变化、积分不足和中断提供明确提示与手动继续入口。
- OCR 配置使用「启用本机 OCR / 继续准备」统一完成依赖、模型和离线验证，自动读取状态并复用已有缓存；支持魔搭 ModelScope 下载源。
- 新增本机错误诊断的筛选、复制、导出与清空；改进解析任务状态和文献成果提示。
- 验证：756 项单元测试、6 项发布边界测试、文档检查、lint、类型检查、XPI 构建与制品校验通过。当前发布环境未安装 Zotero，未重新执行原生冷启动/升级冒烟；真实服务商、macOS/Linux 与完整首次模型下载仍未实测。

### English

- Handle full-document stream completion, preserve completed progress, and show actionable notices for configuration changes, insufficient points and interruptions, with manual resume.
- Prepare OCR dependencies, models and offline verification through Enable local OCR / Continue setup; read readiness automatically, reuse existing caches and support ModelScope downloads.
- Add local diagnostic filtering, copy, export and clear actions; improve analysis task state and document-result notices.
- Validation: 756 unit tests, 6 release-boundary tests, documentation checks, lint, typecheck, XPI build and artifact verification passed. Zotero was not installed in the release environment, so native cold-start/upgrade smoke checks were not rerun; real providers, macOS/Linux and a complete first-time model download remain untested.

## 0.4.8 — 2026-09-14

### 简体中文

- 新增默认关闭的「OCR增强选中文本内容提取」。在「设置 → 功能配置 → 选中文本」开启后，引用或翻译前在本机识别选区文字和公式；失败时提示并沿用原选文。
- 默认文字层提取改善段落换行、跨行断词、连字和上下标；复杂公式仍需对照原 PDF。
- 选文浮窗记住位置与大小，可跟随选文；支持等待、自动翻译或引用到新侧栏对话，引用仅创建草稿。
- OCR 模型支持可选第三方 HF-Mirror 下载源；新增正式版更新提示。
- 安装后重启 Zotero，保留已有设置和历史。首次使用选文 OCR 需要准备本机依赖和模型。

### English

- Add opt-in local OCR before quoting or translating selected text, including formulas. Enable it under Settings → Feature configuration → Selected text. Failed recognition falls back to the original selection with a notice.
- Improve text-layer extraction of paragraphs, line-end hyphenation, ligatures and superscripts/subscripts. Check complex formulas against the PDF.
- Remember selection window geometry, optionally follow selections, translate automatically or quote into a new sidebar draft without sending.
- Add an optional third-party HF-Mirror model download source and stable-release update notices.
- Restart Zotero after installation. Existing settings and history are retained; first-time selection OCR requires local dependencies and models.

## 0.4.7 — 2026-09-13

### 简体中文

- 修复解析历史详情与设置页面混杂的问题；切换到对话、攻玉学术和指南时也会正确隐藏旧页面。
- 返回解析历史时保留原有详情，已有设置和历史无需迁移。安装 0.4.7 后重启 Zotero。

### English

- Fix analysis details remaining visible behind Settings, Chat, Jadense academic, or the guide.
- Preserve the selected details when returning to analysis history. Existing settings and history require no migration. Install 0.4.7 and restart Zotero.

## 0.4.6 — 2026-09-13

### 简体中文

- 新增逐条编辑和删除参考文献。编辑后可重新核验；删除仅移除解析结果中的引用记录。
- 去掉引用正文开头的文献序号，序号仍在列表侧边显示；原 PDF 定位保持可用。
- 已有参考文献记录在打开时清理版式换行和开头序号，改善显示与检索。

安装 0.4.6 后重启 Zotero，可保留已有设置与历史。参考文献匹配结果仍需结合原文核对。

### English

- Edit or delete individual references, then verify edited citations again. Deleting a reference removes only its analysis record.
- Remove leading citation numbers from reference text while retaining the list numbering and PDF source navigation.
- Normalize layout line breaks and leading numbers when opening saved reference records.

Install 0.4.6 and restart Zotero. Existing settings and history are retained.

## 0.4.5 — 2026-09-13

### 简体中文

- 新增独立 OCR 配置入口，改善首次安装、模型准备及启动提示。
- 清理新提取参考文献的版式换行，恢复底部全选框，并优化工作台与阅读布局。

### English

- Add dedicated OCR settings and improve first-time installation and startup feedback.
- Normalize layout line breaks in newly extracted references, restore the bottom select-all checkbox, and refine reading layouts.


## 0.4.4 — 2026-09-13

### 简体中文

- 新增按文献与附件组织的成果工作区，统一浏览原文、译文、选中翻译和解析历史。
- 新增 Bing/Google 传统翻译和本机 OCR；全文翻译先识别完整 PDF，公式保留本机原图。首次安装需下载环境与模型。
- 新增快速开始、图文指南与 FAQ。0.4.4 起采用非商业许可，历史 MIT 授权和第三方许可继续保留。

- 优化工作台顶部导航与聊天模型选择，让对话、翻译历史、文献解析和连接设置之间的切换更清晰；可继续跟随攻玉账号默认模型，也可为当前对话明确选择模型。
- 提升全文翻译在跨章节、长段落和不同上下文容量下的稳定性：只在请求内部拆分超长内容，阅读与定位仍对应完整原文段落，已有译文可继续恢复。
- 优化阅读工作区与管理界面的响应式布局、提示和上手引导，保留选文工具条的完整文字与宿主内容宽度适配。

从 GitHub 0.4.3 可直接安装更新，保留设置和历史；旧 .com 身份需先禁用再安装。攻玉 AI 需要服务端临时执行 V1 协议，旧服务端会提示升级；本客户端发布不代表生产服务已部署。BYOK 独立可用。GitHub 发布不推进官网自动更新。

### English

- Group original text, translations and analysis history by paper and attachment.
- Add Bing/Google translation and local OCR before full translation; formulas remain local images. First setup downloads the runtime and models.
- Add onboarding, illustrated guides and FAQ. Version 0.4.4 adopts the non-commercial license; prior MIT grants and third-party licenses remain intact.

- Clarify the workbench navigation and chat model selection, making it easier to move between Chat, translation history, literature analysis, and connection settings. Chat can still follow the Jadense account default or use an explicit model for the current conversation.
- Improve full-translation stability across sections, long paragraphs, and different context capacities: oversized content is split only inside requests, while reading and source navigation continue to correspond to complete original paragraphs and completed translations remain recoverable.
- Refine responsive layouts, notices, and the getting-started guide across the reader workspace and Manager while preserving full selection-toolbar labels and host-width containment.

Install over GitHub 0.4.3 to retain settings and history. Disable legacy .com builds first. Jadense AI requires the temporary-execution V1 server protocol; older servers show an upgrade message. This client release does not establish production server readiness. BYOK remains independent. Website automatic updates are unchanged.

最终验收与制品校验 / Validation and checksums: [v0.4.4 Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.4).


## 0.4.3 — 2026-09-11

### 简体中文

- 全文译文以连续文档呈现在阅读器侧栏，提供目录、阅读/定位模式、独立字号与行距、阅读位置恢复，并支持独立 PDF 窗口。
- 优化跨页完整段落提取与翻译批次，改善换行和页边编号干扰；旧译文保留，回看不会自动重新翻译。
- 文献解析新增论文详情，将总结、笔记与参考文献放在同一处，保留搜索、筛选和导入选择。
- 参考文献批量 AI 默认关闭，支持明确开启、暂停和继续；业务拒绝后停止后续批次。
- 攻玉请求支持持久请求身份与结果恢复；BYOK 保留本地完成结果，不自动重发未确认请求。修复大字号选文工具栏溢出。

从 GitHub 0.4.2 可直接安装更新，保留设置和历史；旧 .com 身份需先禁用再安装。攻玉 AI 需要服务端临时执行 V1 协议，旧服务端会提示升级；本客户端发布不代表生产服务已部署。BYOK 独立可用。GitHub 发布不推进官网自动更新。

### English

- Read full translations as a continuous document in the reader sidebar, with a table of contents, Reading/Locate modes, independent typography, restored position, and detached PDF-window support.
- Improve complete-paragraph extraction and batching across pages, including line breaks and margin-number handling. Existing translations remain readable without automatic regeneration.
- Open paper details with summaries, notes, and references together, retaining search, filters, and import selections.
- Batched reference AI is off by default, with explicit opt-in, pause/resume, and stopping after a business rejection.
- Recover Jadense results using persistent request identities. BYOK keeps completed local results and never automatically resends uncertain requests. Fix selection-toolbar overflow at larger font sizes.

Install over GitHub 0.4.2 to retain settings and history. Disable legacy .com builds first. Jadense AI requires the temporary-execution V1 server protocol; older servers show an upgrade message. This client release does not establish production server readiness. BYOK remains independent. Website automatic updates are unchanged.

Validation and final package checksum: [v0.4.3 Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.3).

## 0.4.2 — 2026-09-10

[简体中文](#release-042-zh) · [English](#release-042-en)

<a id="release-042-zh"></a>

本次更新将翻译从选文扩展到整篇 PDF，并把参考文献核验、导入与文献解析放在一起。阅读浮窗和字号也可以按习惯调整。

**[下载 0.4.2 插件](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.2/jadense-in-zotero-v0.4.2.xpi)** · [安装与快速开始](README.md#quick-start)

### 功能与体验

- **可恢复的全文翻译**：从阅读操作选择「全文翻译」，按段阅读、复制译文并跳回原文核对。隐藏浮窗后继续处理；中断或重启后可手动继续，已完成内容保留。全文翻译与实时翻译共用模型配置。
- **参考文献核验与导入**：「解析」同时提取同一 PDF 的参考文献，在「文献解析 → 参考文献」查看原文、核验 DOI 并导入已确认条目。保留引用顺序、编号、重复项及未确认内容；同库 DOI 去重，不覆盖已有文献，不自动下载 PDF。
- **更合适的阅读外观**：「设置 → 常规」新增 12–24px 字号、普通/毛玻璃浮窗及背景透明度。选文与全文浮窗均支持标题拖动和边角缩放，也可从左下角「外观」直接调整。
- **阅读器入口更清楚**：空间不足时，提问、解析、引用与全文翻译收在「•••」菜单内，为 Zotero 页码和批注工具留出空间；点击 Jadense 图标打开工作台。选文翻译使用选区弹出栏的「智能翻译」或 `Ctrl+Alt+T`（macOS：`⌘+Alt+T`），顶部不再放置选文翻译按钮。

### 升级与兼容

从 GitHub 0.4.0 / 0.4.1 可直接从文件安装更新，插件 ID 保持 `jadense-in-zotero@jadense.cn`，保留设置和本地历史。使用旧 `.com` 身份的版本（包括官网 0.3.2）需先禁用旧插件，再安装新版；不要删除 profile 或同时启用两个身份。GitHub 发布不推进官网自动更新清单。

全文翻译需要可提取文字的 PDF，不提供 OCR 或覆盖原版式；重启后不会自动恢复模型请求，需要手动继续。参考文献核验可能因来源信息不足或服务不可用而保留为未确认；只有已验证条目可导入。毛玻璃效果依赖宿主图形能力，不可用时保留普通背景。

已知界面现象：原生截图验收中曾出现窄窗口导航未自动收起，同包复跑恢复正常，根因尚未确认；遇到时可使用侧栏收起按钮。

Manifest 声明 Zotero **8.0–10.0.***；本版原生验收使用 **Windows 11 / Zotero 10.0.2**、隔离 profile、合成资料与模拟服务。其他系统、Zotero 8/9、真实 Provider 翻译品质及实际 Crossref 命中率未实测。最终安装包校验和原生验收结果见 [v0.4.2 Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.2)。

<a id="release-042-en"></a>

### English

Translate a whole PDF, verify and import its references alongside literature analysis, and adjust the reading panels to your preferences.

**[Download version 0.4.2](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.2/jadense-in-zotero-v0.4.2.xpi)** · [Installation and quick start](README.en.md#quick-start)

- **Resumable full-document translation**: choose Full translation in the reading actions, read or copy paragraph translations, and navigate to their source. Processing continues while the panel is hidden. After interruption or restart, resume manually while keeping completed parts. It uses the real-time translation model setting.
- **Reference verification and import**: Analyze also extracts references from the same PDF. Inspect sources, verify DOIs, and import confirmed entries under Literature analysis → References. Original order, numbering, duplicates, and unconfirmed text are retained. Import deduplicates by DOI within the same library without overwriting existing items or downloading PDFs.
- **Adjustable reading appearance**: General settings now offer a 12–24px font, standard or frosted-glass panels, and background transparency. Drag either translation panel by its title and resize its edges or corners; the bottom-left Appearance menu offers the same style controls.
- **Clearer reader actions**: when space is limited, Ask, Analyze, Quote, and Full translation appear under the ••• menu. The Jadense icon opens the workbench. Translate selected text from the selection popup's AI translation action or `Ctrl+Alt+T` (`⌘+Alt+T` on macOS); the top toolbar no longer has a selection-translation button.

Install the XPI over GitHub 0.4.0 or 0.4.1 to keep settings and local history under the same `.cn` plugin ID. Disable older `.com` ID builds, including website 0.3.2, before installing; do not delete your profile or enable both identities. GitHub releases do not update the website's automatic update manifest.

Full translation requires extractable PDF text, provides no OCR or original-layout overlay, and resumes only on request after restart. Incomplete source information or unavailable services can leave references unverified; only verified entries can be imported. Frosted glass depends on host graphics support and falls back to a standard background.

Known UI behavior: a native screenshot run intermittently failed to collapse navigation in a narrow window; the same package passed on rerun, and the cause remains unconfirmed. Use the sidebar collapse button if needed.

The manifest declares Zotero **8.0–10.0.***. Native validation uses **Windows 11 / Zotero 10.0.2**, isolated profiles, synthetic documents, and mocked services. Other platforms, Zotero 8/9, real-provider translation quality, and real Crossref matching accuracy were not tested. See the [v0.4.2 release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.2) for final artifact checksums and validation results.

## 0.4.1 — 2026-09-09

[简体中文](#release-041-zh) · [English](#release-041-en)

<a id="release-041-zh"></a>

本次更新让插件更贴合你的阅读习惯：选择熟悉的界面语言，在深浅主题间切换，并集中查看攻玉账号与积分信息。

**[下载 0.4.1 插件](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.1/jadense-in-zotero-v0.4.1.xpi)** · [安装与快速开始](README.md#quick-start)

### 功能与体验

- **中英文界面更完整**：工作台、阅读器工具、上手指南、设置、菜单和动态提示支持简体中文与 English，让日常阅读与配置更顺手。
- **新增「常规」设置**：在「设置 → 常规」选择跟随 Zotero、简体中文或 English；Zotero 原生插件设置提供相同配置。保存后重启 Zotero 生效，重开工作台不会提前切换。界面语言不会改变翻译方向、AI 输出要求或已有内容。
- **主题随你选择**：跟随 Zotero、浅色、深色三种模式，立即同步已打开的插件界面，保留草稿和进行中的生成。原有主题选择继续生效，侧栏主题按钮也会同步保存当前选择。
- **账号信息更集中**：「你的攻玉」汇总账号、订阅、可用积分与来源，以及签到奖励和连续天数。账号与积分分别加载，单项刷新失败不影响另一项显示。顶部提供攻玉首页、签到页、订阅与用量的网页入口；签到在网页完成后，可刷新查看状态。

### 升级与兼容

从 GitHub v0.4.0 可直接从文件安装更新，保留设置与本地历史，插件 ID 仍为 `jadense-in-zotero@jadense.cn`。官网 0.3.2 及更早旧 `.com` ID 版本需先禁用旧插件再安装，请勿删除 Zotero profile 或同时启用两个身份。GitHub 发布不修改官网自动更新清单。

Manifest 声明兼容 Zotero **8.0 至 10.0.***；自动识图需要 Zotero 10.0.1+ 的兼容 PDF 阅读器。实际验收环境为 **Zotero 10.0.1 / Windows 11 Pro x64（build 26200）**，使用隔离 profile、合成资料和模拟接口。其他系统、Zotero 8/9 及真实付费 Provider 未实测。

<details>
<summary>查看本版验收记录与安装包校验信息</summary>

- 完整 488 项测试、发布边界测试、lint、类型检查及打包校验通过；PR、主分支与标签 CI 均通过。
- 对标签 CI 的同一 XPI 完成三次冷启动、从同 ID 正式版 0.4.0 原位升级及 134 项研究检查，中英文分别通过 12 项外观检查。
- 草稿下载与公开下载的 XPI 哈希一致，三份附件的发布证明及摘要已核验；未重新构建或替换 CI 附件。

XPI：`jadense-in-zotero-v0.4.1.xpi`，**603122 bytes**。Release 同时提供 `release-metadata.json` 和 `SHA256SUMS` 用于核验。

SHA-256：

```text
5f5f9cbc20ef13b6c23c45d11f58e70d0fe48b8a2d93395ecb4a4f6d8b69649d
```

详见 [PR #3](https://github.com/jadense-ai/jadense-in-zotero/pull/3)、[标签 CI](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/34320869610) 和 [v0.4.1 Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.1)。本记录描述 0.4.1 发布验收；后续文案调整不代表重新执行验收，标签和附件保持不变。

</details>

---

<a id="release-041-en"></a>

### English

Choose the interface language and appearance that suit your reading workflow, with a clearer overview of your Jadense account.

**[Download version 0.4.1](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.1/jadense-in-zotero-v0.4.1.xpi)** · [Installation and quick start](README.en.md#quick-start)

#### Features and experience

- **More complete Chinese and English support** throughout the workbench, reader tools, guide, settings, menus, and notices makes reading and configuration easier in your preferred language.
- **New General settings** let you follow Zotero’s language or choose Simplified Chinese or English under Settings → General. The native plugin preferences offer the same controls. Restart Zotero to apply language changes; reopening the workbench keeps the current language until then. Translation direction, AI output requirements, and existing content stay intact.
- **Light, dark, or follow Zotero** themes update open plugin interfaces immediately, preserving drafts and active generation. Existing theme choices remain effective, and the sidebar theme button saves its selection to the same setting.
- **Your Jadense brings account information together**: view your account, subscription, available points and their source, check-in rewards, and consecutive days in one place. Account and points information load independently, so a failed refresh of one does not hide the other. Website, check-in, and subscription-and-usage shortcuts appear at the top. Complete check-in on the website and refresh to see the updated status.

#### Upgrade and compatibility

Install over GitHub v0.4.0 from a file to update while keeping settings and local history; the plugin ID remains `jadense-in-zotero@jadense.cn`. For website version 0.3.2 or earlier releases using the old `.com` ID, disable the old plugin before installing. Do not delete your Zotero profile or enable both identities at once. This GitHub release does not change the website’s automatic-update manifest.

The manifest declares compatibility with Zotero **8.0 through 10.0.***. Automatic figure detection requires a compatible PDF reader in Zotero 10.0.1 or later. Release acceptance checks ran on **Zotero 10.0.1 / Windows 11 Pro x64 (build 26200)** using isolated profiles, synthetic materials, and simulated services. Other platforms, Zotero 8/9, and live paid providers were not tested.

<details>
<summary>Release acceptance record and package verification</summary>

- All 488 tests, release-boundary tests, lint, type checking, and package verification passed. PR, main-branch, and tag CI passed.
- The same XPI produced by tag CI passed three cold starts, an in-place upgrade from version 0.4.0 with the same plugin ID, and 134 research checks. Chinese and English each passed 12 appearance checks.
- Draft and public downloads had matching XPI hashes. Release attestations and digests for all three attachments were verified; the CI attachments were not rebuilt or replaced.

XPI: `jadense-in-zotero-v0.4.1.xpi`, **603122 bytes**. The release also provides `release-metadata.json` and `SHA256SUMS` for verification.

SHA-256:

```text
5f5f9cbc20ef13b6c23c45d11f58e70d0fe48b8a2d93395ecb4a4f6d8b69649d
```

See [PR #3](https://github.com/jadense-ai/jadense-in-zotero/pull/3), [tag CI](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/34320869610), and the [v0.4.1 release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.4.1). This record describes the 0.4.1 acceptance checks. Later text edits do not imply those checks were rerun; the tag and attachments remain unchanged.

</details>

## 0.4.0 — 2026-09-09

[简体中文](#release-040-zh) · [English](#release-040-en)

<a id="release-040-zh"></a>
<a id="release-zh"></a>

**在 Zotero 中读懂论文，把阅读所得变成下一步研究的起点。**

Jadense in Zotero 迎来首个 GitHub 正式发布版本。这个由[攻玉学术（Jadense）](https://jadense.cn/)推出的开源阅读助手，把文献问答、原文批注、选文翻译和图表解读带进 Zotero。你可以自带 API Key 独立使用，也可以连接攻玉账号，两种方式使用同一安装包。

**[下载 0.4.0 插件](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.0/jadense-in-zotero-v0.4.0.xpi)** · [安装与快速开始](https://github.com/jadense-ai/jadense-in-zotero#quick-start)

客户端以 MIT 开源；模型调用费用由所选服务商或攻玉账号的订阅、积分规则决定。

### 用它开始一次论文阅读

- **把重点留在原文旁**：点击「解析」生成总结、详细笔记和 Zotero 原生批注，便于回到对应段落核对，不覆盖人工批注。
- **带着问题继续读**：关联文献、PDF 或选文，围绕方法、证据和结论继续对话。
- **就地理解难读的段落**：选文翻译支持 32 种语言选项，可调整文章或当前选文的翻译方向，并从历史回到原文页。
- **结合论文背景解读图表**：自动识图或手动截图后，开启新对话或追加追问；也可上传、粘贴或拖入图片。图片随本地对话保存，重开后仍可查看。

这些阅读能力延续自官网 0.3.2。图片解读需要支持图片输入的模型，自动识图需要 Zotero 10.0.1+ 的兼容 PDF 阅读器。

### 相比官网 0.3.2，这次改进了什么？

- **攻玉模型选择更清楚**：受限模型标注「需升级」及所需订阅档位；遇到限制时，提示更换可用模型或升级订阅，减少将模型权限问题误当成积分不足的困惑。充值积分不会解锁受限模型。
- **更新新配置的默认模型**：连接攻玉后，新配置默认使用 DeepSeek V4 Flash Vision（`deepseek-v4-flash-vision-exp`）。已有具体模型、路由和 BYOK 选择会保留；旧版已保存 GLM 的用户可在「设置 → 功能配置」主动更换。
- **统一攻玉连接与插件身份**：正式连接使用 `jadense.cn`，插件身份更新为 `.cn`；BYOK 自定义服务配置保持独立。旧版安装需要按下方步骤手动迁移。
- **便于定位使用问题**：攻玉 AI 请求附带插件版本与功能标识，用于区分对话、图片解读、翻译和解析请求，原有内容处理路径保持不变。
- **提供可核验的开源安装包**：本次 GitHub Release 附 XPI、构建元数据与 SHA-256，既可直接安装，也可检查对应源码。

### 从几篇论文，走向一个研究问题

当你准备比较几篇论文的方法与证据，可以在插件「连接攻玉 → 文献同步」中，将选中文献上传到攻玉收藏夹，再到攻玉网页端的项目中「添加上下文」，选择这些资料继续讨论。

例如：「比较这些论文的研究对象、方法和证据边界，列出还需补充检索的问题，并拟一份综述提纲。」让已经读过的材料，成为下一步研究的起点。

上传为 **Zotero → 攻玉单向操作**，可自行选择是否包含 PDF；插件对话、笔记和批注不会自动同步到网页端。BYOK 阅读功能可继续独立使用。

[在攻玉学术继续研究](https://jadense.cn/) · [项目与资料使用说明](https://jadense.cn/docs/research-resources)

### 安装与旧版迁移

新用户下载上方 `.xpi` 文件，在 Zotero 插件管理器中选择「从文件安装插件」，再打开工作台配置 BYOK 或连接攻玉。详细步骤见 [README](https://github.com/jadense-ai/jadense-in-zotero#quick-start)。

**安装过官网 0.3.2 或更早旧 ID 版本时，先禁用旧 Jadense 插件，再手动安装新版。** 插件 ID 从 `jadense-in-zotero@jadense.com` 改为 `jadense-in-zotero@jadense.cn`，不同身份不会自动覆盖升级，请勿同时启用。

新版沿用原有本地偏好命名空间与历史保存位置，请勿删除 Zotero profile。GitHub 发布不修改官网自动更新清单。

### 兼容性与已知限制

Manifest 声明兼容 Zotero **8.0 至 10.0.***。本次实际验收环境为 **Windows 11 Pro x64（10.0.26200）/ Zotero 10.0.1**，使用临时 profile、合成资料与本机模拟接口；未实测 macOS、Linux、Zotero 8/9 或真实付费 Provider。

连续窗口缩放验收中，出现过一次窄窗口导航未自动收起的超时；同一 XPI、相同测试在新临时 profile 完整复跑通过，根因尚未确认。遇到时可用左上角导航收起按钮。

解析依赖 PDF 可提取正文，扫描件需先 OCR；模型生成的解释与批注请结合原文核对。本地历史不代表离线 AI，模型请求会携带所需上下文，数据路径见 [README](https://github.com/jadense-ai/jadense-in-zotero#数据与凭据)。每条消息可新附一张图片，旧版本未保存的图片无法自动恢复。

<details>
<summary>查看本版验收记录与安装包校验信息</summary>

- 已下载原草稿附件，核对 XPI、元数据、SHA256SUMS 及 GitHub asset digest。
- `smoke:installed --xpi` 三次冷启动通过。
- `smoke:research --xpi --screenshots` 完整 **131 项检查**通过，包含阅读器、图片历史恢复、翻译、解析、BYOK、功能模型及订阅提示；未通过修改测试或重建附件消除上述窗口缩放记录。
- 同 ID 上一正式版升级检查不适用：官网 0.3.2 使用旧 `.com` ID，本版为 `.cn`，需手动迁移。
- 已核对更新说明、安装迁移和三个附件，并由维护者公开。本记录来自 0.4.0 发布验收，文案调整不代表重新执行验收。

XPI：`jadense-in-zotero-v0.4.0.xpi`，**577815 bytes**。

SHA-256：

```text
ba6acbc2f6ee9d73f80462fe50091fb97abd3aa131b72222d01b28efddc17057
```

附件全部来自[同一次标签 CI](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/34272736935)，源码提交为 `49cc4c6951eb38244aa0931116ad657cf3cf8495`。正式版本的标签和附件保持不变，更换制品字节必须升版。

本版包含由 [@jadense-ai](https://github.com/jadense-ai) 贡献的 [PR #1：PR 检查与不可变草稿发布](https://github.com/jadense-ai/jadense-in-zotero/pull/1)和 [PR #2：0.4.0 发布准备](https://github.com/jadense-ai/jadense-in-zotero/pull/2)。这是该账号在本仓库的首次贡献；[完整提交记录](https://github.com/jadense-ai/jadense-in-zotero/commits/v0.4.0)。

</details>

---

<a id="release-040-en"></a>
<a id="release-en"></a>

### English

**Understand papers in Zotero, and turn what you read into the next step of your research.**

This is the first official GitHub release of Jadense in Zotero. This open-source reading assistant from [Jadense (攻玉学术)](https://jadense.cn/) brings paper Q&A, annotations alongside the source text, selected-text translation, and figure interpretation into Zotero. Use your own API key independently, or connect a Jadense account. Both options use the same installation package.

**[Download version 0.4.0](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.4.0/jadense-in-zotero-v0.4.0.xpi)** · [Installation and quick start](https://github.com/jadense-ai/jadense-in-zotero/blob/main/README.en.md#quick-start)

The client is open source under the MIT License. Model usage is subject to your chosen provider's fees or your Jadense account's subscription and points rules. In version 0.4.0, the workbench uses mainly Chinese labels; the historical instructions below retain those labels so you can find the controls in that version.

#### Start with a paper

- **Keep the key points beside the source text:** choose 「解析」 (Analyze) to generate a summary, detailed notes, and native Zotero annotations that help you return to the relevant passages. Your manual annotations are preserved.
- **Read with a question in mind:** associate papers, PDFs, or selected passages with a conversation, then ask follow-up questions about methods, evidence, and conclusions.
- **Translate difficult passages where you read them:** choose from 32 language options, set the translation direction for a paper or the current selection, and return to the original page from translation history.
- **Interpret figures with the paper as context:** use automatic figure detection or a manual screenshot, then start a new conversation or continue an existing one. You can also upload, paste, or drop images. Images are saved with the local conversation and remain available when you reopen it.

These reading features carry forward from website version 0.3.2. Figure interpretation requires a model that accepts image input. Automatic figure detection requires a compatible PDF reader in Zotero 10.0.1 or later.

#### What changed since website version 0.3.2?

- **Clearer Jadense model access:** restricted models show 「需升级」 (Upgrade required) and the required subscription tier. If a request is restricted, the message explains how to choose an available model or upgrade, helping distinguish model access from a low points balance. Buying more points does not unlock a restricted model.
- **An updated default for new configurations:** after connecting Jadense, new configurations default to DeepSeek V4 Flash Vision (`deepseek-v4-flash-vision-exp`). Existing explicit model, route, and BYOK selections are preserved. If an older installation has a GLM model saved, you can change it under 「设置 → 功能配置」 (Settings → Feature configuration).
- **Consistent Jadense connection and plugin identity:** the official connection uses `jadense.cn`, and the plugin ID now uses `.cn`. Custom BYOK provider settings remain independent. Existing installations using the old ID require the manual migration below.
- **Easier troubleshooting:** Jadense AI requests include the plugin version and feature identifier to distinguish chat, figure interpretation, translation, and paper analysis. Existing content-processing paths are unchanged.
- **A verifiable open-source package:** this GitHub release includes the XPI, build metadata, and SHA-256 checksums. Install the package directly or inspect the corresponding source code.

#### From a few papers to a research question

When you are ready to compare methods and evidence across papers, open 「连接攻玉 → 文献同步」 (Connect Jadense → Literature sync) in the plugin and upload the selected papers to a Jadense favorites folder. Then open a project in the Jadense web app, choose 「添加上下文」 (Add context), and select those materials to continue the discussion.

For example: “Compare the research subjects, methods, and limits of the evidence in these papers. List questions that need further literature searches, and draft a literature-review outline.” The papers you have read become the starting point for your next step.

Uploads are **one-way, from Zotero to Jadense**, and you choose whether to include PDFs. Plugin conversations, notes, and annotations do not automatically sync to the web app. BYOK reading features remain available independently.

[Continue your research in Jadense](https://jadense.cn/) · [Projects and research materials guide](https://jadense.cn/docs/research-resources)

#### Installation and migration from an older version

New users can download the `.xpi` file above, choose the install-from-file option (「从文件安装插件」) in Zotero's plugin manager, and then open the workbench to configure BYOK or connect Jadense. See the [English quick start](https://github.com/jadense-ai/jadense-in-zotero/blob/main/README.en.md#quick-start) for the full steps.

**If you installed website version 0.3.2 or an earlier release with the old ID, disable the old Jadense plugin before manually installing this version.** The plugin ID changes from `jadense-in-zotero@jadense.com` to `jadense-in-zotero@jadense.cn`. Different IDs do not replace each other during installation; do not enable both at once.

This version retains the existing local preference namespace and history locations. Do not delete your Zotero profile. Publishing on GitHub does not change the website's automatic-update manifest.

#### Compatibility and known limitations

The manifest declares compatibility with Zotero **8.0 through 10.0.***. Release acceptance checks ran on **Windows 11 Pro x64 (10.0.26200) / Zotero 10.0.1**, using temporary profiles, synthetic materials, and local mock endpoints. macOS, Linux, Zotero 8/9, and live paid providers were not tested in this release's acceptance run.

During repeated window-resizing checks, one run timed out because navigation did not automatically collapse in a narrow window. A complete rerun with the same XPI and tests passed in a fresh temporary profile; the cause remains unconfirmed. If this occurs, use the navigation-collapse button at the top left.

Paper analysis requires extractable PDF text; scanned documents need OCR first. Check model-generated explanations and annotations against the original paper. Local history does not mean offline AI: model requests include the context needed for the request. See [Data and credentials](https://github.com/jadense-ai/jadense-in-zotero/blob/main/README.en.md#data-and-credentials) for the data paths. Each message can include one new image; images not saved by older versions cannot be recovered automatically.

<details>
<summary>Release acceptance record and package verification</summary>

- The original draft attachments were downloaded, and the XPI, metadata, `SHA256SUMS`, and GitHub asset digest were verified.
- `smoke:installed --xpi` passed three cold starts.
- `smoke:research --xpi --screenshots` passed the full **131 checks**, covering the reader, restored image history, translation, analysis, BYOK, feature models, and subscription messages. Tests were not modified and attachments were not rebuilt to remove the window-resizing issue recorded above.
- An upgrade check from an earlier official release with the same ID does not apply: website version 0.3.2 uses the old `.com` ID, while this version uses `.cn` and requires manual migration.
- The release notes, migration instructions, and three attachments were checked before the maintainer published the release. This record describes the 0.4.0 acceptance checks; editing the release text does not imply those checks were rerun.

XPI: `jadense-in-zotero-v0.4.0.xpi`, **577815 bytes**.

SHA-256:

```text
ba6acbc2f6ee9d73f80462fe50091fb97abd3aa131b72222d01b28efddc17057
```

All attachments come from [the same tag CI run](https://github.com/jadense-ai/jadense-in-zotero/actions/runs/34272736935), built from source commit `49cc4c6951eb38244aa0931116ad657cf3cf8495`. The published tag and attachments remain unchanged. Changing artifact bytes requires a new version.

This release includes [PR #1: PR checks and immutable draft releases](https://github.com/jadense-ai/jadense-in-zotero/pull/1) and [PR #2: Preparing the 0.4.0 release](https://github.com/jadense-ai/jadense-in-zotero/pull/2), contributed by [@jadense-ai](https://github.com/jadense-ai). These are the account's first contributions to this repository. See the [full commit history](https://github.com/jadense-ai/jadense-in-zotero/commits/v0.4.0).

</details>
