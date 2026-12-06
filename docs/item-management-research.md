# Zotero 文献条目管理插件源码调研

2026 年 12 月 5 日 · 对照设计见 [Jadense 文献条目管理实施方案](item-management-plan.md)

## 源码快照

四个独立 Git 仓库位于项目根目录的 `ref/`。表中的日期是上游提交日期，版本与宿主范围来自该提交的包配置、manifest 或打包参数。调研通过静态阅读源码完成。样本来自默认分支，兼容范围为对应配置声明。

| 插件 | 本地目录 | 快照、版本及提交日期 | Zotero 声明 | 上游许可 |
| --- | --- | --- | --- | --- |
| Jasminum | `ref/jasminum` | `main` · 1.1.48 · 2026-11-19 · [c7b63cc](https://github.com/l0o0/jasminum/tree/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6) | 9.0.3–11.*.* | [AGPL-3.0-or-later 包声明](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/package.json#L21) |
| DOI Manager | `ref/zotero-shortdoi` | `master` · 1.5.1 · 2024-08-09 · [bf70d0b](https://github.com/bwiernik/zotero-shortdoi/tree/bf70d0ba543ed09b92f092de39c4c9a74c719eb4) | 6.999–7.0.* | [MPL-2.0](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/LICENSE) |
| Better BibTeX | `ref/zotero-better-bibtex` | `master` · 9.0.77 · 2026-12-03 · [a43de52](https://github.com/retorquere/zotero-better-bibtex/tree/a43de5246abae08ede6da6bc409323f18d8f0723) | 8.0.1–11.*（打包参数） | 根 [LICENSE 为 MIT](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/LICENSE)，[包声明为 ISC](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/package.json#L7) |
| Linter for Zotero | `ref/zotero-format-metadata` | `main` · 4.0.7 · 2026-12-02 · [eb77aef](https://github.com/northword/zotero-format-metadata/tree/eb77aefaea4ce72de5e479cffb362d34f30973b7) | 10.0–10.999（源码 manifest） | [AGPL-3.0-or-later 包声明](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/package.json#L15) |

BBT 和 Linter 的直接 Git 子模块已按上游固定提交检出。复查使用 `git -C ref/<目录> rev-parse HEAD` 和 `git -C ref/<目录> submodule status`。固定快照可直接从表中链接定位；复现时在独立目录 fetch 指定 SHA 并 checkout，再执行 `git submodule update --init --depth 1`。根目录 `ref/` 已从 Git 与全仓 ESLint 扫描中排除，Jadense 的 XPI 以现有构建资源清单和入口生成。[Jadense 构建脚本](../scripts/build.mjs)

## Jasminum · 中文元数据与 PDF

| 功能 | 代码路径与行为 |
| --- | --- |
| 中文 PDF 识别入口 | `MenuManager` 注册条目、收藏夹命令。Notifier 监听条目新增，依据偏好处理满足条件的顶层中文附件，默认启用自动识别。查询输入来自 PDFWorker 返回的文本、版面启发式或自定义文件名模式。 [菜单](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/menu.ts#L23) · [新增通知](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/notifier.ts#L59) · [PDF 文本解析](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/utils/pdfParser.ts) |
| 中文来源适配 | 文章默认顺序为 PubScholar、NCPSSD、CNKI、Yiigle，可插入 AI 步骤；万方在注册表中禁用搜索，快照走 CNKI。PubScholar 接书目接口，NCPSSD 和 Yiigle 结合网页翻译器，CNKI 处理站点请求、翻译器或 RefWorks 导入。图书按 Douban、Wenjin 取候选，并保留同名不同版的选择空间。 [来源注册与编排](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/services/index.ts#L27) · [CNKI 适配](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/services/cnki.ts#L278) · [PubScholar 适配](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/services/pubscholar.ts#L380) |
| 候选排序与创建父条目 | 用标题二元组相似度、标题包含关系、分词覆盖等筛选。文章标题相似度达到 1 时可短路；多候选等待选择。新建父条目、重挂附件、继承原附件收藏夹进入宿主事务，对翻译器已创建条目有失败清理。 [检索与选择](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/services/index.ts#L175) · [宿主导入](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/services/importItem.ts#L21) |
| 已有条目逐字段更新 | 该入口在 `development` 模式注册。从 PDF 前几页图像提取结构化候选，按同类型字段白名单构建差异，默认补空。应用时事务内比较原值，可用逆差异撤销。创作者差异保留其他角色。README 将 AI PDF 能力限定在 Zotero 10 及以上。 [开发菜单](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/menu.ts#L48) · [图像候选](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/utils/pdfMetadata.ts#L128) · [差异与应用](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/metadata/apply.ts#L27) |
| 本地附件、工具与阅读器 | 用文件名与中文题名相似度匹配指定目录，导入后按设置保留、移动至备份目录或删除原文件。还提供姓名拆合、语言设置、社区翻译器下载更新及样式站入口。大纲流程结合版面和图像识别，审阅后写入 PDF 并更新记录与阅读器。 [附件匹配](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/attachments/localMatch.ts) · [文件后处理](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/attachments/index.ts#L23) · [工具](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/tools.ts) · [翻译器](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/translators.ts) · [大纲提交](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/modules/outline/task.ts#L297) |

Jadense 可借鉴按来源分工、候选证据和逐字段事务校验。中文来源优先做一个接口的合成验证，再扩大覆盖。现有任务队列会等待候选交互；Jadense 的候选审阅状态可以释放查询执行槽。PDF 附件和大纲涉及文件与数据库两类提交，单独定义失败恢复。[Jasminum 任务队列](https://github.com/l0o0/jasminum/blob/c7b63cc486bd6dc9ab48bbc56eff2fd15a48e6a6/src/utils/task.ts#L254)

## DOI Manager · DOI 查找、验证与转换

| 功能 | 代码路径与行为 |
| --- | --- |
| 运行入口与范围 | 原生条目菜单提供「短 DOI」「长 DOI」「验证与清理」；新增条目的自动模式默认取长 DOI。批处理筛选期刊论文、会议论文，排除 Feed；利用进度窗串行处理。 [自动模式](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/prefs.js#L1) · [批处理](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/zoteroshortdoi.js#L491) |
| 清理与长短 DOI | `cleanDOI` 清理已填标识符，`doi.org` Handle API 查找和验证长短 DOI，`shortdoi.org` JSON 服务创建短 DOI。结果可直接改写原生 DOI 字段，异常用 Zotero 标签记录。 [清理与写入](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/zoteroshortdoi.js#L453) · [转换和验证](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/zoteroshortdoi.js#L566) |
| 查找缺失 DOI | 将条目转成 OpenURL `ContextObject`，请求 Crossref `multihit=true`，解析 XML。单一 resolved 写入 DOI 或继续转换，unresolved 加标签，multiresolved 通过结果网页附件交给用户选择。 [Crossref 实现](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/zoteroshortdoi.js#L789) · [Crossref OpenURL 文档](https://www.crossref.org/documentation/retrieve-metadata/openurl)

缺 DOI 分支发起回调式请求后立即返回，外层和回调都能推进批次。这个路径说明合并查询、写入与计数前须定义每项终态。Jadense 可将清理、解析和匹配作为三个检查结果，把错误、候选和复核结果留在任务中。解析命中时再用题名、作者和版本证据确认文献身份。[DOI Manager 队列与查询](https://github.com/bwiernik/zotero-shortdoi/blob/bf70d0ba543ed09b92f092de39c4c9a74c719eb4/zoteroshortdoi.js#L542)

## Better BibTeX · 引文键与导出

| 功能 | 代码路径与行为 |
| --- | --- |
| 引文键生成与冲突 | `KeyManager` 管理手动生成、重算和变更通知，读写原生 `citationKey`，默认保留已有键。格式器编译公式。`propose()` 检查库内或全局冲突并分配后缀。只读条目可用仅供导出的缓存键。 [键管理](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/key-manager.ts#L351) · [格式器](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/key-manager/formatter.ts) |
| Zotero 8 引文键迁移 | 旧版 pinned `Extra` 值由宿主迁移。BBT 的迁移再读取旧键库、比对文库与条目身份和原生键，遇冲突提供保留或覆盖的选择与备份。原生引文键可走 Zotero 同步。 [迁移流程](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/key-manager/migrate.ts#L46) · [BBT 引文键说明](https://retorque.re/zotero-better-bibtex/citing/) |
| BibTeX、BibLaTeX 与 Quick Copy | 通过 Zotero 注册转换器，序列化选中条目、文库或收藏夹，针对不同导出格式映射字段并处理 LaTeX 转义。后台导出用 ChromeWorker 及缓存，具备原生导出回退。Quick Copy 可生成 LaTeX、Pandoc、Typst 等文本，AUX 扫描能按键回查。 [转换器运行入口](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/translators.ts#L191) · [BibTeX 导出器](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/translators/bibtex/exporter.ts) · [导出指南](https://retorque.re/zotero-better-bibtex/exporting/) |
| 持续导出与集成 | 自动导出记录范围、路径、转换器和选项。根据条目和收藏夹变更找出受影响的目标，对同一路径去抖并失效缓存。另有 LaTeX/编辑器集成、本机 JSON-RPC、Git 导出钩子。 [自动导出](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/auto-export.ts#L319) · [事件分发](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/events.ts#L239) · [JSON-RPC](https://github.com/retorquere/zotero-better-bibtex/blob/a43de5246abae08ede6da6bc409323f18d8f0723/content/json-rpc.ts#L775) |

Jadense 支持范围覆盖原生键时代，直接读取 `citationKey`。已安装转换器可通过宿主导出扩展格式。旧 BBT 数据库、迁移工具、公式 DSL 与持续导出属于 BBT 已有工作流。未来如有补空需要，先验证与 BBT 共装时的单一写入归属。根许可与包声明有差异，源码和素材引入需单独核对。

## Linter for Zotero · 规则、批处理和元数据刷新

| 功能 | 代码路径与行为 |
| --- | --- |
| 规则注册与范围 | 稳定规则 ID，定义 item type、字段、普通规则与显式工具，可有准备、配置和报告逻辑。顺序决定先后修改，偏好决定启用集合。标签、附件作用域在当前执行代码中尚未实现。 [规则接口](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/rule-base.ts#L24) · [有序注册表](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/index.ts#L40) |
| 检查执行和停止 | 条目、收藏夹菜单和新增观察器进入相同 runner。自动模式默认启用，排除附件、Feed、空标题，组库默认也排除。批次串行、条目限并发、单条目内有序执行。规则直接改宿主对象，批次结束用事务保存并调用原生撤销。停止跳过未开始任务，已修改部分仍可能保存。超时包装只结束等待。 [通知接入](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/hooks.ts#L55) · [运行器](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/runner.ts#L205) · [超时工具](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/utils/wait.ts#L51) |
| 本地格式化及疑重 | 规则处理语言、日期、页码、期刊会议字段、姓名与标点。期刊缩写用词表及可选 ISO4 推断，菜单能设标题富文本。「疑似重复」包装 Zotero 原生 `Duplicates`，可导航到原生视图。 [缩写规则](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/require-abbr.ts#L25) · [疑重规则](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/no-item-duplication.ts#L8) |
| DOI 与元数据刷新 | 缺 DOI 的文章使用 Crossref OpenURL 接受唯一结果，Handle API 可展开短 DOI，短 DOI 用 `Extra` 的 `short-doi` 保存。刷新工具先补标识符，再按 arXiv、标识符/条目转换器、Semantic Scholar、URL 转换器依次取可用响应。对话提供补空或全量两种写入方式，并可允许变更类型。 [缺 DOI 规则](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/require-doi.ts#L17) · [长 DOI 规则](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/correct-doi-long.ts#L13) · [刷新入口](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/tool-update-metadata/index.ts#L115) · [来源顺序](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/src/modules/rules/tool-update-metadata/services/index.ts#L6) |

Jadense 可保留规则 ID、适用域、顺序和单项错误回报的模式。默认本地体检由纯规则计算，外部查询和宿主写入分别由用户操作启动。期刊词表、规则实现、文案等来自不同上游时逐件核对。Linter 的 `NOTICE` 是核对素材归属的入口。[Linter NOTICE](https://github.com/northword/zotero-format-metadata/blob/eb77aefaea4ce72de5e479cffb362d34f30973b7/NOTICE)

## 对 Jadense 的设计结论

| 问题 | 样本提供的依据 | 落到 Jadense |
| --- | --- | --- |
| 如何把识别和修改分开 | Jasminum 元数据差异有事务前校验；Linter 提供规则组织和批量执行经验 | 规则与数据源统一产生带来源的候选。审批按字段，提交复查当时的条目内容和权限。 |
| DOI 为什么要有多个状态 | DOI Manager 区分查找、验证、长短转换；Linter 单独保留短号 | 区分格式、解析与身份匹配。以长 DOI 为优先保存形式，在预览展示短号解析和候选证据。 |
| 引文键和重复文献由谁管理 | BBT 已迁移到原生字段；Linter 使用原生重复项 | 原生 `citationKey` 和原生重复项工作流。Jadense 提供可见性、疑重定位和手动导出入口。 |
| 哪些能力适合后续开发 | 中文站点适配、附件导入、自动导出和大纲各有独立副作用 | 先实现可复用的查询和审阅边界；后续按来源稳定性、宿主事务能力及共存测试逐项交付。 |

本方案采用独立实现。业务行为、API 用法和公开协议作为研究证据；源码、翻译、表格词库、转换器、样式和图标的直接引入需要单独核对来源和许可，再按仓库贡献与第三方公告政策处理。[贡献指南](../CONTRIBUTING.md) · [第三方公告](../THIRD_PARTY_NOTICES.md)
