# Jadense in Zotero 使用指南

[返回 README](../README.md) · [Zotero 入门](zotero-guide.md) · [FAQ](faq.md)

新用户可先读[快速入门](quick-start.md)和[安装教程](installation.md)。0.6.22 源码包含完整客户端。在工作台打开「发现前沿 → 更多 → 运行离线演示」，无需账号或密钥。以下版本章节记录各次发行当时的功能和下载情况。

- [0.7.0 对话管理与 PDF 大纲翻译](#update-070)
- [0.6.24 快捷指令与文献解析](#update-0624)
- [0.6.22 完整客户端与离线演示](#update-0622)
- [0.6.21 更新提示与下载渠道](#update-0621)
- [0.6.20 浏览器账号授权与模型配置](#update-0620)
- [0.6.19 证据引用与阅读工作区](#update-0619)
- [0.6.18 免密钥机器翻译](#update-0618)
- [0.6.17 长文批注与引擎安装](#update-0617)
- [0.6.16 重新解析](#update-0616)
- [0.6.15 模型容量与设置体验](#update-0615)
- [0.6.14 证据溯源与互动入门](#update-0614)
- [0.6.13 任务继续、解析状态与阅读字号](#update-0613)
- [0.6.0 对照翻译与引擎配置](#pdf-translation-060)
- [0.6.2 更新提示与阅读入口](#release-062)
- [0.6.10 引擎存储、BYOK 档位与升级](#update-0610)
- [0.6.9 简阅、模型与翻译反馈](#simple-reading-069)

<a id="update-070"></a>

## 0.7.0 对话管理与 PDF 大纲翻译 / Conversation management and PDF outline translation

- 从工作台的对话列表或阅读器历史打开「对话管理」，搜索标题和正文，置顶、归档或还原会话。首次升级会导入旧版仍保留的对话。[对话整理与备份](quick-start.md#15-结果在哪里)
- 在对话输入框打开「快捷指令」，进入管理页面排序、复制所选提示词或批量删除指令。
- 在 Zotero PDF 阅读器打开原生大纲，在大纲工具栏翻译、编辑译文或切换原文。导入新 PDF 时默认自动翻译。在工作台「设置 → 功能配置 → 常规设置 → 大纲翻译」可改为手动。大纲使用选文翻译配置的服务。

- Open **Manage conversations** from the workbench list or reader history to search titles and messages, pin chats, and archive or restore them. The first upgrade imports conversations still available from the previous version.
- Open **Quick commands** in the chat composer to reorder commands, copy selected prompts to the clipboard, or delete commands in bulk.
- Open the native outline in the Zotero PDF reader to translate it, edit the translated titles, or switch back to the originals. By default, newly imported PDF outlines are translated automatically. Switch to manual under **Settings → Feature settings → General settings → Outline translation**. Outlines use the service configured for selection translation.

<a id="update-0624"></a>

## 0.6.24 快捷指令与文献解析 / Quick commands and paper analysis

- 工作台与阅读器共享 AI 对话快捷指令。可使用四条内置示例，也可保存自己的提示词，点击后填入当前草稿。
- 文献解析默认按模型容量处理全文，超长文献分块后汇总。也可选「抽样截断」以节省用量，结果会注明覆盖范围。整篇批注默认建议 30 条，清空后由模型决定。
- 攻玉账号统一使用系统浏览器授权。使用旧手工令牌的用户升级后须重新连接。

- The workbench and reader share chat quick commands. Choose from four examples or save your own prompts and insert them into the current draft.
- Analyze papers in model-sized sections or sample passages to save tokens. The default suggestion is 30 annotations per paper.
- Jadense accounts now use browser authorization. If you used a manual token, reconnect after upgrading.

<a id="update-0622"></a>

## 0.6.22 完整客户端与离线演示 / Full client and offline demo

完整插件客户端现以源码提供，包含发现前沿、论文解析、翻译、同步和本地引擎适配。Jadense 自有客户端代码采用 Apache-2.0。 在工作台打开「发现前沿 → 更多 → 运行离线演示」，可以查看 36 条书目和 16 条入选结果，重启后可在发现历史继续查看。

The complete plugin client is available as source, including Frontier Radar, paper analysis, translation, sync and local engine adapters. Jadense client code is licensed under Apache-2.0. Open Discover frontiers → More → Run offline demo in the workbench.

<a id="update-0621"></a>

## 0.6.21 更新提示与下载渠道 / Update prompts and download channels

在工作台打开「帮助 → 检查更新」。发现新版时可查看当前版本、可用版本和更新要点，并选择百度网盘、夸克网盘或 GitHub。手动检查失败时，也可以从同一窗口打开这些渠道或重试。中文界面优先显示网盘，可点击提取码复制。进入网盘后选择对应版本目录，下载 XPI 后在 Zotero 中覆盖安装。

In the workbench, open **Help → Check for updates**. When a newer version is available, review the versions and release highlights, then choose Baidu Netdisk, Quark Drive, or GitHub. If a manual check fails, use the same dialog to retry or open a download channel. The Chinese interface lists the mirrors first. Click a mirror’s access code to copy it, open the matching version folder, and install the XPI in Zotero over the existing version.

[下载 XPI / Download XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.21/jadense-in-zotero-v0.6.21.xpi) · [Windows x64 完整离线 ZIP / Complete offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.21/jadense-in-zotero-v0.6.21-windows-x64-offline.zip) · [发布说明 / Release notes](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.21)

<a id="update-0620"></a>

## 0.6.20 浏览器账号授权与模型配置 / Browser authorization and model settings

在 Zotero 的「设置 → 连接攻玉」点击「连接攻玉账号」。已有旧版手工令牌的用户点击「改用账号授权」。在浏览器核对账号后点击「授权并连接」，返回 Zotero，在「攻玉学术 → 用户信息」确认账号。同一 Zotero 配置覆盖安装或重启后可继续使用已授权的连接。在攻玉网站的「设置 → 集成 → Zotero 插件」可查看和单独断开设备。

在工作台或 Zotero 原生设置打开「BYOK」，选择提供商后可在同一列表添加或编辑模型，并查看上下文、输出上限、图像与思考能力摘要。

Open **Settings → Connect Jadense** in Zotero and choose **Connect Jadense account**. If you previously used a manual token, choose **Switch to account authorization**. Check your account in the browser, choose **Authorize and connect**, then return to Zotero and confirm the account under **Jadense → Your account**. The same Zotero profile retains its browser-authorized connection after an upgrade or restart. Manage individual devices in **Settings → Integrations → Zotero** on the Jadense website.

Open **BYOK** in the workbench or Zotero preferences to add and edit models for a provider and review context, output limits, image support and thinking capabilities in the model list.

[下载 XPI / Download XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.20/jadense-in-zotero-v0.6.20.xpi) · [Windows x64 完整离线 ZIP / Complete offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.20/jadense-in-zotero-v0.6.20-windows-x64-offline.zip) · [发布说明 / Release notes](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.20)

<a id="update-0619"></a>

## 0.6.19 证据引用与阅读工作区 / Evidence citations and reading tools

1. **核对引用。** 在工作台或阅读器输入区开启「证据溯源」，关联 PDF 后提问。鼠标悬停或用键盘聚焦角标可预览原文。点击角标会跳到对应页，有原文坐标时会高亮。同一篇论文的两处论断可能分别引用不同段落，各有自己的角标。已有回答中，能与本地原文绑定的角标会收起紧挨它的旧页码标签。关闭溯源后，新回答沿用文字引用。
2. **切换阅读版本。** 在阅读器侧栏打开解析总结、笔记或参考文献，使用版本控件查看同一版的三项成果。打开旧译文可以直接阅读。对话生成期间可以切换会话，再从状态提示返回。再次点击「＋」时，未发送的草稿和附件会保留。
3. **核对工作台操作。** 在成果笔记旁选择「查看原文」可打开匹配的 PDF 批注。上传前核对当前选中的条目、目标收藏夹和是否包含 PDF。在诊断列表中选中记录，可单独复制其脱敏内容。

In Reader or workbench Chat, enable **Evidence tracing** and ask about a linked PDF. Hover over or focus a citation number to preview its passage. Click it to open the source page and highlight the passage when coordinates are available. Saved replies hide a duplicate page label next to a locally matched citation. In the Reader, choosing an analysis version updates its summary, notes and references together. The workbench lets you open a matching annotation, check an upload’s contents and destination, and copy an individual diagnostic entry.

Windows Zotero 10.0.8 的自动化验证中，焦点转回 PDF 后曾出现等待来源浮层收起超时。如果浮层仍在，可按 Esc 关闭。

覆盖安装新版 XPI 即可。Windows x64 完整离线包附带 PDF 与 OCR 引擎，已有引擎可继续使用。[下载 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.19/jadense-in-zotero-v0.6.19.xpi) · [Windows x64 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.19/jadense-in-zotero-v0.6.19-windows-x64-offline.zip) · [发布说明](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.19)

<a id="update-0618"></a>
## 0.6.18 免密钥机器翻译 / Keyless machine translation

### 操作与配置

在 Zotero 的「功能配置」中打开「选文翻译」或「对照翻译」，选择「机器翻译」和所需服务。选用在线服务会把待翻译文本发送给该服务。LibreTranslate 需要先在 `127.0.0.1:5000` 启动免密钥实例并安装对应语言模型。服务可用性取决于网络和服务端限制。

### 升级与兼容

覆盖安装新版 XPI 即可。既有 Bing、Google 设置和已保存的译文继续可用。完整离线套装适用于 Windows x64，其中的 PDF 与 OCR 引擎沿用上一版。

### 验证与下载

正式完整版 XPI 已通过制品校验。各新增翻译服务的线上联通性未在本次发布中复测。

[下载 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.18/jadense-in-zotero-v0.6.18.xpi) · [Windows x64 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.18/jadense-in-zotero-v0.6.18-windows-x64-offline.zip)。校验值见同版 DISTRIBUTION-SHA256SUMS。

<a id="update-0617"></a>
## 0.6.17 长文批注与引擎安装 / Annotations and engine setup

### 操作与配置

在 Zotero 插件设置或工作台的「文献解析」设置中填写批注建议数；留空时按内容选择。该数值只影响新任务，不是硬性上限。Windows 用户可在引擎设置中检测或准备环境，两份引擎仍分别导入。

### 升级与兼容

覆盖安装新版 XPI 即可；无需因本次更新重新下载已安装的引擎。原文尚未读完、用户主动停止或原文定位失败时，不会当作已完成写入。旧版本没有保存的批注无法补回。完整离线套装适用于 Windows x64。

### 验证与下载

开发阶段的汇总恢复与批注设置专项分别通过 208 项和 181 项测试（覆盖有重叠）；Windows x64 上验证了 OCR、PDF 版面推理及隔离 Zotero 设置页。未实测真实付费模型、ARM64 或干净系统中的 UAC 流程。

[下载 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.17/jadense-in-zotero-v0.6.17.xpi) · [Windows x64 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.17/jadense-in-zotero-v0.6.17-windows-x64-offline.zip)。校验值见同版 DISTRIBUTION-SHA256SUMS。

<a id="update-0616"></a>
## 0.6.16 重新解析 / Reanalyze

### 操作与配置

在文献解析详情中，点击「继续解析」复用原任务进度；点击「重新解析」并确认后创建新任务。正在运行的任务需先停止。阅读器原「解析」按钮在存在未完成任务时显示「继续解析」。

Reanalyze is available in analysis details after stopping active work. Continue analysis keeps the original task and progress; Reanalyze creates new task and request identities after confirmation.

### 升级与兼容

直接安装新版 XPI，保留账号、模型设置、引擎、已有笔记与批注。重新解析使用当前模型重新读取文献，不复用旧任务的请求身份；旧请求在服务端的执行和计费状态不会因此重置，也不承诺退还原请求积分。可能产生新模型费用。本次无需新增服务端部署或引擎安装。

Install the new XPI over the existing version. Settings, engines, saved notes and annotations remain available. Reanalysis may incur new charges and does not reset the old request's server execution or billing state. No new server deployment or engine installation is required for this change.

### 验证与下载

复用开发阶段验证：116 项相关测试、TypeScript、定向 ESLint，以及 Windows / Zotero 原生隔离 profile 中的新任务身份、确认取消、继续原任务、冷启动恢复、浅深色窄栏与 150% 字号检查。中英文按钮与确认交互有 DOM 回归覆盖；其他系统、Zotero 8/9 和真实付费模型未实测。发行阶段仅核对正式包身份与传输结果，不重复功能测试。

GitHub 提供 XPI、Windows x64 完整离线 ZIP、两份独立引擎及摘要。官网及自动更新、百度与夸克镜像使用同一正式 XPI；各渠道完成状态以发布回执为准。源码公开范围不含私有前沿追踪模块，官方完整发行包含该功能。


<a id="update-0615"></a>
## 0.6.15 模型容量与设置体验 / Model capacity and settings

### 操作与配置

在「设置 → 功能配置」选择各功能使用的模型。翻译预算留空时按可获取的模型能力自动规划；已有数字限额继续保留，可清空恢复自动。BYOK 模型可填写上下文窗口和输出上限。文献解析按可读原文和模型容量分批执行，分批处理可能产生多次调用及费用；查看覆盖提示并核对原文，不代表任意长文都能在一次请求中完整读取。

原生 Zotero 设置使用独立页签和自然滚动，与工作台共享同一偏好数据。通过原有入口调整模型、主题和引擎配置即可，无需重新录入现有设置。完整离线 ZIP 解压后，在外置依赖配置中分别导入 PDF 与 OCR 引擎 ZIP；已安装且就绪的引擎无需重装。

### 升级与兼容

在 Zotero「工具 → 插件 → 齿轮 → 从文件安装插件」选择 `jadense-in-zotero-v0.6.15.xpi`，按提示重启。相同 .cn 插件身份保留已有设置和本地历史。Manifest 声明 Zotero 8.0–10.0.*；完整离线套装仅适用 Windows x64。官方完整包包含发现前沿，公开源码独立构建为基础版。AI 仍调用所选在线服务。

攻玉 Auto 模型容量和平台输出预算需要配套服务端更新；本次只发布插件，不包含服务端部署，旧服务端环境不能据此保证这两项能力。具体模型与 BYOK 的本地容量规划可使用已知能力；目录暂不可用时不因缺失可选信息阻断普通功能。旧未确认的付费请求保留原执行身份，不因升级盲目重发。

Jadense Auto capacity and platform output budgets require a matching server update, which is not deployed as part of this plugin release. Existing numeric translation limits remain manual until cleared. Old truncated text cannot be restored, and model capacity is estimated with headroom rather than guaranteed for every provider.

### 验证与下载

复用开发阶段记录：模型容量修复的 1596 项插件测试、相关静态与类型检查和 18 项隔离原生验证；品牌相关 136 项测试及原生验证；设置相关 90 项测试与中英文各 19 项最终宿主检查。原生环境覆盖 Windows 11 / Zotero 10.0.8（各记录范围不同），使用隔离 profile 和合成服务。未实测其他系统、Zotero 8/9、真实付费 Provider 或完整付费 PDF 翻译。既有综合 feature-settings 脚本与当前统一翻译模型界面不符，不能声称该旧套件通过。

发行阶段仅核对 production/full 包身份、引擎匹配、摘要与渠道传输，不重复插件功能测试。正式标签与附件保持不可变。

- [下载 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.15/jadense-in-zotero-v0.6.15.xpi)
- [下载 Windows x64 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.15/jadense-in-zotero-v0.6.15-windows-x64-offline.zip)
- [全部制品校验和](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.15/DISTRIBUTION-SHA256SUMS)
- [百度网盘](https://pan.baidu.com/s/1YXrqXBao6uEA2BZKz1WlTw?pwd=4sci)（提取码 4sci） · [夸克网盘](https://pan.quark.cn/s/15513357f57d?pwd=H2RJ)（提取码 H2RJ）


<a id="update-0614"></a>
## 0.6.14 证据溯源与互动入门 / Evidence tracing and onboarding

在工作台或 PDF 阅读器的输入区开启「证据溯源」，关联可提取正文的 PDF 后提问。默认关闭，只影响后续请求；旧回复不会自动补造引用。行内数字可预览原句并定位 PDF，底部来源入口按需列出文献与原文片段。同一原句重复引用沿用编号，不同论文和段落分别定位；没有准确矩形时按页定位。来源失效只影响该引用，不阻断问答。来源原文不等于结论得到证明，仍需人工核对；普通摘要不能代替原文证据。

从「帮助 → 入门教学」或侧栏底部教学图标打开三步引导，选择攻玉或 BYOK、主动发送「你好」、按需准备 OCR 与 PDF 引擎。进度保存在本机，可继续或跳过；旧用户升级不强制重新教学。发送「你好」可能计费，浏览引导不自动请求模型或安装引擎。离线帮助列出下载渠道，完整套装解压后需要分别导入其中两个引擎 ZIP。

Enable **Evidence tracing** in the workbench or Reader composer and ask about a linked PDF with extractable text. It is off by default and affects future requests only. Inline numbers preview passages and navigate to the original PDF; reply actions open the source list on demand. Repeated citations reuse their number, and different papers/passages retain separate navigation targets. Missing coordinates fall back to page navigation. Unavailable references do not block chat, and a cited passage is not proof that the model's claim is correct.

Open **Help → Getting started** or the tutorial icon at the bottom of the sidebar for resumable onboarding: choose Jadense/BYOK, explicitly send Hello, then optionally prepare document engines. Existing users are not forced to repeat it after upgrading. Sending Hello may incur model charges; browsing the guide does not automatically call a model or install engines. Offline help explains downloading the complete kit and importing its two engine ZIP files separately.

更新保留设置和本地历史。完整离线套装适用 Windows x64；证据溯源开发验证覆盖 Windows / Zotero 10.0.7 的双语、主题、窄侧栏、跨 PDF 定位与历史恢复，其他系统及真实服务的引用遵循性未实测。详见 [v0.6.14 发布说明](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.14)。

<a id="update-0613"></a>

## 0.6.13：任务继续、解析状态与阅读字号（2026-10-21）

- **继续解析与对照翻译**：文献解析详情新增「继续解析」。网络、限流等可恢复故障会保留进度并等待恢复；重启 Zotero 后，此前明确运行的新版解析和 PDF 翻译任务可继续。主动点击停止或取消后保持暂停，需手动继续；关闭工作台或阅读面板不会停止后台任务。旧任务缺少运行记录时不会自动开始收费请求。
- **复用已完成内容**：恢复优先核对原请求并复用已完成内容。解析模型结果完整保存后，只补本地历史与批注；PDF 译文已保存、但生成 PDF 或保存文件失败时，只重做本地排版或保存。账号、权限、原 PDF 或模型设置不匹配时，先按状态提示处理；未确认的 BYOK 执行需先核对提供商，不能保证自动恢复。补充缺失内容或主动重新翻译仍可能产生费用，攻玉请求恢复依赖相应服务端支持。
- **看清解析状态**：正常完成不会仅因长文抽样说明显示「解析异常」。暂停、等待恢复与需处理的问题分别显示；影响阅读的缺页、模型失败和保存失败仍保留。长文覆盖策略不变，仍应对照原文核查结论；已有总结与笔记正文不会被改写。
- **选文与简阅字号**：选文翻译浮窗左下角「外观 → 译文字号」支持 80%–200%，只调整译文正文。「简阅操作 → 阅读与视图 → 文字大小」支持相同范围；多屏简阅窗口也提供「文字大小」。两者各自保存，默认 100%，可恢复默认，不改变原 PDF 或重新请求翻译。
- **PDF 译文缩放**：在对照翻译的「更多 → 阅读与视图 → 译文缩放」输入 25%–500%，或使用加减与 100% 按钮。开启「同步滚动」时两侧一起缩放；关闭后可单独调整译文。显示调整保留阅读位置，不改变译文内容，也不触发翻译。
- **PDF 失效任务的操作**：若任务提示来源或翻译配置已变化，主按钮和重试入口改为「按当前设置重新翻译」，明确新建任务并保留旧成果。存在未确认 BYOK 请求时，会先提示重复计费风险。若你未修改 PDF 或设置却收到这一提示，原始原因仍在调查；此入口改进不代表根因已解决。可先保留成果并从「帮助 → 错误诊断」导出诊断，再决定是否重新翻译。
- **安装与兼容**：下载 [0.6.13 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.13/jadense-in-zotero-v0.6.13.xpi)，在 Zotero「工具 → 插件 → 齿轮 → 从文件安装插件」覆盖安装并重启。Windows x64 可选择[完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.13/jadense-in-zotero-v0.6.13-windows-x64-offline.zip)。相同 .cn 身份保留设置和本地历史；已暂停任务不会因升级自动执行。官方完整包包含发现前沿，公开源码构建为基础版；官网自动更新渠道独立。

### English

Analysis details add **Continue analysis**. Recoverable network or rate-limit failures retain progress and wait before continuing. New analysis and PDF translation tasks that were running can resume after restarting Zotero; explicitly stopped or cancelled tasks remain paused until you continue them. Closing a workspace or reading panel does not stop background work. Older tasks without a saved running state do not automatically start paid requests.

Recovery first checks the original request and reuses completed work. Once analysis output is fully saved, only local history or annotations need completion. If translated passages are saved but PDF generation or file saving fails, recovery only repeats local typesetting or saving. Resolve account, permission, source-PDF or model-setting issues as indicated. Check the provider before retrying an unconfirmed BYOK request; automatic recovery is not guaranteed. Generating missing content or translating again may incur fees, and Jadense request recovery requires matching server support.

Sampling notices no longer mark completed analysis as failed. Paused, waiting and action-required states are distinct; missing pages and model/save failures remain visible. Long-paper coverage is unchanged, and existing summaries and notes are not rewritten. Continue checking conclusions against the original paper.

Use **Appearance → Translation text size** in the selection-translation panel for 80%–200% text size. In Reading mode, use **Reading actions → Reading and view → Text size**; the separate window also provides Text size. Both settings are saved independently and default to 100%. In bilingual PDF translation, use **More → Reading and view → Translation zoom** for 25%–500% zoom. With Sync scroll enabled, both PDFs zoom together; otherwise only the translation changes. These controls do not change translation content or send model requests, and PDF zoom preserves the reading position.

Tasks blocked by source or configuration checks now offer **Translate again with current settings**, which starts a new task and retains old results. Unconfirmed BYOK requests still require confirmation of possible duplicate charges. Reports of configuration-change errors without changes to the PDF or settings remain under investigation; the clearer action does not resolve that original cause. Preserve existing results and export diagnostics from **Help → Error diagnostics** before deciding whether to translate again.

Download the [0.6.13 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.13/jadense-in-zotero-v0.6.13.xpi), install it over the existing plugin and restart Zotero. Windows x64 users can choose the [complete offline ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.13/jadense-in-zotero-v0.6.13-windows-x64-offline.zip). Settings and local history for the same .cn identity are retained; paused tasks stay paused. Official full packages include Discover frontiers, while public-source builds are base distributions. Website updates are managed separately.

<a id="update-0612"></a>

## 0.6.12：发现视图、文献卡片与检索模式（2026-10-18）

- **首页、进行、结果**：侧栏“发现前沿”进入首页，选择“开始发现”或历史记录进入相应运行。进行页显示小玉进度和停止操作，结果页显示文献；通过左上角返回首页。返回首页不会停止正在执行的任务。
- **阅读与收藏**：结果以文献卡片展示，按需展开摘要和 AI 评价，通过原文入口继续阅读；在文献操作中收藏条目或包含 PDF，选择 Zotero 目标库／收藏夹。下载或导入失败时查看对应反馈后重试，来源没有可用 PDF 时不能保证下载成功。
- **检索模式**：打开“编辑兴趣档案”，输入关键词或完整短语并按 Enter 添加。在“检索模式”选择“并集模式”（默认，标题或摘要匹配任意一项）或“交集模式”（标题或摘要须命中每一项），之后仍需 AI 初筛判断是否入选。悬停、点击或键盘聚焦旁边的帮助按钮可查看示例。保存档案后再开始发现；保存本身不启动检索。旧档案未设置模式时使用并集。
- **配置与费用**：通用模式使用 arXiv，攻玉模式可选 13 个来源；默认最近 3 天、最多 30 篇，AI 评价和每日追踪关闭。模型在“设置 → 功能配置 → 发现前沿”选择。中文词先翻译为英文再检索，可能产生模型费用；每日追踪需要 Zotero 保持运行。AI 与来源可用性依赖相应服务。
- **升级**：下载 0.6.12 本版 XPI，在 Zotero“工具 → 插件 → 齿轮 → 从文件安装插件”覆盖安装并重启。相同 .cn 插件身份保留设置和本地历史，不重复执行已完成的 0.6.10 模型迁移。完整包包含发现前沿，公开源码基础版不含此模块；官网自动更新渠道独立。

### English

The sidebar opens Discover frontiers at home. Start discovery or select a history entry to view a run. Progress and results have separate views; Stop remains on the progress page, and the top-left back action returns home without stopping the run. Paper cards provide expandable abstracts/reviews, original-paper links and save/PDF actions with a Zotero destination picker. Check individual feedback before retrying an unavailable download or failed import.

In **Edit interests**, enter keywords or complete phrases and press Enter. **Any-keyword mode** is the default: a title or abstract match for any phrase enters AI screening. **All-keyword mode** requires every phrase to match before screening. Hover, click or focus each help button for examples. Save first, then start discovery; saving does not search. Existing profiles without a mode use any-keyword matching.

Standard mode uses arXiv; Jadense mode offers 13 sources. Defaults remain the last three days and 30 candidates, with AI reviews and daily runs off. Choose the model under Settings → Feature settings → Discover frontiers. Chinese keywords are translated before searching and may use paid model calls; daily runs require Zotero to remain open. Install the 0.6.12 XPI and restart. Settings and local history for the same .cn identity are retained. Official full packages include Discover frontiers; public-source base builds omit it. Website updates are managed separately.

![发现结果文献卡片 / Discovery result cards](images/guide-discovery-0612.png)

![兴趣档案检索模式帮助 / Search-mode help](images/guide-search-modes-0612.png)

<a id="update-0611"></a>

## 0.6.11：发现前沿、PDF 上传与翻译（2026-10-15）

- **发现前沿**：官方完整安装包的侧栏入口更新为“发现前沿”。编辑兴趣档案并保存，再点“开始发现”；保存不会自动检索。首页显示兴趣与今日状态，下方发现历史可查看过去的结果。扫描时显示当前文献题录，摘要和 AI 评价可按需展开。说明文字居中，支持中英文、浅深色、窄窗和字号缩放。
- **来源与配置**：通用模式检索 arXiv，攻玉模式可选择 13 个来源；AI 功能在“设置 → 功能配置 → 发现前沿”选择独立模型。最近 3 天、最多 30 篇候选，AI 评价和每日追踪默认关闭；每日追踪需 Zotero 保持运行。中文关键词可能需要所选模型翻译。公开源码的基础版不含此可选模块。
- **收藏 PDF 上传**：连接攻玉并选择目标收藏夹后，可上传所选条目或收藏夹并包含 PDF。上传中断后再次执行可继续未完成意图；若提示“PDF 已保存，待关联”，再次上传将继续关联，保留已有文件。此恢复能力依赖服务端配套支持；服务端不支持或返回错误时会显示失败，不代表上传成功。元数据上传与 PDF 状态分别显示。
- **翻译与模型**：改进简阅/PDF 翻译的部分结果保留、停止与未确认请求反馈；按界面提示处理未确认请求，重试仍可能产生费用。模型目录以 Auto 和直接模型展示，功能选择继续保留。
- **升级**：下载 0.6.11 XPI，在 Zotero“工具 → 插件 → 齿轮 → 从文件安装插件”覆盖安装并重启。相同 .cn 插件身份保留设置与历史；从 0.6.10 升级不重复执行其已完成的默认模型迁移。官网自动更新渠道独立。

### English

The official full package renames Frontier Radar to **Discover frontiers**. Save your interests, then choose **Start discovery**; saving alone does not run a search. The welcome page shows today's state and saved interests, with earlier runs in Discovery history. The scanning view shows the current paper; abstracts and AI reviews remain collapsed until opened. Centered descriptions, narrow windows, both themes and font scaling are supported.

Standard mode uses arXiv; Jadense mode supports 13 selectable sources. Choose the separate model in Settings → Feature settings → Discover frontiers. Defaults are the last three days and 30 candidates, with AI reviews and daily tracking off. Daily tracking requires Zotero to remain running. Translating Chinese interests can use the selected model. Public-source base builds omit this optional module.

For PDF uploads, connect Jadense, choose a destination folder and upload selected items or a collection with PDFs enabled. Retry an interrupted upload to continue its pending intent. “PDFs saved, awaiting association” means the file is retained and retry continues association. This recovery requires matching server support; unsupported requests or server errors remain visible failures. Metadata and PDF results are reported separately.

Reading/PDF translation better preserves partial results and reports stopped or unconfirmed requests. Follow the displayed recovery instructions; retries may incur additional charges. Model menus show Auto alongside direct models. Install the 0.6.11 XPI over the previous .cn plugin and restart Zotero. Settings and history are retained; completed 0.6.10 default-model migration does not run again. Website automatic updates are managed separately.

![发现前沿居中说明与发现历史 / Centered welcome and discovery history](images/guide-discovery-0611.png)

## 目录

- [1. 安装并打开工作台](#install)
  - [1.1 下载与安装](#download-install)
  - [1.2 打开工作台](#open-workbench)
- [2. 配置 AI](#configure-ai)
  - [2.1 BYOK：保存提供商](#byok-provider)
  - [2.2 BYOK：添加模型](#byok-model)
  - [2.3 选择功能模型](#feature-models)
  - [2.4 连接攻玉](#connect)
- [3. 阅读操作](#reading)
  - [3.1 论文问答](#paper-chat)
  - [3.2 选文翻译](#selection-translation)
  - [3.3 全文翻译](#full-translation)
  - [3.4 文献解析](#paper-analysis)
  - [3.5 参考文献核验与导入](#references)
  - [3.6 图片解读](#figures)
  - [3.7 查看历史与恢复任务](#history)
- [4. 个性化与文献上传](#preferences)
  - [4.1 语言、主题与快捷键](#appearance)
  - [4.2 上传到攻玉](#upload)

本指南包含 0.6.22 的当前操作与往期版本说明；各版变化按版本分别列出。部分配图沿用 0.4.4 构建与合成数据：配置表单与解析历史来自真实 Manager 的浏览器预览，阅读器和功能配置来自 Windows / Zotero 10.0.2 隔离环境；0.6.9 简阅图来自 Windows / Zotero 10.0.3 隔离环境。示例 URL、模型 ID、输出量及模拟结果仅说明操作位置，不是推荐配置或真实模型效果；不含真实凭据。

<a id="install"></a>

## 1. 安装并打开工作台

<a id="download-install"></a>

### 1.1 下载与安装

下载 [v0.6.22 XPI](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22.xpi)，不要下载 Source code 压缩包。在 Zotero 的「工具 → 插件」打开插件管理器，通过齿轮菜单「从文件安装插件」选择 XPI，按提示重启。

<a id="windows-x64-zip-离线安装"></a>
<a id="windows-x64-zip-offline-installation"></a>

#### Windows x64 ZIP 离线安装

完整离线 ZIP 适用于 Windows x64，包含同一版本的插件 XPI、PDF 版面解析引擎 ZIP、本机 OCR 引擎 ZIP 和 PDF 安装指南。可在有网络的电脑下载后复制到目标电脑；该套装可离线安装两种引擎，无需预装系统 Python/uv 或管理员权限。建议先预留约 6 GiB 磁盘空间，以容纳下载包、解压目录及安装时的临时文件。

下载 [v0.6.22 完整离线 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v0.6.22/jadense-in-zotero-v0.6.22-windows-x64-offline.zip)。使用套装内的 XPI 与引擎 ZIP，避免混淆版本。

1. 下载 `jadense-in-zotero-v0.6.22-windows-x64-offline.zip`，解压到本地文件夹。不要把外层 ZIP 或 Source code ZIP 直接交给 Zotero 安装。
2. 保留解压目录中的两个引擎 ZIP 原样，不要再次解压。
3. 打开 Zotero「工具 → 插件」，点插件管理器齿轮菜单中的「从文件安装插件」，选择解压目录中的 `jadense-in-zotero-v0.6.22.xpi`，然后重启 Zotero。
4. 打开「设置 → 外置依赖配置 → 版面解析引擎 → 导入离线包」，选择该目录中的 `jadense-pdf-engine-*.zip`，等待状态显示引擎已就绪。PDF 排版引擎是全文翻译所需的可选组件。
5. 在同一设置页「本机 OCR → 导入离线包」，选择 `jadense-ocr-engine-*.zip`，等待验证完成并显示 OCR 已就绪。PDF 与 OCR 可以分别安装；全文 OCR 模型包含在套装中。选文公式增强使用额外的 CodeFormulaV2 模型，首次启用仍需下载。

导入时插件会检查 PDF 引擎的模型、字体和 PDF 渲染，以及 OCR 引擎的全文识别模型。检查通过后才替换对应引擎，失败会保留原有安装。仅把 ZIP 放进目录或解压引擎 ZIP 不会完成安装。离线安装的是本机依赖；论文问答和全文翻译仍需配置服务，AI 请求需要网络。

插件会在单独的 PowerShell 子进程中使用 `-ExecutionPolicy Bypass` 执行 Windows 安装器；通常不需要改系统设置。若提示脚本被禁止运行，在 PowerShell 执行 `Get-ExecutionPolicy -List`。如果 `MachinePolicy` 和 `UserPolicy` 都是 `Undefined`，不用改 `CurrentUser`：插件已在子进程设置 Bypass，请继续检查下方的程序拦截记录；手动运行安装器时按 [版面引擎指南](pdf-engine.md#windows) 使用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ...`。若 `MachinePolicy` 或 `UserPolicy` 已被设备设置指定，在事件查看器的 **应用程序和服务日志 → Microsoft → Windows → AppLocker** 或 **CodeIntegrity → Operational** 查找被阻止的脚本或程序，并将具体路径与事件交给设备策略维护者放行。

若提示无法写入或程序被拦截，打开 **Windows 安全中心 → 病毒和威胁防护 → 保护历史记录** 查看拦截对象。若“受控文件夹访问”拦截了 Zotero、PowerShell 或引擎 Python，可在 **勒索软件防护 → 允许应用通过受控文件夹访问** 添加保护历史中显示的程序，再重试导入。先检查磁盘可用空间；如果路径过深，0.6.6 已缩短解压临时目录。遇到 `Unexpected UTF-8 BOM`，安装 0.6.6 XPI 后重新导入原始 ZIP。

若 PDF 引擎健康检查提示缺少 Microsoft Visual C++ Redistributable，先确认系统是否有适用于 x64 的运行库；确实缺失时，可在有网络的电脑从 [Microsoft 官方地址](https://aka.ms/vs/17/release/vc_redist.x64.exe)取得安装程序，复制到目标电脑后按组织权限安装，再重新导入引擎。两种引擎导入本身无需管理员权限，但补装系统运行库可能需要管理员。若运行库已安装，但 Zotero 使用很深的自定义 profile 路径，DLL 路径过长也可能触发相同提示；先在较短路径的隔离 profile 复测，并按 Zotero 的 profile 管理流程迁移，勿直接改动文献数据目录。

The complete offline ZIP is for Windows x64 and contains the matching XPI, PDF layout-engine ZIP, local OCR-engine ZIP and an installation guide. Extract the outer ZIP, install the included XPI through **Tools → Add-ons → gear menu → Install Add-on From File**, and restart Zotero. Then use **Settings → External dependencies → Layout parsing engine → Import offline package** for the PDF ZIP and **Local OCR → Import offline package** for the OCR ZIP. Import the engine ZIPs directly; do not extract them. No system Python/uv or administrator access is required. The plugin checks each engine before replacing an existing installation. AI requests still require a configured service and network access.

Download the complete ZIP from the [v0.6.10 release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.10). Use the XPI and engine ZIPs inside that suite together.

The plugin starts installers with `-ExecutionPolicy Bypass` in a separate PowerShell process, so the default Windows execution policy normally needs no change. If a script is blocked, run `Get-ExecutionPolicy -List`. When `MachinePolicy` and `UserPolicy` are both `Undefined`, leave `CurrentUser` unchanged and inspect the program-blocking records below; for manual installation, use the `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ...` command in the [PDF guide](pdf-engine.en.md). If either device policy is set, inspect the AppLocker or CodeIntegrity Operational event log for the blocked path and have that specific rule changed by the device policy maintainer. For blocked profile writes, inspect **Windows Security → Virus & threat protection → Protection history**. If Controlled folder access names Zotero, PowerShell or engine Python, allow that named program under **Ransomware protection → Allow an app through Controlled folder access** and retry. For `Unexpected UTF-8 BOM`, install the 0.6.6 XPI and import the original ZIP again.

If the PDF engine check reports a missing Microsoft Visual C++ Redistributable, verify the x64 runtime first. If absent, obtain the [official Microsoft installer](https://aka.ms/vs/17/release/vc_redist.x64.exe) on a connected computer, transfer it, install it under your organization's policy, and retry the engine import. Engine imports themselves do not require administrator access, but installing the system runtime may. If the runtime is present but a custom Zotero profile is nested in a very deep path, a DLL path length limit can produce the same message; retry with an isolated short-path profile and use Zotero's profile management procedure before moving an existing profile.

<a id="release-062"></a>

从 0.6.2 起，工作台「帮助 → 检查更新」和新版本提示会显示最新 GitHub Release 的更新要点，并提供下载入口；从 0.6.21 起，检查失败也可通过百度网盘、夸克网盘或 GitHub 下载，下载 XPI 后在 Zotero 中安装。0.6.9 的「对照翻译」保持顶部入口，窄窗缩为带提示的图标；简阅等操作可从「•••」菜单进入。收起 Zotero 原生侧栏时，插件侧栏同步收起，需要时再次点击阅读操作打开。

From 0.6.2 onward, **Help → Check for updates** and the new-version prompt show highlights from the latest GitHub Release with a download link. From 0.6.21, use Baidu Netdisk, Quark Drive, or GitHub when a check fails, then install the XPI in Zotero. In 0.6.9, Bilingual PDF retains a top toolbar entry that becomes a labelled icon in narrow windows; Reading mode and other actions remain in the **•••** menu. Closing Zotero's native pane also closes the plugin sidebar; use a reading action to open it again.

<a id="open-workbench"></a>

### 1.2 打开工作台

从「工具 → Jadense → 打开攻玉工作台」或阅读器的 Jadense 图标进入。首次显示快速开始时，可直接进入设置。旧版升级和插件身份差异见 [README 升级说明](../README.md#upgrade)。

<a id="configure-ai"></a>

## 2. 配置一种 AI 接入方式

<a id="byok-provider"></a>

### 2.1 BYOK：配置提供商

BYOK 是 Bring Your Own Key：使用自己在模型服务商处申请的 API 密钥，不需要攻玉账号。模型调用仍可能由服务商收费。

1. 打开工作台「设置 → BYOK」，添加提供商。
2. 按服务商的 API 文档选择协议，填写 Base URL 与 API Key。
3. 添加模型，填写服务商提供的**精确模型 ID**，配置输出上限并保存。显示名称不能替代模型 ID。
4. 使用连接测试检查配置。测试会请求模型服务，可能产生服务商费用。
5. 到「设置 → 功能配置」选择 AI 对话模型。默认开启「自动跟随当前对话模型」，翻译、解析和图片解读随当前对话模型变化；需要分别选模型时，先关闭此开关。图片解读必须选支持图片输入的模型。

| 字段 | 应填写的内容 | 常见误区 |
| --- | --- | --- |
| 协议 | OpenAI Chat Completions、OpenAI Responses 或 Anthropic Messages | 兼容 Chat Completions 不代表也支持 Responses |
| Base URL | 服务商提供的 API 基础地址，保留要求的版本前缀 | 不填网页聊天地址，也不重复加请求端点 |
| API Key | 该 API 服务的密钥 | 不填网页登录密码、攻玉插件令牌 |
| 模型 ID | 服务商账户有权调用的完整模型 ID | 不凭产品名称猜模型 ID |
| 输出上限 | 模型支持的最大输出范围内的值 | 输出上限不是上下文窗口长度 |

#### 第一步：保存提供商

![BYOK 提供商连接表单](images/guide-byok-provider.png)

在「提供商」旁点击加号，填写显示名称、协议、API base url 与 API key，点击「保存提供商」。图中的 example.com 是示例域名，不是可调用服务。

<a id="byok-model"></a>

### 2.2 BYOK：添加并保存模型

![BYOK 模型 ID、上下文与最大输出设置](images/guide-byok-model.png)

向下滚动到「当前提供商的模型目录」，点击「添加模型」。填写服务商真实模型 ID；上下文窗口可选，最大输出量应遵守该模型限制。图中的 your-model-id 和 4096 仅为填写示例。点击「保存模型」；「测试当前表单」会发起可能计费的请求。

<a id="feature-models"></a>

### 2.3 选择功能使用的模型

![功能配置与自动跟随当前对话模型开关](images/guide-feature-models.png)

回到「功能配置」，设置 AI 对话模型。图中为了展示独立配置，已关闭「自动跟随当前对话模型」；新用户默认开启。使用 BYOK 时，请在下拉框选择你保存的模型，而非图中示例的攻玉模型。

0.6.9 的模型选择框先显示思考档位，再可打开搜索列表切换模型；档位是否可选取决于模型能力。翻译模型在同一功能配置中独立于对话模型；关闭自动跟随后，可分别保存。简阅和 PDF 对照翻译默认各使用 128K 上下文预算，可在各自阅读器「翻译设置」中修改；修改只作用于下一次主动发起的翻译。

插件会根据协议，在 Base URL 后追加 `chat/completions`、`responses` 或 `messages`。例如，测试用基础地址 `https://api.example.com/v1` 配合 Chat Completions 会请求 `https://api.example.com/v1/chat/completions`；这是地址结构示例，不能直接使用。第三方网关请以其兼容协议和基础地址为准。

插件直接向配置的提供商发送 BYOK 请求，不会在失败时自动改用其他提供商。连接测试成功后，仍需确认功能所选模型正确。

<a id="connect"></a>

### 2.4 连接攻玉

1. 在 Zotero 的「设置 → 连接攻玉」点击「连接攻玉账号」。如果显示「改用账号授权」，点击它并在浏览器确认。
2. 在浏览器核对攻玉账号，点击「授权并连接」后返回 Zotero。
3. 在「设置 → 功能配置」选择账号可用的模型；默认自动跟随对话模型的规则与 BYOK 相同。
4. 到「攻玉学术 → 用户信息」查看账号、订阅和积分。签到通过网页完成，再刷新插件中的状态。

在攻玉网站的「设置 → 集成 → Zotero 插件」查看每台设备的最近使用时间，并按需断开。插件离线退出后，可以在这里确认远端连接是否已断开。

模型可用性、费用和积分以账号页面为准；赞助本项目不会自动充值积分或开通订阅。

<a id="reading"></a>

## 3. 完成第一次阅读

打开一篇本机可访问、可选中文字的 PDF，先用短段落测试配置。

| 想做什么 | 操作 | 结果与注意事项 |
| --- | --- | --- |
| 问论文问题 | PDF 阅读操作「提问」，输入问题 | 关联论文上下文，在本机保留对话 |
| 翻译选文 | 选中文字后「智能翻译」或 `Ctrl+Alt+T`（macOS：`⌘+Alt+T`） | 阅读器浮窗显示译文，可调整语言方向 |
| 翻译全文 | 阅读操作「全文翻译」 | 侧栏连续阅读译文，定位模式可回到原文；不是原版式双语 PDF 导出 |
| 解析论文 | 阅读操作「解析」 | 查看总结、笔记及可定位的原生批注；结合原文核对 |
| 查参考文献 | 「文献解析 → 论文详情 → 参考文献」 | 核验后选择条目导入 Zotero；不自动下载 PDF |
| 解读图片 | 点击自动识别的图片，或 `Ctrl+Alt+S`（macOS：`⌘+Alt+S`）框选 | 选择新对话或追加到当前对话；需图片模型 |

阅读器宽度不足时，操作收在「•••」菜单中。图片自动识别需要 Zotero 10.0.1+ 的兼容阅读器；不能自动识图时可尝试手动框选，或在对话中上传、粘贴、拖入 PNG/JPEG。每条消息可新附一张图片。

<a id="paper-chat"></a>

### 3.1 论文问答

1. 打开 PDF，在阅读操作中选择「提问」；窗口较窄时先展开「•••」。
2. 确认对话关联了当前论文，再输入问题，例如「请解释作者的方法，并指出关键证据所在段落」。
3. 对回答继续追问，并回到原文核对。需要讨论一个段落时，选中文字并选择开启新对话或追加到当前对话。

<a id="selection-translation"></a>

### 3.2 选文翻译

![选文后的智能翻译与对话工具条](images/guide-selection-actions.png)

选中文字后，在工具条中点击「智能翻译」。上方对话操作可将选文用于新对话或当前对话；阅读器布局随窗口尺寸变化。

![选文翻译浮窗与语言方向](images/guide-selection-translation.png)

浮窗上方选择源语言与目标语言，下方可复制译文；当前图中的内容是合成测试结果，仅示意位置。

<a id="full-translation"></a>

### 3.3 全文翻译

1. 打开可提取文字的 PDF，在阅读操作中选择「全文翻译」。
2. 在阅读器侧栏连续阅读译文，通过目录切换章节；字号和行距可独立调整。
3. 使用「阅读模式」浏览，或切换「定位模式」点击段落回到原文。
4. 隐藏侧栏后任务继续；中断后到「翻译历史」手动继续，不必重新处理已完成部分。

在「设置 → 功能配置 → 翻译」选择 AI 或传统翻译（Bing/Google）。0.5.0 默认读取文字层；扫描页需要 OCR 时，在「设置 → OCR配置」点击「启用本机 OCR / 继续准备」，等待依赖与模型就绪。提取后的正文会发给所选翻译服务。首次全文翻译会提示费用与稳定性，可取消并改用选文翻译。不提供原版式双语 PDF 导出。[详细 OCR 安装说明](local-ocr.md)包含设置操作及 Windows、Linux、macOS 手动步骤。

「文献解析」按文献和附件汇总原文、全文翻译、选中翻译与解析成果；Reader 侧栏仅展示当前 PDF 的成果。已有原文可独立阅读，打开历史不会自动重新翻译。

<a id="paper-analysis"></a>

### 3.4 文献解析

1. 在 PDF 阅读操作中点击「解析」。
2. 等待结果后，从「文献解析」打开对应论文详情。
3. 分别查看「解析总结」「解析笔记」与「参考文献」，通过可定位批注核对原文；无法定位的笔记仍可查看。

![文献解析历史与解析配置入口](images/guide-analysis-history.png)

在阅读器点击「解析」后，可从左侧「文献解析」回看记录，点击论文标题进入详情。图示为首次使用的空状态；完成解析后，记录会显示在此处。

<a id="references"></a>

### 3.5 参考文献核验与导入

1. 完成解析后，进入「文献解析 → 论文详情 → 参考文献」。
2. 核对作者、标题、DOI 与验证状态，核对后再选择候选导入。「已选首条」表示无精确匹配时采用首条有效结果，不保证匹配准确。
3. 选择可写的 Zotero 目标，查看每条导入结果。同库 DOI 用于去重；导入的是元数据与链接，不自动下载 PDF。

「AI 参与参考文献识别」默认关闭；开启后，仍未解决的片段可能交给解析模型并产生费用。无法确认的条目继续显示，不应当作已验证来源。

0.4.6 起，每条参考文献提供「编辑参考文献」和「删除参考文献」。编辑完整引用文本并保存后，点击「重新核验」更新匹配结果；手动编辑内容不会被后续 AI 批量识别覆盖。删除需要确认，只移除该解析结果中的引用记录，保留 Zotero 文献、PDF 和已导入条目。读取、核验或导入期间，这两个操作暂不可用。

<a id="figures"></a>

### 3.6 图片解读

自动识别可用时点击图像，或使用截图快捷键框选 PDF 区域。选择支持图片的模型后，决定开启新对话还是追加到当前对话。

![手动框选 PDF 图片后的解读入口](images/guide-figure-capture.png)

按截图快捷键，在 PDF 中框选区域后，选择「开启新对话」或「追加在当前对话」；不需要解读时退出框选。

<a id="history"></a>

### 3.7 查看历史与恢复任务

全文翻译隐藏侧栏后继续运行；中断后从「翻译历史」手动继续。解析历史在「文献解析」中查看。打开历史不会自动重新请求 AI。遇到待确认的攻玉请求，先使用「恢复结果」读取已有结果。

<a id="preferences"></a>

## 4. 调整偏好与上传文献

<a id="appearance"></a>

### 4.1 语言、主题与快捷键

「设置 → 常规」可修改界面语言、主题与字号；语言需重启 Zotero，主题立即生效。「设置 → 快捷键设置」可修改翻译和截图快捷键。

<a id="upload"></a>

### 4.2 上传到攻玉

连接攻玉后，在 Zotero 选中文献，打开「攻玉学术 → 文献同步」，选择目标收藏夹与是否包含 PDF，再主动上传。该操作是 **Zotero → 攻玉单向上传**，元数据与 PDF 分别报告结果；不会自动同步插件对话、笔记和批注。

遇到问题先查 [FAQ](faq.md)，提交反馈前去除 API Key、插件令牌和私人论文内容。


<a id="unreleased-settings"></a>

## 0.4.8：选文与 OCR 配置 / Selection and OCR settings

以下功能随 0.4.8 正式版提供。选文浮窗的外观菜单可切换记住位置/跟随选文；「设置 → 功能配置 → 选中文本」可选择等待、自动翻译或引用到新侧栏对话。引用只填入草稿，不自动发送。

在「设置 → OCR」选择「OCR 模型下载源」。默认使用 Hugging Face（或环境地址）；连接超时时可选第三方 HF-Mirror，然后重新点击全文翻译，无需重装或重启。只从该来源下载公开模型，PDF 仍在本机识别；正在运行的任务不变。

These options are included in v0.4.8. Use the selection window appearance menu to change positioning, and Settings → Feature configuration → Selected text to choose selection actions. Quoting creates a draft without sending it. Under Settings → OCR, select the model download source and retry full translation; no reinstall or restart is needed. The optional third-party mirror downloads public models while PDF recognition stays local.

在「设置 → 功能配置 → 选中文本」设置选文后的操作；默认等待。勾选「OCR增强选中文本内容提取」后，引用或翻译前在本机识别选区文字与公式。默认关闭，直接使用改进后的 PDF 文字层。首次使用需要 OCR 依赖和模型；失败时提示并使用原选文，可在「设置 → OCR配置」检查安装状态与下载源。切换开关不会重新处理已有选文或历史。公式识别仍需人工核对。

Under Settings → Feature configuration → Selected text, choose the selection action (Wait by default) and optionally enable OCR-enhanced extraction. OCR runs locally before quoting or translating; first use needs dependencies and models. Failure shows a notice and uses the original selection. Check installation and download source under OCR configuration. Changing the setting does not reprocess existing selections or history. Verify recognized formulas against the PDF.

![选文浮窗外观与定位设置](images/guide-selection-settings.png)


<a id="unreleased-049"></a>

## 0.4.9：全文翻译恢复、OCR 状态与诊断 / Full-translation recovery, OCR status and diagnostics

本节对应正式版 0.4.9。全文翻译、OCR 配置和本机诊断的具体操作如下。

- 在「设置 → OCR配置」点击「启用本机 OCR」，失败后点击「继续准备」。打开设置自动读取状态；已有环境和模型尽量复用。全文 Markdown、全文翻译和参考文献任务需要先准备完成。详见[本机 OCR 指南](local-ocr.md)。
- 下载源可选 Hugging Face、HF-Mirror 或魔搭 ModelScope。切换来源不上传 PDF，也不改变翻译服务；重试会复用已完成下载的文件。
- 全文翻译中断后保留已完成内容，按提示手动继续；积分、账号或模型配置问题需先修复。不会自动重发失败请求。
- 在工作台帮助菜单中，5 秒内点击版本号 5 次，启用「错误诊断」。可筛选、复制、导出和清空本机记录；最多保留 7 天、500 条、2 MiB。导出前仍请核对内容，再决定是否主动分享。

This section describes the published v0.4.9 release.

- Open Settings → OCR configuration and choose Enable local OCR, or Continue setup after a failure. Readiness loads automatically and existing environments/models are reused where possible. Prepare OCR before full Markdown extraction, full translation or reference extraction.
- Choose Hugging Face, HF-Mirror or ModelScope as the model download source. Changing it neither uploads PDFs nor changes your translation provider; retries reuse completed files.
- Interrupted full translations retain completed content. Resolve account, points or model configuration problems, then resume manually; failed requests are not automatically resent.
- In the workbench Help menu, activate the version number five times within five seconds to enable Error diagnostics. Filter, copy, export or clear local records (up to 7 days, 500 records or 2 MiB). Review any export before choosing to share it.

<a id="ocr-0410"></a>

## 0.4.10：OCR 安装进度与重装 / OCR setup and reinstallation

「设置 → OCR配置」显示准备阶段、下载量和等待时间。失败后先换下载源并继续；组件损坏时选择「修复识别组件」。需要重装时在「环境与故障排查 → 删除与重装」确认删除，默认保留模型与历史成果，然后点击「重新安装 OCR」。[完整指南](local-ocr.md)包含 Windows、Linux、macOS 手动安装和模型验证。

Settings → OCR configuration shows setup stages, download size and elapsed time. Retry with another model source after download failures, or use Repair recognition components for damaged dependencies. Under Environment and troubleshooting → Remove and reinstall, confirm dependency removal (models and saved results are retained by default), then choose Reinstall OCR. The [full guide (Chinese)](local-ocr.md) includes separate Windows, Linux and macOS manual steps and model verification.


<a id="unreleased-050"></a>

## 0.5.0：文献分类、长文阅读与可选 OCR / Classification, long PDFs and optional OCR

本节适用于已发布的 0.5.0。前面的 0.4.x 全文任务准备步骤仍适用于对应旧版。

### 文献分类 / Paper classification

在 Zotero 文献列表选中条目，右键选择「文献分类…」，打开独立窗口。在工作台「设置 → 功能配置」保存 TypeSafe API Key 后返回，选择候选分类目录，点击「生成推荐预览」，核对结果后再应用；生成预览不会修改条目。可撤销本次归类。配置测试会发送示例请求，可能消耗额度；分类独立使用 Jev，仅发送标题、摘要、标签及候选目录，不发送 PDF。请求失败后停止后续请求，已完成的预览仍可核对。

Select papers in Zotero and choose Paper classification from the context menu. Save a TypeSafe API key in Settings → Feature configuration, return to the standalone window, choose candidate collections and generate recommendations. Review before applying; previews do not change items, and applied classification can be undone. Testing the key may use credits. Classification uses Jev independently of Chat and sends titles, abstracts, tags and candidate collections, not PDFs. A failed request stops remaining requests while keeping completed recommendations available.

### 文件与长 PDF / Files and long PDFs

在对话输入区添加 PDF、DOCX、HTML、Markdown 或常用文本文件，或关联 Zotero PDF。上传文件每个最大 20 MB、最多提取前 60,000 字符；DOCX 仅提取正文，不含图片、批注与页眉页脚，旧 DOC 需先转换。长 PDF 请使用关联 Zotero PDF 的入口，可读正文缓存在本机。正文能放入当前模型上下文时直接发送；超出时默认按问题截取相关原文和指定页，不额外发起概括请求。需要分批概括全文时，在「设置 → 功能配置 → AI 对话 → 关联 PDF 长文处理」明确选择「分批概括全文」；图片解读沿用该设置，新建图片对话本身不会整理全文。开启后会产生额外模型请求及费用，按输入容量尽量填满每批。查看阅读进度、缺页提示与回答页码来源，并对照原文核查；未发送的正文不代表模型已读。扫描缺页需用户主动准备 OCR；缓存或提取失败会提示。

Attach PDF, DOCX, HTML, Markdown or common text files in the chat composer, or link Zotero PDFs. Uploaded files are limited to 20 MB and the first 60,000 extracted characters; DOCX includes body text only, excluding images, comments, headers and footers. Convert legacy DOC files first. Use linked Zotero PDFs for long documents; readable text is cached locally. Text that fits the current model context is sent directly. When it exceeds the context, the default selects question-relevant source passages and requested pages without extra summary calls. To summarize the full PDF in batches, explicitly choose Summarize the full text in batches under Settings → Feature settings → AI chat → Linked PDF long text. Figure interpretation shares this setting; starting a new figure conversation alone does not summarize the PDF. Enabled summaries make additional billed model requests and fill each input batch as far as the budget allows. Check progress, missing-page warnings and page references against the original; the model has not read passages that were not sent. Scanned pages require user-enabled OCR, and extraction or cache failures are reported.

### 全文提取与恢复 / Extraction and recovery

原文提取工具栏可为本次提取选择「不使用 OCR / 使用 OCR」；OCR 需先配置就绪。首次全文翻译会提示积分消耗与稳定性，取消不会发起提取或翻译请求；确认后在当前 profile 记住选择。可优先选中需要精读的段落翻译。

Choose Without OCR or Use OCR in the source-extraction toolbar for that extraction; OCR must be configured and ready. The first full translation asks you to acknowledge cost and stability considerations. Canceling starts no extraction or translation request; acceptance is remembered in the current profile. Prefer selection translation for passages needing close reading.

参考文献列表分别显示「原文引用」和「检索结果」，独立年份行保留在所属引用中。优先使用精确匹配；没有精确匹配时选用首条有效候选并标记「已选首条」，这不代表已准确匹配。核对题名、作者与年份后再勾选导入；编辑原文会清除旧候选，需要重新核验。

References show Original citation and Search result separately, retaining standalone year lines within their citation. Exact matches take priority; otherwise the first valid candidate is labeled First result selected, which does not establish an exact match. Review title, authors and year before selecting and importing. Editing a citation clears the old candidate and requires verification again.

全文 Markdown、全文翻译和参考文献提取默认使用文字层。需要识别扫描页时在「设置 → OCR配置」启用全文 OCR 增强并准备依赖与模型；OCR 失败时尝试文字层，并保留无文字页提示。翻译和分析仍需对应 AI 或传统翻译服务。侧栏异常可重试；仍无法恢复时，从 Zotero 工具菜单或「帮助 → 错误诊断」导出本机诊断。

Full Markdown, full translation and reference extraction use the text layer by default. Enable full-document OCR in OCR configuration and prepare dependencies/models for scanned pages. OCR failures fall back to the text layer with warnings for unreadable pages. Translation and analysis still require their configured service. Retry a failed sidebar; if it remains unavailable, export local diagnostics from Zotero's Tools menu or Help → Error diagnostics.

### 文献分类预览 / Classification preview

![分类预览](images/guide-classification-050.png)

图示来自 0.5.0 正式标签原包、Windows 11 / Zotero 10.0.3 的隔离 profile，文献与服务结果为合成数据。Screenshot from the tag-built 0.5.0 XPI on Windows 11 / Zotero 10.0.3 with synthetic data and mocked responses.

![关联长 PDF 的阅读范围与页码 / Linked-PDF coverage and pages](images/guide-long-pdf-050.png)

长 PDF 图示同样使用合成 81 页 PDF 和模拟模型，不代表真实模型推理效果。The long-PDF screenshot uses an 81-page synthetic PDF and a mocked model.

<a id="settings-051"></a>

## 0.5.1 功能配置与云 OCR / Feature settings and cloud OCR

在工作台或 Zotero 原生设置打开「功能配置」，分别设置选文翻译和全文翻译的服务与模型；语言沿用每篇文献的设置。旧翻译设置自动作为迁移来源，不覆盖已保存的独立设置；如启用了跟随对话模型，先检查该选项。OCR 用途开关与引擎配置分开，点击用途旁的配置入口可跳到 OCR 配置并返回。现有译文不会自动更新，需要时重新翻译。

在「OCR配置」选择本机 OCR，或 MinerU、智谱 GLM-OCR、硅基流动、阿里百炼、OpenAI compatible。云服务填写 API Key、模型和 HTTPS 接口地址，确认文档上传及费用后「保存并使用」；「测试识别」发送内置示例图片，可能产生费用。更换地址需重新确认；不要把令牌放在 URL 中。凭证通过 Zotero 登录管理器保存，无法持久化时仅在当前会话使用，重启后需重新填写。

全文提取 OCR 增强默认关闭，普通任务读取文字层；扫描页需要可用 OCR。全文任务和选文 OCR 按各自用途开关使用所选引擎。云 OCR 会把相应 PDF 或页面图片发到所选第三方，受其隐私、限额和计费规则约束；本机 OCR 需另行准备 Python 依赖及模型。云识别失败后先检查密钥、模型、额度和网络，再主动重试；文字层回退不保证扫描页可读。已有成果和缓存不会因为切换引擎自动重算。

Open **Feature settings** in either the workbench or Zotero preferences to configure selection and full-document translation independently. Legacy settings migrate without overwriting saved independent preferences; check the follow-chat-model option if enabled. OCR usage switches link to the separate engine settings.

In **OCR settings**, choose local OCR or one of the cloud services above. Set the API key, model and HTTPS endpoint, confirm document upload and billing, then **Save and use**. **Test OCR** sends a built-in sample image and may incur charges. Changing endpoint requires confirmation again. Keys use Zotero's login manager; if persistence is unavailable, re-enter the session-only key after restart.

Text-layer extraction remains the default. Enable OCR only for the desired use; cloud OCR uploads the relevant PDF/page images to the selected provider. Review its privacy, quotas and billing. On failure, check credentials, model, quota and network before retrying. Text-layer fallback cannot make scanned pages readable. Existing results are not regenerated when changing engines. Live providers and recognition accuracy have not been validated in this release.

设置示意（Windows / Zotero 10.0.3，合成数据）：

![文献功能配置](images/guide-settings-051.png)
![OCR 引擎配置](images/guide-ocr-051.png)


<a id="pdf-translation-060"></a>

## 0.6.0 对照翻译与引擎配置

1. 在 **设置 → 功能配置 → 全文翻译** 选择服务、模型、目标语言及精简/完整范围。精简默认保留出版信息和参考文献，完整翻译所有可译文字；只影响新任务，阅读器可单次覆盖。
2. 从该处的外置依赖链接进入 **外置依赖配置**，准备 PDF 翻译引擎。参见[自动安装、手动安装与库内备用源](pdf-engine.md)。OCR 与版面引擎分别准备，普通文字层提取不需要排版引擎。
3. 打开 PDF，在阅读操作中选择 **对照翻译**；窗口较窄时从 **•••** 菜单进入。译文逐步出现，可与原文并排阅读、切换整页译文、同步滚动或进入多屏模式。运行中的图标显示进度。
4. 使用 **保存译文 / 保存对照** 导出 PDF，原附件不被覆盖。部分失败时可阅读和导出已有结果，再点击 **补译未完成部分**；补译会产生新的翻译请求，可能继续计费。
5. 扫描页保持原文；复杂公式、表格与版面应人工核对。旧历史不会自动重译；旧版未完成任务可能以新分片策略重启，界面会提示。
6. 中文译文按段匹配原文字号，较密的段落会局部缩小。已完成的中文任务可从 **更多 → 保存 → 重新排版** 使用本地译文缓存生成新版 PDF，无需再次调用翻译服务。若缓存不足，已有 PDF 仍可阅读和导出。

### English

Configure the translation service, model, target language and concise/full scope under **Settings → Feature settings → Full translation**. Follow the dependency link to prepare the [PDF engine](pdf-engine.en.md), then open **Parallel translation** from PDF reading actions. Read progressively completed output side by side, full-width or on another screen; toggle synchronized scrolling and save translated-only or bilingual PDFs. Partial results remain available, and **Translate remaining passages** reuses completed segments but may incur further translation charges. Scanned pages remain original. Review formulas, tables and layout against the source. Existing history is not automatically translated again; unfinished legacy tasks may restart using the new batching strategy with a visible notice.

For a completed Chinese translation, choose **More → Save → Reflow translation** to rebuild both PDFs from saved passages. Each paragraph fits its own available space. Reflow runs locally and keeps the previous PDF available if the cache is incomplete.

### 0.6.0 常规设置

界面字号使用 80%–200% 滑块，拖动即时生效，可恢复 100%。下图为 Windows / Zotero 10.0.3 的 0.6.0 原生隔离验收，使用合成资料与服务。

![0.6.0 字号滑块](images/guide-general-060.png)

## 0.6.1 设置界面调整

功能配置页移除“查看待恢复 AI 请求”按钮及其专用面板，无需替代配置。任务内部的错误恢复、部分译文和补译入口不变。升级保留已有设置和历史，已安装的版面解析引擎无需重装；离线安装继续使用 [v0.6.0 引擎 ZIP](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.6.0)。


<a id="jadense-mode"></a>
## 攻玉模式 / Jadense mode（0.6.8）

在工作台「设置 → 连接攻玉」[连接具备所需权限的攻玉账号](#connect)，再开启授权区下方的「攻玉模式」。初次使用默认关闭。开启后，文献分类和前沿初筛的 Jev 判断走攻玉账号，本机 OCR 未就绪时可选择攻玉 OCR。实际使用模型时可能消耗积分。关闭后，可使用自备 TypeSafe 密钥进行分类和前沿初筛，两种模式共享历史、收藏和文献源选择。

In the workbench, connect an account with the required permissions under **Settings → Connect Jadense**, then turn on **Jadense mode** below the account controls. The mode is off by default. It uses your Jadense account for Jev classification and screening and offers Jadense OCR when local OCR is unavailable. Calls may consume points. With the mode off, your own TypeSafe key supports classification and screening. Both modes share source selection, history, and saved papers.

<a id="literature-radar"></a>
## 前沿雷达 / Frontier Radar（0.6.8）

完整安装包和源码构建均在工作台侧栏提供「发现前沿」。两种模式都可在兴趣档案中选择 13 个公开来源。旧通用档案继续只查 arXiv，直到主动选择并保存其他来源。手动和自动追踪会向所选文献源发送检索词。切换模式保留历史和档案。

1. 打开「前沿雷达 → 编辑兴趣档案」，按 Enter 添加关键词或完整短语。默认检索最近 3 天、每轮最多 30 篇去重候选；也可指定起止日期。通用模式需要在「设置 → 功能配置 → 文献分类」保存 TypeSafe 密钥；攻玉模式需要连接和权限。中文关键词会调用所选文本模型翻译，建议优先输入英文词。
2. 在「设置 → 功能配置 → 前沿雷达」选择独立文本模型；它用于中文关键词翻译和可选 AI 评价。AI 评价默认关闭；关闭后 Jev 初筛仍可能产生费用。相关性分数表示与兴趣的关联，不代表论文质量；评价仅基于标题与摘要。
3. 点击开始追踪，或开启每日追踪并设置本机时间（默认 09:00）。自动运行需要 Zotero 保持运行且当前模式所需配置就绪。可停止执行；已提交的模型请求可能继续处理。
4. 在历史中查看入选论文，展开摘要或结构化 AI 评价；「收藏到」选择文库或分类，「收藏并自动下载 PDF」额外尝试下载。PDF 失败仍保留已收藏条目。演示论文仅在明确收藏后写入文库。

Full installs and source builds include **Discover frontiers** in the workbench sidebar. Open **More → Run offline demo** to try it without credentials. Both modes offer 13 public sources. Older profiles in standard mode keep searching arXiv until you select and save other sources. Manual and scheduled tracking then send search terms to the selected sources. Switching modes preserves prior runs and saved papers.

Open **Frontier Radar → Research interests**, add phrases with Enter, and choose your sources. The defaults are the last three days and 30 deduplicated candidates. Standard mode needs a saved TypeSafe key under **Settings → Feature settings → Literature classification**. Jadense mode needs a connected account and permissions. Set a separate text model under **Feature settings → Frontier Radar** for Chinese keyword translation and optional AI reviews. Reviews are off by default. Jev screening can still incur charges. Scores express relevance to your interests. Reviews use titles and abstracts only.

Start a manual run or schedule daily tracking (09:00 local time by default) while Zotero is running and the selected mode is configured. History keeps earlier results. Save a paper to a library or collection, optionally requesting its PDF; a failed PDF download leaves the saved item intact. Demo papers enter your library only after an explicit save action.


<a id="update-0610"></a>
## 0.6.10 引擎存储、BYOK 档位与升级 / Engine storage, BYOK levels and upgrade

在「设置 → 外置依赖配置」分别为 PDF 版面引擎与本机 OCR 选择存储父目录。保存已有安装的位置变更时，等待文件复制、校验与健康检查完成；失败时继续使用原位置。迁移期间不要关闭 Zotero 或手动移动引擎文件。两种引擎各自独立，未设置自定义位置时继续使用原来的默认位置。

在「设置 → BYOK」编辑模型的思考档位列表，再到「设置 → 功能配置」为对话、翻译等功能选择可用档位。未明确选择时，由提供商使用其默认值；不同模型支持的档位可能不同，若服务商拒绝档位，请回到功能配置更换。首次启动 0.6.10 时，已选择攻玉模型的对话目的地会一次性改为 `qwen-3.8-flash`；已选择 BYOK 的对话目的地及独立翻译模型不变。若解析或图片解读原先设置为跟随对话，它们会按原有跟随规则使用新对话模型。之后你在「功能配置 → AI 对话」作出的选择会保留，重启或后续版本不会再次替换。

**English:** Under **Settings → External dependencies**, choose separate parent folders for the PDF layout and local OCR engines. When moving an installed engine, wait for copying, verification and health checks; a failed move keeps the former location. Leave Zotero open and avoid moving engine files manually during migration. Unchanged locations retain their previous defaults.

Edit a BYOK model's supported thinking levels under **Settings → BYOK**, then choose a level per feature under **Settings → Feature settings**. With no explicit choice, the provider uses its default. If a provider rejects a level, choose another in feature settings. On the first 0.6.10 launch, a Jadense chat selection changes once to `qwen-3.8-flash`; BYOK chat and independent translation choices stay intact. Analysis and figure interpretation follow the new chat model only when their existing follow setting is enabled. Later manual chat choices persist across restarts and subsequent versions.

<a id="simple-reading-069"></a>
## 0.6.9 简阅、模型与翻译反馈 / Reading mode, models and translation progress

在 PDF 阅读器顶部点击「简阅模式」；窄窗从「阅读操作」菜单进入。打开后左侧仍是可批注的原生 PDF，右侧是 Zotero 提取的结构化原文 HTML。打开视图、切换主题或查看历史不会自动翻译。结构提取依赖阅读器自身能力；当前版本不支持时，插件提示不可用并保留原 PDF。

需要译文时，先在「设置 → 功能配置 → 对照翻译」选择翻译服务和模型，再在简阅控制栏的「翻译设置」核对语言与上下文预算，点击「翻译」。仅右侧 HTML 更新，左侧 PDF 不会改写；可切换原文／译文、双视图、简阅内容单栏和多屏阅读。部分成果保留已完成段落并标出未翻译段落，可主动「仅补译」或重新翻译；这些操作可能再次调用服务并产生费用。历史版本在「文献解析 → 论文详情 → 简阅译文」查看，重开历史本身不发送请求。扫描件若没有可提取结构，仍需使用其他阅读或 OCR 方式。

![隔离测试中的简阅左右视图：左侧合成 PDF，右侧模拟译文](images/guide-simple-reading-069.png)

图示来自 Windows / Zotero 10.0.3 隔离配置，使用合成 PDF 和模拟译文，仅展示布局与操作位置。

模型选择框支持思考档位和可搜索模型列表；仅支持的模型显示可用档位。对话与翻译各自保存选择。简阅和 PDF 对照翻译分别默认使用 128K 上下文预算，修改后只影响下一次显式翻译。选文、简阅和 PDF 对照显示请求阶段、耗时、已收到正文与停止操作；失败时保留能安全显示的部分成果，并提供可复制的诊断关联信息。遇到认证、额度或不确定执行结果时，先核对状态，再决定是否主动重试。

**English:** Choose **Reading mode** from the PDF toolbar or Reading actions in a narrow window. It leaves the native, annotatable PDF on the left and shows Zotero's extracted original HTML on the right. Opening it, changing the theme or viewing history sends no translation request. If the reader cannot provide the required structure, the PDF remains available with an unavailable message.

Set the translation service and model under **Settings → Feature settings → Bilingual PDF**, then check languages and the context budget in the Reading mode toolbar and select **Translate**. Only right-hand HTML changes. Switch between original and translated HTML, split view, a single reading pane and a separate window. Partial results mark untranslated passages; **Translate remaining passages** or a new translation can make further billable requests. Open saved versions under **Literature analysis → Paper details → Reading translations** without automatically contacting a provider. A scanned PDF without extractable structure needs another reading or OCR path.

Supported models expose thinking controls and a searchable list; chat and translation selections remain independent. Reading mode and bilingual PDF have separate editable 128K default context budgets, applied to the next explicit translation. Selection, Reading mode and bilingual PDF show request progress, elapsed time and a Stop action. When a request fails, review retained partial output and the diagnostic identifier before choosing whether to retry.

离线套装随附 [PDF 详细安装指南](<jadense-in-zotero 离线安装详细流程.pdf>)，替代此前包内的 Markdown 安装指南。The offline suite includes this illustrated PDF guide in place of the previous generated Markdown guide.
