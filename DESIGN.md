---
name: Jadense in Zotero
description: Local-first Zotero desktop research reading, translation, AI chat, analysis, and library workbench (Bindery Linen light & Inkstone Graphite dark)
colors:
  accent-light: "#0e7a55"
  accent-light-hover: "#0b6848"
  accent-light-active: "#08583c"
  accent-light-text: "#0b6a49"
  accent-dark: "#2fd198"
  accent-dark-hover: "#44dba5"
  accent-dark-active: "#20bc85"
  accent-dark-text: "#5be2b1"
  on-accent-light: "#ffffff"
  on-accent-dark: "#062318"
  active-bg-light: "#e8f5ef"
  active-text-light: "#084f36"
  active-bg-dark: "#162b24"
  active-text-dark: "#7bebc1"
  bg-light: "#ffffff"
  sidebar-light: "#f5f5f4"
  surface-sunken-light: "#f8f8f7"
  subtle-light: "#f0f0ee"
  press-light: "#e7e7e4"
  line-light: "#e4e4e2"
  line-strong-light: "#8e8e89"
  hover-line-light: "#6d7078"
  text-light: "#18181b"
  muted-light: "#5b5d63"
  placeholder-light: "#686b73"
  sidebar-dark: "#131416"
  surface-sunken-dark: "#16171a"
  bg-dark: "#1a1b1e"
  surface-dark: "#23252a"
  subtle-dark: "#25272c"
  press-dark: "#2d3037"
  line-dark: "#2c2f36"
  line-strong-dark: "#6c717f"
  hover-line-dark: "#848996"
  text-dark: "#eceef1"
  muted-dark: "#9499a3"
  placeholder-dark: "#888e9b"
  error-light: "#b92b22"
  error-dark: "#f28b82"
  warning-light: "#b4690e"
  warning-text-light: "#8f5106"
  warning-dark: "#e5a93b"
  warning-text-dark: "#f2c36b"
  info-light: "#2563eb"
  info-dark: "#79b0f5"
typography:
  title:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "1.15rem"
    fontWeight: 650
    lineHeight: 1.4
  body:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  reading:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.8
  label:
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.45
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  composer: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary-light:
    backgroundColor: "{colors.accent-light}"
    textColor: "{colors.on-accent-light}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
    height: "34px"
  button-primary-dark:
    backgroundColor: "{colors.accent-dark}"
    textColor: "{colors.on-accent-dark}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
    height: "34px"
  card-light:
    backgroundColor: "{colors.bg-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.md}"
    padding: "20px"
  card-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.md}"
    padding: "20px"
  input-light:
    backgroundColor: "{colors.surface-sunken-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.sm}"
    padding: "6px 9px"
    height: "34px"
  input-dark:
    backgroundColor: "{colors.surface-sunken-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.sm}"
    padding: "6px 9px"
    height: "34px"
---

# Jadense in Zotero Design Guide

This document defines the current design of the Zotero XPI: the independent Manager, compact item-pane panel, native reader tools, and PDF figure interactions. Its palette, typography, borders, and brand guidance are described below so the plugin can be developed independently.

## Design Direction

### 多语言界面

显示语言在 Zotero 启动时确定。主窗口、阅读器、工作台与原生偏好设置共用同一语言。显示语言的选择项使用语言自称。AI 输出与翻译方向有各自的设置，按用户所选规则生效，已有正文和书目信息保留原文。

控件沿用现有组件，长选项可换行，保持键盘操作和可访问名称。以英文、简体中文、繁體中文、日本語和 한국어 在真实任务中检查引导、设置、出错恢复与帮助入口。新增界面消息使用资源 ID 和命名参数，动态文献内容原样传入。多个语言共用的文件名、模型标识与接口地址保留原值。

### 解析阅读界面

解析详情沿用插件现有主题：白色／深色阅读表面、主题文字颜色、1px 主题边框及 6–8px 圆角。正文、提示区、按钮和版本选择器保留可辨识的边界，不使用粗黑描边、硬投影或点击平移。标题采用 600–650 字重；绿色只用于运行态、选中态、焦点和主操作，不给普通正文添加装饰性色带。

状态区依次显示结论、说明和操作组，停止／继续按钮保留图标与文字，从左侧连续排列，窄栏可换行。只有参考文献仍在后台整理时，也必须显示明确状态，不能只剩一个停止图标。完成后隐藏状态区；警告只保留一份，正文仍可选择复制。

Reader「在工作台查看」属于导航，放在标题栏右侧，以图标、悬停提示和可访问名称呈现，不独占成果工具栏一行。切换页面时按当前附件、页面及所选成果版本打开工作台；聊天页该位置恢复新建对话。只有多个成果版本需要选择时才显示版本栏。窄栏和大字号下为状态操作保留空间，正文使用剩余高度滚动。

### Chevron 图标（强制）

所有仍在使用的页面（Manager、Reader、原生设置、独立窗口、弹窗与私有功能）禁止直接使用 `>` 作为 chevron。`<`、`›`、`‹`、`»`、`«`、`⌄`、`▾`、`▸` 等文字替代及 HTML/Unicode 转义同样禁止，包括文本节点、模板、`textContent` 和 CSS `content`；不得作为临时占位或降级方案。

导航、展开/收起、下拉与目录层级必须复用已有 SVG chevron；动态 DOM 统一使用 `src/zotero/ui/chevron.ts` 的 `createChevron`（从既有下拉组件提取，沿用原路径）。已有正确的 SVG 不需重画。常规尺寸 16px，下拉沿用 14px，以 `currentColor` 跟随主题，与标签垂直居中、不被 flex 压缩；方向反映实际展开状态。装饰图标设置 `aria-hidden="true"` 和 `focusable="false"`，控件保留可访问名称、键盘交互与展开语义。验收需覆盖浅深色、字号缩放、展开/收起以及文字节点和 CSS 伪元素扫描。数学、代码、Markdown 引用和用户内容中的合法字符不受此规则限制。

### 设置页面 UI 规范

本节是新增、修改设置页的默认依据；适用于工作台「常规、功能配置、外置依赖配置、快捷键设置、连接攻玉、BYOK」及原生偏好中的对应功能。先复用现有控件与布局，再为特定任务增加最少的结构。设置页用于配置，不使用营销式标题、装饰图标、彩色背景块或多层卡片。设置共用尺度和导航归属 `content/settings.css`；宿主基础样式为 `content/manager.css`、`content/preferences.css`、`content/ui.css` 与 `content/status.css`；行为契约见仓库 `docs/spec/extensions/jadense-in-zotero/runtime.md`。

#### 页面结构与对齐

- 工作台沿用「设置标题与一句说明 → 一级页签 → 当前页内容」。已有页签不随意改名、不重排；OCR 页已升级为「外置依赖配置」。新增选项优先放入所属页，不为单个功能增加一级页签。页签保留 `tablist/tab/tabpanel`、选中态、方向键与 Home/End 导航。
- Zotero 原生偏好使用独立的 HTML 文档外壳和「常规 / 功能配置 / 外置依赖配置 / 连接攻玉 / BYOK」页签，每次仅显示当前分类。沿用 Zotero 提供的标题和纵向滚动，目录在页内粘性显示，不套工作台导航、固定高度或第二层纵向滚动。原生内容占满宿主可用宽度，目录和 BYOK 按内容容器宽度折叠；基础控件样式不得覆盖共用的容器断点。切换保留表单草稿，关闭窗口后只恢复已保存值。
- 普通设置采用一层 `jdx-manager-settings-card`。列表型卡片同时使用 `jdx-settings-list`：占满当前内容宽度，内边距 20px、纵向间距由设置行负责；不另设 680/720px 的整页限宽，不在卡片内再次套带背景的卡片。
- 每个可独立理解的配置项使用 `jdx-feature-model-row`。始终采用标题在上、配置组件在下的单列表单，共用 `minmax(0, 1fr)`，标题与组件间距 8px、行上下内边距 10px；宽屏也不使用标题/控件左右分列。普通设置行无分隔线，说明紧贴所属控件。
- 标题下有输入和多项操作时，使用 `jdx-settings-controls` 纵向排列，间距 8px；按钮进入 `jdx-manager-actions`，间距 8px、允许换行、从左侧连续排列。按钮位于所属输入下方，不推到标题另一侧或卡片另一角。
- 工作台与原生偏好在所有宽度保持相同的纵向信息顺序；云 OCR 地址/模型/密钥、翻译容量与账号连接控件也遵循此规则。所有 grid/flex 子项允许收缩（`min-width: 0`），字段占满控件列，按钮可换行；不能靠横向滚动、裁切按钮或缩小字号解决表单溢出。
- 原生偏好使用宿主的 `jdx-pref-card` / `jdx-pref-field` 纵向字段结构，复用 `jdx-pref-card-note` 与动作样式。保持相同的信息顺序与行为，共用 `settings.css` 的目录与字段尺度；不套工作台外层侧栏，宽度由宿主决定。

#### 字体、颜色与控件

| 元素 | 默认规则 |
| --- | --- |
| 设置项标题 | `h3`，14px × `--jdx-font-scale`，沿用宿主标题字重；标签与输入通过 `for/id` 或 `aria-labelledby` 关联 |
| 用途与帮助 | 12px × 字号比例、1.6 行高、`--jdx-muted`；紧随对应标题或输入，不重复字段名，不把整段说明加粗 |
| 分组标题 | 仅当多个配置属于同一任务时使用；不新增背景、阴影或独立卡片 |
| 输入与选择 | 默认最小高度 34px、6px 圆角，主题表面和细边框；下拉复用 `createJdxSelect`，不得依赖系统 select 外观 |
| 普通操作 | 复用宿主按钮；每个独立保存区域最多一个主按钮，未改动/无法执行时禁用；恢复默认、取消、停用用次级样式 |
| 危险操作 | 使用现有危险按钮样式，与普通操作分行，说明清除和保留范围；不得为视觉改版新增业务确认或阻断 |
| 颜色与焦点 | 仅使用 `--jdx-*` / `--jdx-pref-*` 主题 token；绿色仅用于主操作、选中与状态信号；保留可见键盘焦点，深色模式不硬编码白底黑字 |

文案采用现有中英文机制（Manager 的 `data-ui-en`、原生偏好的 i18n key 或动态 `uiText`）。新增帮助同步两种语言；不翻译模型 ID、密钥、用户输入。英文按钮、150% 字号也必须能换行且可操作。

设置表单优先显示完整模型名，空间不足时将思考档位移到下一行。引擎配置先显示识别引擎、就绪状态与检查或修复动作，存储位置摘要和可展开的迁移表单放在后面。即时保存、重启生效、显式保存的反馈贴近各自控件；BYOK 测试旁保留真实请求和可能产生费用的说明。

#### 状态与交互

- 每个操作只在就近的一个区域显示反馈，复用 `role="status"` 和 `status.css` 的 `data-kind`；空状态不占位，成功、等待和错误不混用颜色。不要让通用设置行样式覆盖状态组件的语义颜色。
- 进入页面、切换页签、调整主题和字号只恢复/展示设置，不隐式保存、发起收费请求或创建任务。沿用所属功能既有的自动保存或显式保存契约，不混用两种反馈。
- BYOK 等服务商密钥显示态只展示掩码，编辑态用有名称的 password 输入；说明本地保存及用途，保存、取消紧随字段，状态放在同列。不得因为改版更换凭证存储、权限、连接验证或复制行为。
- 快捷键：一个动作一行，左侧动作名称与适用范围，右侧录制输入及保存、恢复默认、停用。录制后明确提示保存生效，Esc 取消录制、Tab 可离开；恢复和停用沿用需要保存的草稿语义，保留重复组合键校验。
- 工作台与原生偏好在「功能配置 → 快捷指令」提供独立的指令管理页，入口位于「常规设置」下方。列表有名称和指令内容列，行首复选框用于选择指令，表头复选框支持全选和混合状态。所选指令可按显示顺序复制完整名称和原文，批量删除需确认并一次保存。拖动手柄或用键盘调整位置，移动后立即保存并同步到工作台和阅读器。设置列表与展开的对话列表都用同一行显示标题和指令预览，各自按可用宽度显示省略号并保留完整文字供查看。操作按钮保留独立空间，行高随插件字号增长。
- 「连接攻玉账号」在系统浏览器发起 OAuth 授权。旧版手工令牌连接显示「改用账号授权」。连接状态紧邻操作，断开连接独立成行。登录界面禁止提供令牌生成、命名、权限选择、复制或粘贴入口。
- 「攻玉模式」开关位于工作台「设置 → 连接攻玉」的授权区下方，显示文字标签和简短用途说明。沿用带攻玉标志的滑块、`role="switch"`、`aria-checked` 和键盘焦点。首次开启需确认，权限不足时就近提示并聚焦授权操作。
- OCR 状态机和 BYOK 提供商与模型的主从布局沿用下文契约，并复用通用字体、按钮、状态和主题体系。OCR 页面通过顶部页签切换。
- BYOK 思考档位弹层展开后应整体进入可视区；英文或大字号导致高度增加时，弹层自身可滚动。密钥显示图标保留真实 SVG 命名空间与完整 15px 图形空间，不受通用按钮内边距挤压。

#### 新页面最小骨架

在现有 tabpanel 中使用以下结构，沿用既有公共 ID 和行为绑定；示例仅说明布局，不要求另建组件层：

```html
<div class="jdx-manager-settings-card jdx-settings-list">
  <div class="jdx-feature-model-row">
    <div>
      <h3><label for="existing-setting-input" data-ui-en="Setting name">设置名称</label></h3>
      <p id="existing-setting-help" data-ui-en="Explain the effect.">说明此项的作用。</p>
    </div>
    <div class="jdx-settings-controls jdx-manager-field">
      <input id="existing-setting-input" aria-describedby="existing-setting-help" />
      <div class="jdx-manager-actions"><!-- 复用当前功能的操作按钮 --></div>
      <div class="jdx-manager-inline-status" role="status"></div>
    </div>
  </div>
</div>
```

#### 验收与维护

改动设置页至少核对：中英文、浅深色、1100px 与 720px 外窗、150% 字号；无横向溢出、隐藏面板不占位、Tab 顺序和焦点可见；空/已配置/编辑/取消、未保存/成功/错误/禁用状态。只改外观也要验证原有保存、恢复和跨重启读取不变。凭证使用隔离 profile 的合成值，不访问真实账号。

开发时可用 `node scripts/preview-research.mjs 4317` 查看已构建页面；最终用 `node scripts/smoke-research.mjs '<Zotero executable>' --feature-settings-only --documents-only --screenshots --keep-temp` 检查真实 Gecko 布局和交互，英文加 `--appearance-language en-US`。调整共用规则后同步本节和最接近的运行时规范；新增任务特例需写清适用范围及原因，不能只加页面特有覆盖样式。

### 状态、反馈与信息层级

- 一个功能区域按「标题与用途 → 当前状态及解释 → 当前可用操作 → 配置 → 帮助 / 排障」组织。状态、进度和错误在同一个固定区域替换，不在按钮前后各加一段提示。一个区域只保留一个主操作；就绪后仅移除准备主按钮，保留可见的「重新检查 / 修复识别组件」次级操作，不能把所有手动兜底入口折叠或隐藏。
- 普通说明属于正文或字段帮助，不套警告框；短操作反馈使用共用 `status.css` 的轻底色、边线和符号。成功、错误同时有明确文案与视觉符号，不能只靠绿字或红字。空反馈不占位。不要为了强调把整页变成一组通知卡片。
- OCR 使用一个 `.jdx-runtime-status` 面板：「尚未启用 / 还需准备模型、正在读取、正在准备、已就绪、失败」互斥。标题给结论，下一行给影响或下一步，按钮跟在面板内。就绪不再显示准备流程、重复成功提示或要求重新验证。实际进度未知时使用原生不定进度条，不虚构百分比；进入准备立即撤销旧就绪样式。
- OCR 准备在说明下用独立粗体阶段行展示当前步骤；进度条下以 `dl` 指标组分别显示文件/批次、已下载量与平均速度，耗时及超时上限用弱化字号单列。阶段名不能由原始日志替代，未知总大小保留不定进度；成功缓存直接显示就绪，不能因聚焦重新进入识别流程。
- OCR 删除能力放在“环境与故障排查”的“删除与重装”区域，用独立标题、保留范围说明与红色描边按钮区分普通修复。首次点击展开有边框的内联确认，默认焦点放在取消；“同时删除已下载模型”默认不勾选，下载成本用次级帮助文字说明。执行中禁用冲突按钮，失败显示原因并保留重试；成功收起排障并将焦点移至主面板“重新安装 OCR”，不自动开始下载。重新聚焦不得关闭尚未确认的选择。
- 下载源保存成功或失败只反馈在下载源下，不覆盖 OCR 的运行状态。OCR 读取失败的主操作只重新读取，不能以重试名义触发安装。准备失败保留继续准备入口，组件修复始终可在状态面板直接操作，重新同步依赖并验证模型、保留已下载模型；执行中禁用操作避免重复触发。技术错误与路径归入排障，主面板提供可理解的恢复指引。
- 动态普通状态使用 `role=status`、礼貌播报，合并标题和解释时使用 `aria-atomic=true`；不要在长任务的 live region 祖先持续设置 `aria-busy=true` 而屏蔽进度。状态更新不抢焦点。`role=alert` 仅用于需要立即注意的失败通知，持久页面重新渲染不得重复弹 toast。
- 插件弹出性反馈统一使用 `src/zotero/ui/toast.ts`，在当前 Manager、Reader、原生偏好或 Zotero 宿主文档内显示，不跨窗口抢焦点。默认右下方，可选六个屏幕方位；选文提示保留就近锚点。单文档最多三条；短消息自动消失，带重试、复制等操作的错误持续到关闭。Toast 用细边框、轻阴影及不超过 8px 的圆角，复用宿主插件主题变量、可见键盘焦点和减少动态效果设置。攻玉模型锁定行显示锁图标与计划标识，尝试选中时仅提示原因，不更改选择。
- Manager 和原生 Preferences 共用 OCR DOM、状态逻辑和反馈 CSS，分别映射宿主主题 token；支持深浅色、换行、键盘和缩放。共用外观不意味着合并不同功能的状态机、错误范围或权限域。
- 设计依据：[GOV.UK notification banner](https://design-system.service.gov.uk/components/notification-banner/) 建议将直接相关信息放在任务内容附近并避免重复通知；[W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) 要求状态变化可被辅助技术感知而无需移动焦点；[Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) 要求颜色之外的可感知线索。此处采用原则，不照搬政务页面的大型横幅。

### Error Diagnostics

Open Error diagnostics from Help. The five-click About version shortcut remains available. Zotero’s Tools menu can export local diagnostics even when Manager cannot open. Return to chat leaves local records available.

Place retention and return navigation in the header, filtered export beside the result count, and Copy record beside the selected record. Keep full export and the separate, explicitly counted Clear all action in local record management. Distinguish an empty store from filters with no matches. Reuse record buttons by ID so refreshing a list preserves keyboard focus. Show the feature and first anomaly before the detailed timeline and expandable sanitized JSON.

Jadense in Zotero is a reading, local Chat, figure-interpretation, literature-analysis, and Jadense-account workbench with one-way upload. Use a pure white canvas and neutral warm-stone side chrome in light mode, layered Inkstone graphite surfaces in dark mode, zero green tint on neutral surfaces, crisp neutral ink, thin borders, restrained functional jade signals, and compact controls.

The plugin has three contextual surfaces:

| Surface | Role | Scope |
| --- | --- | --- |
| Jadense Manager window | Primary workbench | Local Chat, translation history, independent literature-analysis history/configuration, linked literature/files, Jadense account/points/check-in status, connection settings, upload |
| Zotero item-pane panel | Lightweight contextual panel | Current item/context status, selected-item export, quick manager entry |
| Zotero PDF reader | Reading actions | Ask about current document in a new Chat, interpret an SDT-recognized figure in a new or current Chat, analyze in the background and explicitly view results in the Reader sidebar, translate selection, quote selection |

Collection upload remains discoverable through Tools, the collection context menu, and Manager. Reading actions must not require a target Jadense folder.

## Display Language And Theme

Plugin-owned labels, tooltips, accessible names, empty/loading/error states, guide copy, and Reader controls support Simplified Chinese and English. `跟随 Zotero` maps Chinese host locales to Chinese and other host locales to English. Preserve proper names, model IDs, user literature, source text, AI output, prompts, and saved history; UI language does not select an AI response language or a translation direction.

Use the same light/dark palette on the Manager, the plugin's native Preferences pane, item-pane content, and Reader-owned tools, language popovers, translation panels, and figure controls. Apply theme attributes and variables only to plugin-owned roots. Do not recolor Zotero chrome, the PDF page, native annotations, or surrounding third-party controls. Missing/invalid display preferences fall back locally and cannot block reading, Chat, or uploads. Honor a saved legacy Manager theme until the user chooses a new general theme.

## Independent Manager Window

The Manager opens from `Tools > Jadense`, Configure, native context menus, reader `引用`, and the independent figure controls. Reuse the window, not necessarily the conversation: reader `提问` opens the Reader sidebar with a new local conversation draft named after the current paper, and the first question creates the session; `图片解读（开启新对话）` creates and immediately sends a figure-specific conversation; `图片解读（追加在当前对话）` keeps the active conversation, title, history, and sources; reader `解析` runs in the background and never creates a Chat session or message. The toolbar shows actual stages/received characters with an indeterminate fine progress line and a Stop action. Starting or completing analysis never opens a window or sidebar; clicking the status opens the current PDF summary in the existing Reader sidebar. Waiting replaces empty-result copy; older results remain readable during a rerun. Successful completion does not leave a permanent status banner above the result. Translation remains inside the reader and does not open Manager or create a conversation/server session.

### Layout

- Use a 36px shared top bar above the navigation rail and docked content panel. Place the navigation expand/collapse button first, followed by GitHub and Help. The navigation button uses a 16px outlined panel icon and reflects the saved navigation preference. Link to the Jadense website from About. Keep daily check-in in the account settings.
- Open the Manager as a non-dialog chrome window (`dialog=no,titlebar,resizable`). On the verified Windows 11 build 26200 / Zotero 10.0.2 combination, `customtitlebar="true"` integrates the top bar with the native frame; expose Minimize, Maximize/Restore and Close through Gecko window methods. Use native `-moz-window-dragging: drag` on blank chrome and `no-drag` on controls, preserving system double-click and edge resize. macOS, Linux, unknown Windows builds and Zotero versions retain the native titlebar and use the same internal toolbar. Reopening focuses/restores the same Manager and keeps its conversation. This supersedes the former mandatory-native-titlebar rule; do not use `hidechrome` or JavaScript movement to emulate the frame.
- Default new windows to a 1360 × 860 content area, bounded by the available screen work area including native window chrome. Do not resize an existing window when it is reopened.
- Main navigation has `新对话 / 解析历史 / 文献同步`. Clicking `新对话` opens an in-memory Chat draft, and the first sent message creates the local session. Each saved conversation’s menu offers pinning, archiving, title editing and confirmed deletion. `上手指南` remains under Help. Settings has a gear-icon entry in the sidebar footer. Preserve the internal section value `migrate` (and `migrate-sync`) for `文献同步`, including old upload/context-menu entry URLs.
- Pin the connection indicator, theme toggle, and Settings button to the sidebar bottom. The toggle persists an explicit light/dark choice shared with `设置 → 常规`; selecting `跟随 Zotero` there restores automatic following. Theme and Settings use ghost icons with tooltips and accessible names; the footer becomes vertical when the rail is collapsed. Keep the active Settings state visible.
- Do not add a content-wide status strip or a Chat title/description; brand/help belong in the shared top bar. The workbench starts directly with the conversation layout; account details belong in `设置 → 连接攻玉`, and folder links and upload controls belong in `文献同步`, not persistent page chrome.
- Titlebar, sidebar and outer spacing share `--jdx-sidebar` (`#f5f5f4` light, `#131416` dark). The content panel (`--jdx-background`: `#ffffff` light, `#1a1b1e` dark) has an 8px outer inset from the shell (the navigation owns its adjacent spacing), one 8px radius, no decorative border or shadow. `.jdx-chat-workbench` retains its layout/drop/collapse nodes but has no independent radius, border or outer padding. All sections use the same panel; keep cards that group actual content. Dark inner surfaces brighten toward interactive cards and the composer (`--jdx-surface`: `#23252a`). The composer keeps its interactive hairline but no decorative shadow.
- Non-Chat Manager sections scroll as a whole and reserve a stable scrollbar gutter plus content inset, so the platform scrollbar never overlays the right edge of a section card.
- Use stable widths and fixed control heights so status changes do not shift the layout.
- Prefer dense rows, compact labels, and clear disabled states over explanatory copy.
- At widths of 820px or less, collapse the main navigation by default unless the user has saved a preference. At heights of 740px or less, reduce chrome/input spacing so messages and Send/Stop remain usable at 760 × 620.

### Help And Manual Updates

- Help contains Getting started, About and Check for updates. Its menu supports arrows, Home/End, Escape and normal Tab navigation; transient content is excluded from native dragging.
- About is a compact native HTML dialog containing the logo, plugin name, actual installed AddonManager version, purpose, website and repository. Escape dismisses it and restores focus to Help. The same theme and startup Chinese/English locale apply.
- GitHub always opens `https://github.com/jadense-ai/jadense-in-zotero` through Zotero's default-browser API. Never navigate the privileged Manager to external content.
- Opening/refocusing the Manager or entering a Reader silently checks GitHub `/repos/jadense-ai/jadense-in-zotero/releases/latest`; explicit Check for updates and Retry remain available. Requests omit credentials and abort after 10 seconds. Only stable non-draft metadata is used; additive fields are ignored. Compare the installed version and normalized tag with `Services.vc.compare`, never lexical sorting. Manual checks display checking, current, newer-release, newer-local-version (no downgrade), or failure.
- Automatic checks share in-flight work across windows, cache success for 30 minutes and allow retry after one minute on failure. Only a newer release opens the independent themed dialog, with current/latest versions, the latest Release's short update highlights, Not now and Get the update. Each version is shown once per Zotero session; inactive windows and existing dialogs defer it until focus or dialog close. Network/version failures and up-to-date/ahead states remain silent. The upgrade action opens the fixed repository tag page through the default browser; it does not install automatically.
- Display both versions and an Open releases action when available. Rate limits, missing stable releases, invalid data, absent runtime version/comparator and network errors remain in the help dialog with Retry and a fixed repository release-page fallback. Construct tag URLs within the fixed repository instead of trusting response URLs. No automatic download/install, polling, business API, history migration or `update_url` change.
- Native evidence covers Windows 11 build 26200 / Zotero 10.0.2 at 100% display scaling. Isolated Gecko `layout.css.devPixelsPerPx=1.5` additionally covers 150% content/Gecko frame scaling; it does not certify changing Windows system display scaling or multi-monitor DPI transitions. Other OS/versions remain unverified and use native chrome.

### Getting Started Guide

The `上手指南` section (`guide`) is bundled with the XPI. Its own sticky, neutral chapter sidebar switches between `文献解析 / 图片解读 / 实时翻译 / AI 对话`, with separate automatic-recognition and manual-capture instructions in the image chapter. Use a vertical tablist, Up/Down/Home/End keyboard navigation, one focusable active tab, and one visible reading panel. Switching chapters returns to the top; switching away from the guide preserves the selected chapter until the window closes. Reuse Manager theme tokens and retain the chapter sidebar at the 760 × 620 minimum window size. Reading and chapter navigation require neither a connection nor the Zotero runtime. Keep the content as user-facing instructions with actual UI names, default shortcuts, setup steps, results, and relevant feature limits.

### Chat And Research Tools

工作台和 Reader 的快速切换器最多列出 20 个未归档对话，置顶优先，余下按最近活动排列。工作台标题搜索覆盖全部未归档会话。两个入口共用可调整大小的独立“对话管理”窗口，每页展示 50 条摘要；“全部”包含归档。支持标题与正文搜索、命中片段定位、置顶、改名、逐条确认删除、跨页勾选归档和还原。再次打开时聚焦已有窗口，选中对话后返回发起操作的视图。消息按每页 50 条加载，向前浏览时保留滚动位置。

- Chat history lives below navigation in the workbench sidebar, scrolls above the footer, collapses with navigation, and stays available across sections. Match Webapp Lucide conversation/new/search/more icons; offer title search, new/select, and a separate more toggle on every conversation row. Deletion targets that row, including inactive conversations, and retains confirmation and generation guards. The sidebar is 260px wide (228px at <=820px). The list scrollport reaches the sidebar right edge; reserve 8px between rows and the scrollbar inside the scrollport. Keep search/header insets independent. The Chat body contains messages/composer and right details. Only details retain a header toggle and saved preference; default collapsed at <=1100px, where expanded details use an overlay.
- Keep `关联条目 / 关联文件` in the detail panel. Both open Zotero's native multi-select library/collection tree, including attachments; do not depend on the main window's current selection. Cancel leaves the conversation unchanged, and confirmation/cancel returns focus to Manager. Dragging native Zotero items anywhere into Chat also adds explicit sources.
- Group sources under the Zotero bibliographic item: `引用信息`, `PDF 文件`/other attachments, and `引用选文` are distinct children. Keep source numbers from the actual request order, even when grouping changes their visual order. A bare `PDF` title must not become a separate anonymous paper. Each paper group can collapse independently; the list owns its full-height scroll region.
- Child titles open the exact local source, × removes only that child, and `移除整组` removes all associations under that paper without deleting Zotero content. `定位 Zotero 条目` opens the verified bibliographic item. No `解析文献` or per-file `解析` action belongs in Chat; launch analysis only from the PDF reader, targeting that reader's attachment.
- Show extraction limits and unreadable files inline. State that sending includes metadata and extracted text, not the original file; locally stored history does not imply offline AI.
- Quote selected text into the composer with citation/page information and keep any existing draft. Translation defaults to English → Simplified Chinese, streams into a movable, resizable non-modal reader panel, and archives source/result objects in a separate bounded profile-local history. The history page uses a two-column source/result layout that stacks on narrow windows. Each history title is an actionable native-source control: revalidate the saved attachment identity, then open that exact attachment in Zotero Reader at the saved physical page. A display `pageLabel` never substitutes for `pageIndex`; a stale or mismatched identity produces an inline failure for that link only and never falls back to title, path, or web-URL navigation.
- Disable session switching/deletion while preparing or generating; keep Stop available. While busy, the detail heading also offers Stop so its compact overlay cannot hide the only cancellation control. A failed annotation write retains the AI result and reports partial counts.
- The open detail panel shows source count and unreadable-file warnings in its summary. Rows show extraction state, character count, and a short quote preview. Removing a source moves keyboard focus to a visible adjacent source, a remaining collapsed group summary, or the association control; never focus a hidden child.
- Render user and AI messages as Markdown, including during streaming: headings, emphasis, nested lists, quotes, fenced/inline code, tables, and web links. Code and tables scroll inside the message without widening the window. Local history and Copy retain the same bounded Markdown source.
- Disable raw HTML execution and keep active Markdown URLs limited to HTTP(S)/mailto. Open links through Zotero's system-browser entry, never navigate the privileged Manager to model content. Markdown images appear as explicit links, without automatic remote/local resource loading; user-provided attachments use the dedicated local image renderer; a formatting failure degrades only the affected message.
- Chat messages use neutral right-aligned user bubbles (up to 85% width) and full-width, borderless AI document text, without a sender-name header. A persistent icon-only action row with localized native tooltips and accessible names follows the body and any image: Copy retains bounded Markdown, plain-text copy uses visible rendered text, and research messages retain Open original PDF. Actions remain keyboard accessible during streaming; an empty message has disabled copy controls.
- The native textarea shares a 16px rounded card with a single compact footer: image attachment and model selection on the left, circular Send/Stop controls on the right. It grows with the draft to 200px and then scrolls internally; keyboard and availability guidance stays below the card. Keep native textarea semantics and the existing IME/send shortcuts; no rich-text composer is introduced.
- Reuse message nodes during streaming. Follow new content only while the user remains near the bottom; offer `回到最新` when reading above it.
- Allow drafting during generation while disabling Send. Show the Ctrl/⌘ + Enter shortcut and respect IME composition. User cancellation is neutral; genuine request/write failures retain error styling. Copy uses the same bounded text shown and saved in the conversation.
- Preserve unsent drafts per session within the open Manager window. A reader-created conversation starts with an empty draft and no unrelated sources/history; returning to the previous conversation restores its draft. Drafts are not persisted across closing the window.
- The Chat model trigger follows the webapp: 32px high, medium-weight 13px text, quiet fill, content-sized up to 256px, with a chevron. Its 304px rounded popup uses searchable grouped 36px rows with local source icons, multipliers, a selection check or subscription lock. Full descriptions remain in native hover tooltips and accessible descriptions; the list grows up to 448px within the viewport. Other selectors keep their existing detailed rows. The model panel shows the current thinking effort and lets users choose an available level or the provider default.
- Place one compact model selector at the left of the composer footer, combining Jadense intelligent routes, direct models, and configured BYOK models. Show description, supported inputs, consumption multiplier, and minimum subscription where available. Locked choices remain disabled, show the required plan and reason, and keep an upgrade marker visible even when selected and collapsed. Apply this shared presentation to feature settings, analysis configuration, and native Preferences. With a connected Jadense account, unset or legacy account-default selections use `deepseek-v4-flash-vision-exp`; retain existing explicit model/route and BYOK choices, including saved previous-default IDs. Do not show an account-default option. Disable the selector during generation; a catalog display failure must not block requests using the saved selection or plugin default.
- Model/route subscription errors explain that the user can choose an available model in `设置 → 功能配置` or upgrade their subscription. Clarify that buying points does not remove the restriction. Keep token renewal, insufficient points, and BYOK/provider failures distinct; do not automatically change the model or retry the request.
- The new-conversation figure action creates `图片解读：<图注前缀或论文标题>`, automatically associates the verified parent literature plus the current PDF's locally extractable text within the existing 80-page/source budgets, then sends immediately. Extraction failure keeps the available metadata/PDF reference and does not block the image request. The current-conversation action reuses the active session, or a normal empty fallback session when none exists, without changing its title, prior messages, drafts, or sources.
- Each figure action's concise visible user message shows paper, page, `图注` or `未识别到高置信图注`, and `附件：已附图`, followed by its own image preview with click-to-expand. Never expose a base64 URL, hidden prompt, transport shape, or private Reader details in the log.
- The composer offers `上传图片` for one PNG/JPEG per turn, plus paste/drop. Preview, replace, or remove the pending image; allow image-only sends. Image drafts follow their session within the open window. Uploaded images use the AI Chat model; Reader images use the image-interpretation model. Both share local attachment storage and message rendering.
- Persist each sent image in the profile's dedicated attachment directory and keep only its UUID/name/origin in message history. Reopening a conversation restores its images, and follow-ups attach the latest sent image without duplicating previews on text-only turns. A later image replaces the request context, preserving earlier message images. Missing or unsaved attachments show a local notice; readable text remains usable. Old text-only records cannot recover images that were never stored.
- Figure requests use the current Chat model when automatic following is enabled, otherwise the saved image-interpretation model choice; the composer mirrors the effective choice while an image is present, with the existing streaming/error UI. Jadense temporary Chat and the three BYOK protocols project the same image into their native latest-user parts; an unsupported vision model shows the Provider error in place and never switches route. The request-only prompt requires Simplified Chinese Markdown, direct-image/caption/inference separation, no invented unreadable numbers, no claim of reading absent paper text, and untrusted treatment of the paper title, caption, and text inside the image.
- Group the multiline input and its footer in one bordered surface. Keep the hint on the left and Send/Stop inline on the right, below the full-width textarea. Hints may wrap in compact windows. Disable the native resize grip; long drafts scroll inside the bounded textarea. Show focus on the shared border and retain each button's keyboard focus indicator.

### Literature Analysis Section

- `解析历史` opens the literature result list. Distinguish an empty history, a search with no matches, and partial read failures. Keep successfully loaded papers visible during recovery. The attachment detail offers eight directly accessible tabs: 对照翻译, 简阅译文, 全文翻译, 选中翻译历史, 解析总结, 解析笔记, 参考文献, 历史. Group them by task and wrap them to the available content width. Opening a saved simple translation uses its exact version. Older source Markdown opens inside History and returns focus to its version row.
- Reader `解析` opens the current PDF detail with progress and Stop. Repeated clicks focus the same active task. It never creates, selects or appends to Chat, a Webapp session or a remote file record. The main Stop cancels preparation/generation and pauses the associated reference task; retained text remains readable.
- History groups by the verified Zotero parent item and library; standalone PDFs stay separate. Every result retains its exact attachment identity. Include extraction-only and selection-only papers. The history tab lists all retained versions across attachments and links to the exact result. Opening a PDF revalidates its saved identity; reading stored results never starts work.
- Make the paper title the detail's visual center. In Manager, the paper list, summary, notes and their toolbar follow the available panel width as the sidebar or window resizes. Long text wraps inside the panel with compact side padding. The PDF Reader sidebar keeps its own reading measure. Tabs remain reachable while scrolling. Each tab keeps its scroll, reference search/filter and selection. Summary uses safe Markdown; notes use existing category/quote/explanation parsing with readable fallback and copying. Copy includes warnings; model page labels do not become PDF navigation controls. Reference rows separate numbering, original citation, verification status and actions, including edit and delete. Search/status controls sit above the list; selection count, writable destination library/collection and import are grouped below. Unverified rows retain source location, explicit publication search and available source links. DOI or normalized-title matches enable import; author/year differences and AI readiness never gate these actions. No task means no pause/verify; no importable selection means no batch import. Loading, paused, failure, incomplete-save and empty results are explicit, with English/Chinese and 12–24px light/dark layouts.
- Back up readable notes before native writes, then update the same history entry with the write outcome. A malformed annotation must not discard other valid notes or successful writes. Local format repair makes no additional AI request. Incomplete/failed/cancelled generation retains already received text with an explicit warning and writes no native annotations; failures before text retain their original error. Do not automatically retry an uncertain native save.
- On completed results, keep reanalysis in the compact reading toolbar. A retained-note notice opens the notes from that result and focuses the retained note when identifiable. Offer a PDF jump only after matching an unambiguous native annotation on the same attachment. Progress, failure and copy-before-close warnings remain above the reading surface.
- Recovered formatting and retained partial-generation notices use neutral status styling. Actual history-persistence or native-write failures use error styling; a readable recovery must not look like complete data loss.
- History stores at most 200 records and 1,000,000 serialized characters, evicting the oldest records; long notes can leave substantially fewer than 200. If persistence or the final write-status update fails, keep at most 10 latest results in the current Manager window with a visible copy-before-close warning. Closing or restarting loses these unsaved results; the UI must not describe them as durably saved.
- Settings → Feature settings chooses an accessible Jadense route/model or a saved BYOK model for analysis only. Provider/key/model catalog editing remains in Settings → BYOK. Missing feature preferences are snapshotted from legacy settings once before any catalog mutation, preserving the existing analysis selection.
- If a specifically saved BYOK model was deleted, belongs to a removed Provider, or is otherwise no longer usable, keep the unavailable selection visible and fail the requested analysis before dispatch. Ask the user to reselect; never fall back to another feature’s choice, another BYOK model, or Jadense. This error must not block ordinary Chat, translation, upload, or existing history.

### Literature Sync Section

The visible `文献同步` (`Literature sync`) section retains the internal compatibility routes `migrate` and `migrate-sync`, and uses the `folder-sync` navigation icon. Account identity, subscription, points balance, daily check-in status, device links, and Disconnect belong exclusively to `设置 → 连接攻玉` (`#jadense-settings-panel-connection`); `文献同步` opens directly into the one-way literature sync workspace without nested account/sync tabs.

- **Header & Connection Guidance**: shows the `文献同步` heading, one-way safety guarantee, compact `刷新收藏夹` and `在攻玉打开收藏夹` actions, and a contextual connection banner that appears only when disconnected, waiting for browser authorization, vault-locked, or expired, pointing directly to `设置 → 连接攻玉`.
- **Overview Strip & Folder Connections (`收藏夹连接`)**: aligns with the 1px-divided 4-column metric strip from `连接攻玉` (linked connections, Jadense folders, default quick target, latest sync status). Users can create, edit, preview, remove, and run multiple persistent `Zotero 分类 → 攻玉收藏夹` one-way bindings (`extensions.jadenseInZotero.collectionSyncLinks`, account-scoped and cleared on disconnect). Each link holds an independent PDF toggle, resolves its Zotero source strictly by `libraryID + collectionKey` (never fuzzy name matching), reports read-only health alerts for missing source collections, missing target folders, or pending PDF associations, supports single-link sync and cancellable Sync all, and links directly to `/app/personal/favorite?folderId=<id>`.
- **Quick Upload (`快捷上传`)**: preserves the shared `defaultFolderId` and `includePdf` controls (synchronized with Zotero context menus and the item-pane sync panel), live main-window collection/item summary, and primary selection-aware actions (`上传选中条目`, `上传整个收藏夹`, `预览分类内容`).
- **Structured Preview & Sync Results**: replaces raw JSON output with a collapsible structured result card displaying progress, summary count pills, pending PDF continuation guidance, prioritized per-item status rows (failures and pending associations pinned to the top), and a collapsible plain-text summary (`#jadense-manager-migration-status`) with a shared SVG chevron.

Connection presentation in `设置 → 连接攻玉` continues to maintain independent optional profile and points/check-in projections. A bearer `401` prompts reconnection without silently deleting the stored credential, and `403 insufficient_scope` disables only the affected projection. Copy stays user-facing: say `这台电脑` rather than `Zotero profile`, never expose OAuth scope names, and never navigate the privileged Manager to external Webapp URLs.

Disable only the upload or sync action that is missing a usable connection, source collection, or target folder. A missing folder or an optional account/status failure must not disable Chat or reader tools. Upload always uses the Jadense connection regardless of the active AI route.

### Settings Section

Manager Settings uses accessible `常规 / 功能配置 / OCR配置 / 快捷键设置 / 连接攻玉 / BYOK` tabs in that order, opening `常规` by default. General owns `显示语言` (`跟随 Zotero / 简体中文 / English`), `主题设置` (`跟随 Zotero / 浅色 / 深色`), interface font size, translation window style, and background transparency. Keep all controls in the same settings card, aligned as labeled rows with help text; use a grouped font stepper/reset, the existing style select, and a 0–100% transparency slider with its current value. Language changes save for the next Zotero restart, with an explicit restart hint; theme changes apply immediately across open plugin surfaces. The feature tab groups tasks as `文献对话与模型默认值 / 选文与图片 / 文献阅读与处理 / 文献整理`. Selection and full translation have independent service/model choices. The global follow toggle defaults on, keeps the AI Chat selector editable, and disables the other four searchable Jadense/BYOK selectors; turning it off enables independent editing while preserving saved choices. Use the same compact, searchable, icon-bearing model selector as the Chat composer. OCR配置 automatically reads readiness on opening/refocus. Its single primary action, 启用本机 OCR / 继续准备, installs components, prepares models and verifies recognition; hide it once ready. Reuse valid receipts and recover old cached models offline automatically. Group download source with its purpose, place tips in a lightbulb section, and keep Check again and Repair recognition components visible as secondary actions inside the status panel, and collapse download-source controls, uv details, runtime parameters and logs under 环境与故障排查. Optional selection formula models load on first use and do not block full-document setup. OCR is optional: document and selection enhancement switches belong to their task groups. Enabling document enhancement checks the selected engine; unavailable OCR falls back to the text layer. Saved Markdown translation does not require OCR. Tasks never implicitly install models. Reuse settings cards, compact buttons, theme colors, and inline status; wrap long paths and errors within the panel. Shortcut recording/save/disable/reset, Jadense account connection, and BYOK editing remain in their own tabs. Folder bindings, PDF preferences, and one-way upload controls belong to `文献同步`.

The composer always exposes both model sources and is the authoritative current Chat model when automatic following is enabled. With following disabled, it edits the Chat selection for text and uploaded images, and the image-interpretation selection when the latest image came from the Reader, so subsequent image questions remain consistent. Settings → Feature settings owns the analysis choice, which is disabled while following is enabled. Empty/offline model catalogs cannot prevent selecting configured BYOK models. Keep saved unavailable choices visible, with a local actionable error for that feature. BYOK surfaces use the community-standard field terms `Provider / Model id / API base url / API key`; preserve actual protocol and model proper names.

`BYOK 配置` separates Provider connection records from their model catalogs inside the shared edge-to-edge settings rail shell (`220px` full-height `--settings-rail` sidebar on wide containers, collapsing to a top bar at `<= 700px`). The Provider list is an embedded, keyboard-accessible `listbox` (`ArrowUp / ArrowDown / Home / End`): users can browse, switch, add (`+ 新增`), edit, and delete providers without opening a dropdown. Each provider row shows its name, human-readable protocol label, model count, and an incomplete-setup cue when Base URL or API key is missing. A Provider owns display name, protocol, an initially empty API Base URL with a wrapping Request URL preview, and one password-style API key field with a show/hide eye toggle that switches icon state. Each model owns a local display name, exact Provider Model ID, optional context window, output cap (paired in two columns at `>= 480px`, single-column below), and optional thinking-effort list with a standard SVG chevron trigger and empty-search hint. The list defaults to low / medium / high; a searchable multi-select offers common values and accepts custom values, with an explicit reset to defaults. The model catalog stays visible as a compact list with expand/collapse SVG chevrons and an explicit empty state in both hosts; adding inserts an unsaved form below the catalog header and before the list, while clicking an existing model keeps its row visible and expands the editor directly beneath it with Save, Test, Cancel (`Esc` dismissal with focus restoration), and per-model Delete. Destructive actions use unambiguous labels (`删除提供商`, `删除模型`) and place `清除 BYOK` in a separated footer with scope explanation. Existing saved URLs and keys remain readable, while new providers never imply OpenAI by pre-populating an address.

Native Zotero Preferences remains the fallback configuration surface when Manager cannot open. Its `常规 / 功能配置 / 外置依赖配置 / 连接攻玉 / BYOK` tabs open General by default and display one section at a time, backed by the same local preferences. Feature and dependency links select the destination tab before focusing its controls. Account, points/check-in status, and upload remain Manager-only.

Saving an empty replacement keeps the corresponding Provider key. Deleting a Provider also deletes only its models. Changing a token, the automatic-follow toggle, a running feature’s model selection, or saved BYOK configuration cancels affected pending reading/AI actions so material from an earlier operation cannot be sent to a new destination. Clearing BYOK does not clear Jadense or change feature selections. Saving is offline; Test uses the unsaved active Provider/model form for one real, potentially billable request capped at 3,000 output tokens and never changes history or saved configuration. A valid streamed response that ends at this probe cap proves connectivity. BYOK Chat still reports truncated generation as a failure; paper analysis retains received text for reading while withholding native annotation writes.

The compact composer selector identifies the effective Chat/image choice: a Jadense route/model or a local BYOK model, without expanding the footer height unnecessarily. The sidebar connection dot continues to report only the Jadense connection; it must not imply BYOK readiness or mirror an optional account/status-card failure.

## Native Item-Pane Panel

The panel is intentionally compact. It appears in Zotero's item pane, so it should not be treated as the primary collection migration UI.

### Layout

- Use a single-column panel with 12px chrome text and 30px to 32px controls.
- Keep buttons full-width for easy scanning.
- Lead with the selected item count or collection, followed by the destination folder name. Prefer its cached display name when available.
- When setup is incomplete, show the action that takes the user directly to the connection or destination settings.

### Actions

The panel can expose:

- Upload selected items with the count and PDF inclusion in the button label.
- Upload the selected collection and its subcollections. Give item upload priority when both actions are available.
- Open Jadense Manager from the footer.

Changing the destination opens the Manager’s literature sync tab. The panel reflects saved folder and PDF preferences when the user returns.

## Menu And Entry Rules

- Tools menu must be a visible `Jadense` submenu.
- The main Zotero window must load the plugin Fluent resource before menu registration.
- Menu entries should never depend on webapp navigation.
- Configure opens the Manager Settings `连接攻玉` tab first; Zotero Preferences remains the fallback path.
- Collection context menu opens Manager `文献同步` and may also expose direct collection export.

## Native Reader Tools

- The permanent PDF toolbar starts with the Jadense logo button. When idle it opens or focuses Manager. During analysis the logo spins and shows progress, with Stop alongside it. Start analysis through its own action.
- The permanent toolbar has no language selectors, language menu, translation-options menu, or separate References action. Existing per-article language preferences remain readable; sentence language overrides live in the translation panel.
- The translation panel uses a compact two-row header: title plus transient streaming status on the first row, then `本句源语言 / 本句目标语言` with one contextual `重新翻译 / 停止` action on the second. The sentence-only language explanation is an accessible description, not a permanent hint row. Changing a selector clears the old result and invalidates old deltas; sending is explicit and retains the panel's original source/page even if PDF selection changes. Disable duplicate sends while generating, guard against accidental double-click stops, allow language changes, retry after errors, and Escape dismissal. New selected text always starts from the article's preferences. Translation history displays the actual source/target language of each completed result.
- Clicking outside the panel in the current Reader dismisses it by default, including clicks in either PDF view; unfinished work is cancelled rather than continuing invisibly. The header’s icon-only pin has a saved pressed state and keeps the panel open on outside clicks. Close and Escape remain available in either mode.
- Use Zotero's toolbar and text-selection popup extension slots with accessible names. Keep the permanent Reader toolbar unchanged. Replace the text-selection popup presentation with the plugin-owned icon toolbar described below, while leaving Zotero's native controls mounted for behavior and persistence.
- Main toolbar offers `提问 / 解析 / 引用 / 全文翻译`; `提问` uses a chat icon and tooltip `发起新对话，向 AI 提问（当前文献）` and opens a new local Chat draft for the active document; the first question creates the session. `解析` opens `解析历史` and starts an independent analysis for that exact attachment without writing Chat. Reference extraction during analysis is off by default. Users can enable it in `设置 → 功能配置 → 文献解析` or extract references for a single PDF from `参考文献`. Show saved references and extraction errors on that page. Selection translation is absent from both the main toolbar and its collapsed menu; its shortcut remains available. Selection popup offers `智能翻译 / 引用选文`; read the current selection when invoked and explain when no text is selected.
- Figure interpretation is a separate canvas-adjacent layer, not another item in either toolbar. On Zotero 10.0.1+ ordinary PDF views, pointer hover over a valid SDT image shows one subtle 2px brand-green outline that cannot intercept mouse input. Click locks it and reveals two vertically grouped buttons: `图片解读（开启新对话）` and `图片解读（追加在当前对话）`. Clamp the group to an 8px viewport inset, allow long labels to wrap in narrow/split views, and explicitly cycle Tab/Shift+Tab between the actions because PDFView owns the native Tab sequence. Do not show them before selection. Escape, blank click, or page change clears them, and zoom, rotation, scrolling, redraw, and split-view changes keep the geometry aligned.
- Install independent controllers for primary and split PDF views. Selection is available only for the ordinary pointer tool when the user is not dragging; it must not hinder text selection, annotations, or native controls. While either branch is cropping and handing the action to Manager, disable both buttons and show one `处理中…` state on the activated button instead of accepting a duplicate request. Remove all figure nodes and listeners when the view or plugin closes.
- Attach a caption only when same-page SDT text begins with `Figure`, `Fig.`, `图`, `Scheme`, or `Plate`, excludes `Table`/`表`, aligns or overlaps horizontally, and lies within `max(24pt, 6% page height)`. Merge adjacent caption parts, prefer below-image then nearest geometry/document order, and omit an equal-ranked result. No-caption is a normal actionable state.
- Crop only after either image-interpretation button is activated. Preserve aspect ratio, limit the longest edge to 2048px and decoded size to 6 MiB, prefer PNG, then progressively use JPEG quality/dimension reduction. If SDT is unavailable, omit automatic recognition while retaining manual capture when native region cropping is available; if a selected crop still cannot meet the limit, show a Reader-local error and make no AI request. Manual selection is an independent shortcut fallback: drag within a PDF page, retain the green frame and both interpretation actions plus `退出`; Escape or Exit clears the selection without dispatch. Use native region crops and PDF coordinates so zoom/rotation remain aligned, even without SDT. Do not add OCR, EPUB/web-attachment support, or change the existing toolbar.
- Translation opens immediately as a movable, resizable reader-side floating panel with original text, streaming result, Copy, Close, Escape dismissal, and inline error state. Before dispatch, matching active-selection character geometry restores supported Unicode super/subscripts that Zotero's flat popup text omitted; missing or ambiguous geometry leaves the source untouched, and complex/scanned equations are not guessed as text. Its shared model prompt treats recovered scripts as format evidence and requires directly renderable Markdown, `$...$` inline formulas, three-line `$$...$$` display formulas, unchanged LaTeX semantics, and no formula code fences. The result uses the same safe Markdown presentation as Chat in both the reader panel and Translation History, typesetting common inline/display LaTeX formulas through bundled KaTeX MathML while preserving genuine fenced code blocks; archive and Copy retain the Markdown source. It is a non-modal reading aid, not a Chat surface, and a second translation replaces the visible panel content without mixing either result into conversation state.
- Group reader actions beside the workspace control and use 16px line icons, 28px controls and the plugin theme from General settings. At reader widths up to 1400px, or when the native toolbar has insufficient space, collapse the action area to one `阅读操作` toggle beside these controls. Open its action list over the document and support arrows, Home, End, Escape, outside-click dismissal and focus restoration. Preserve Zotero page controls. Do not add selection actions to the permanent toolbar.
- Replace the text-selection popup with one 10px-radius, single-row toolbar: `翻译`, `引用`, `划重点`, then a separate 28px style chevron that points horizontally in the direction the strip will extend. Use icon-only 32px controls with consistent `title` and `aria-label`; never show text labels. Hide Zotero's `.colors`, `.tool-toggle` and `.wide-button` only visually, without deleting or reordering them, and remove the native shell background, shadow, padding and arrow so only one card remains. The highlight icon carries the remembered color as a short underline. Keep translation streaming and the current Chat draft quote behavior unchanged.
- The chevron extends the same toolbar into a 40px-high, border-contiguous horizontal style strip rather than opening a detached window or a second row. Place it against the toolbar's right edge, or its left edge when the right side lacks viewport room, overlap the shared border by 1px, align top and bottom, and round only the outer corners. Show Zotero's eight official colors in order at roughly 24px hit targets and icon-only `高亮 / 下划线` mode controls in that same single row. Mark the current color with a 2px ring and gap, not color alone, and expose mode with `aria-pressed`. Default to yellow highlight `#ffd400`; remember `{ type, color }` globally across selections, PDFs and restarts. Corrupt fields fall back independently. A failed write keeps the in-memory style for the session and announces the restart risk through a visually hidden status.
- Clicking `划重点` applies the remembered style immediately. Clicking a color also applies immediately after saving it; changing only the mode updates the panel and persisted preference without creating an annotation. Bridge to Zotero only by activating its mounted mode and mapped color buttons, waiting for the target mode's `.active` state. Never call a separate annotation-writing API. If native controls are missing or mode activation fails, stop and show a Reader-local actionable message.
- Open the panel on the current swatch and support Left/Right, Home/End, Tab, Escape and outside-click dismissal; Escape restores focus to the trigger. Prevent `mousedown` default on every plugin control so the PDF selection survives. Remove document listeners, hidden state and popup markers when the selection or host popup is replaced and when the plugin unloads. Verify the actual native popup at 12–24px font sizes, in both UI languages and light/dark themes, without clipping or wrapping the icon row.
- Missing selection shows a local status hint that dismisses with Escape or after five seconds. Keep the user in the current PDF and wait for a selection.
- Annotations are native highlights with original sentences, Chinese explanatory comments, category colors, and tags. Use Zotero's standard annotation colors for research categories, not the brand palette.
- Categories are 研究问题、核心论点、创新点、研究方法、关键证据、研究结论、局限性、未来工作; unknown additive categories fall back to 补充要点.
- Never fabricate a highlight when a sentence lacks verified local coordinates. Preserve human annotations and original PDF bytes; users can export native annotations with Zotero's PDF export.

## Visual Rules

**Creative North Star: "Bindery Linen & Inkstone (宣纸与端砚)"**

All plugin-owned surfaces (Manager, Reader workspace/toolbars/floating panels, Native Preferences, Item-pane sync panel, Citation Lineage, Frontier Radar, Classification, Item Management, PDF Bookmarks, Chat History, Status banners, and Toasts) share one unified light/dark token vocabulary defined in `content/theme.css`.

### Colors & Neutral Hierarchy

- **The Zero-Green-Neutral Rule.** All background canvases, sidebars, cards, sunken wells, borders, and neutral text MUST remain free of green brand tinting. Research PDFs, scientific figures, and Zotero's eight native highlight colors own the visual field; plugin chrome stays optically neutral and low-fatigue across long reading sessions.
- **The Functional Jade Seal Rule.** Jade green is used strictly as a functional accent (primary actions, active/selected states, focus rings, running/connected signals) and never washes backgrounds or neutral gray scales.
- **Light Mode — Bindery Linen (`data-theme="light"`):**
  - Reading canvas & elevated controls (`--jdx-background`, `--jdx-surface`): `#ffffff`.
  - Chrome rail / sidebar / titlebar (`--jdx-sidebar`): `#f5f5f4`.
  - Sunken wells (`--jdx-surface-sunken`): `#f8f8f7`; subtle fills & user bubbles (`--jdx-subtle`): `#f0f0ee`; pressed neutral (`--jdx-press-bg`): `#e7e7e4`.
  - Borders: hairline `--jdx-line` (`#e4e4e2`), interactive control stroke `--jdx-line-strong` (`#8e8e89`, ≥ 3.0:1 WCAG 1.4.11 across all light surfaces), hover stroke `--jdx-hover-line` (`#6d7078`).
  - Ink: primary `--jdx-text` (`#18181b`), muted `--jdx-muted` (`#5b5d63`), placeholder `--jdx-placeholder` (`#686b73`, ≥ 4.7:1 WCAG AA even on subtle `#f0f0ee` wells).
  - Functional Jade: solid fill `--jdx-green` (`#0e7a55`) with pure white `--jdx-on-accent` (`#ffffff`, 5.34:1 contrast), hover `#0b6848`, active `#08583c`, accent text `--jdx-green-deep` (`#0b6a49`), active tint `--jdx-active-bg` (`#e8f5ef`) paired with `--jdx-active-text` (`#084f36`).
- **Dark Mode — Inkstone Graphite (`data-theme="dark"`):**
  - Three-step neutral graphite luminance with zero green cast: shell rail `--jdx-sidebar` (`#131416`) → sunken wells `--jdx-surface-sunken` (`#16171a`) → reading canvas `--jdx-background` (`#1a1b1e`) → elevated cards/composer/popups `--jdx-surface` (`#23252a`).
  - Interactive neutrals: subtle hover/user bubble `--jdx-subtle` (`#25272c`), pressed `--jdx-press-bg` (`#2d3037`).
  - Borders: hairline `--jdx-line` (`#2c2f36`), interactive control stroke `--jdx-line-strong` (`#6c717f`, ≥ 3.1:1 WCAG 1.4.11 even on elevated `#23252a` cards), hover stroke `--jdx-hover-line` (`#848996`).
  - Ink: soft paper-white `--jdx-text` (`#eceef1`), muted `--jdx-muted` (`#9499a3`), placeholder `--jdx-placeholder` (`#888e9b`, ≥ 4.5:1 WCAG AA even on `#23252a` inputs).
  - Functional Jade: solid fill `--jdx-green` (`#2fd198`) with deep obsidian-jade `--jdx-on-accent` (`#062318`, 8.48:1 contrast), hover `#44dba5`, active `#20bc85`, accent text `--jdx-green-deep` (`#5be2b1`), active tint `--jdx-active-bg` (`#162b24`) paired with `--jdx-active-text` (`#7bebc1`).
- **Independent Semantic Tokens:** Error (`#b92b22` light / `#f28b82` dark), Warning (`#b4690e` icon, `#8f5106` text light / `#e5a93b` icon, `#f2c36b` text dark), and Info (`#2563eb` light / `#79b0f5` dark), each paired with `--jdx-*-bg` and `--jdx-*-border` tokens.

### Elevation, Shapes & Controls

- Convey surface hierarchy primarily through tonal luminance steps and 1px hairline borders; reserve soft neutral shadows (`--jdx-popup-shadow`) strictly for floating popups, dialogs, menus, and toasts. Avoid decorative gradients, glowing halos, hard offset shadows, and one-sided thick accent bars on rounded status cards (use a full semantic hairline border, subtle tint, and leading icon/symbol instead).
- Maximum ordinary radius: `8px` (`6px` for compact buttons/inputs, `12px` for dialogs/cards, `16px` for the chat composer).
- Theme browser surfaces consistently from tokens (`::selection` via `--jdx-selection-bg`, `caret-color: var(--jdx-text)` on text fields, thin scrollbars via `--jdx-scrollbar-thumb`, keyboard focus rings via `--jdx-green` / `--jdx-focus-ring`).
- Default ordinary action/navigation buttons to ghost (transparent background and border), with neutral hover and visible keyboard-focus feedback. Retain emphasized primary actions, destructive text, and input/select field borders; do not style every action as an outlined button.
- Primary buttons use solid `--jdx-green` fill, no border, medium-weight (`500`) text in `--jdx-on-accent` (`#ffffff` in light, `#062318` in dark), `--jdx-green-hover` / `--jdx-green-active` states, and a distinct keyboard focus ring. Never override primary button ink with dark text in light mode or low-contrast white text in dark mode.

### Do's and Don'ts

- **Do** consume `--jdx-*` tokens from `content/theme.css` on every plugin surface, keeping light and dark contrast at WCAG AA or better (≥ 4.5:1 for body, muted metadata, placeholders, and primary button labels).
- **Do** scope theme rules strictly to plugin-owned roots (`:root[data-theme]`, `.jdx-reader-workspace`, `#jadense-in-zotero-preferences-pane`, `.jdx-sync-panel`, `[data-jadense-reader-theme]`).
- **Don't** tint neutral backgrounds, sidebars, borders, or neutral copy with brand green, and don't hardcode legacy hexes (`#16cf8c`, `#1a201c`, `#202723`, `#f7f8f5`, `#111611`) in feature CSS or TS styles.
- **Don't** recolor Zotero host chrome, native PDF pages, native annotations, or third-party controls.

## Validation Checklist

- Tools menu labels render as visible text.
- Main command opens Chat; Configure opens Settings → `连接攻玉`, while collection actions open `文献同步` and retain the internal `migrate` section value.
- Navigation exposes New chat / Analysis history / Literature sync (`文献同步`, `folder-sync` icon); Help and Settings retain their existing placements. Legacy translation navigation routes to Analysis history. The history page has no top history/configuration tabs; model configuration belongs to Settings → Feature settings. Verify the result tabs independently.
- Manager controls stay readable at 760px by 620px and larger.
- Missing token, missing default folder, and missing selected collection each produce distinct disabled states.
- Disconnected, loading, connected, invalid-token, missing-scope, and optional account/status failures remain distinguishable without shifting the layout or disabling unrelated capabilities.
- Settings contains `常规 / 功能配置 / 外置依赖配置 / 快捷键设置 / 连接攻玉 / BYOK`, with General first/default, an enabled-by-default automatic-follow toggle, four model selectors matching the Chat selector, editable screenshot/translation chords, and a gear entry. Native Preferences uses General, feature, external-dependency, connection, and BYOK tabs, displaying only the current section.
- Verify Chinese/English labels, tooltips, accessible names, and dynamic states after restart; changing UI language must preserve source text, AI output, translation direction, and existing history. Verify light/dark/following across open plugin surfaces and cleanup on unload, without recoloring Zotero/PDF roots.
- `设置 → 连接攻玉` retains account, balance, and read-only check-in status; `打开签到页` launches the website without a token in the URL. No plugin UI interaction submits a direct check-in request.
- Reader analysis adds one post-0.3.1 record with a default summary and expandable/selectable notes to the independent history and no Chat session/message. Verify local format repair, partial-stream retention with zero native writes, per-annotation failure isolation, final write status, old summary-only records, and the unsaved-result copy warning. A stale saved analysis BYOK selection fails before dispatch without changing other model selections or unrelated features.
- A translation-history title opens the revalidated local attachment in Zotero Reader at its saved physical page; stale identity failure stays local to that link.
- Figure hover, lock, both keyboard-focusable conversation buttons, Escape/blank/page cleanup, pointer/drag gating, primary/split geometry, and shared busy-state duplicate protection work in the installed Zotero 10.0.1 XPI without adding nodes to the permanent or selection toolbar.
- New-conversation figure interpretation sends exactly one bounded image with the correct page and unique caption, automatically associates the parent literature and current PDF's bounded extractable text, and streams into one new dedicated session. Current-conversation interpretation sends into the active session without creating or resetting it. Both show each sent image in its own user message and reload local attachments after reopening. Follow-ups attach only the latest image. The local conversation database stores attachment references. Image bytes stay in the dedicated profile directory. Missing/ambiguous captions, unavailable text/SDT/crop capability, oversize crops, and Provider vision errors remain local and do not alter other model selections or unrelated reader tools.
- Panel remains usable when only items are selected and does not promise collection-level visibility.
- XPI includes manager XHTML, CSS, script, locale files, and icons.
- Sources, empty/unreadable states, streaming/cancel/error states, dark mode, and the native selection actions remain usable in the compact layout.
- The Jadense composer selector loads with a `chat:temporary` token, supports grouped search and subscription-marked locked rows, persists route/direct-model choices, defaults to an explicit `deepseek-v4-flash-vision-exp` model ID, sends mutually exclusive fields, and keeps the saved/default model usable if the optional catalog is unavailable.
- Native toolbar/popup screenshots must come from the installed XPI in an isolated Zotero profile; a browser fixture proves only Manager layout/interaction. Verify actual viewport sizes before claiming wide/compact coverage.

### Translation Window Appearance And Geometry

Manager translation history uses full-width, left-aligned rows: a quiet type badge, paper title, secondary language/page/status/time metadata, and a one-line selection preview. Expanding a selection shows labeled source/translation columns that stack at narrow widths. Local search matches title, saved citation/item key and selected-text source/result; whitespace-separated keywords intersect, ignoring case and width variants. Type and rolling 7/30/90-day filters combine with search, show matching/total counts, and offer Clear filters. Search controls retain focus during input; filters survive refresh and returning from full-document details. Empty history and no matches have distinct messages. Search never reads PDF files or dispatches AI requests.

Full-document translation lives in the existing Jadense native item-pane section. The library retains its sync panel; PDF tabs use a reading workspace tied to that Reader's attachment. At narrow widths Zotero can switch the native pane to a bottom stack; temporarily dock the same plugin root beside the PDF without moving its browser or rebuilding prose. Independent Reader windows use this dock too. Restore the native width/pin state when leaving; remember the reading width (first target 480px, constrained by the host). Do not show unavailable Chat/Analysis workspace tabs.

The workspace has a compact header, `阅读 / 定位`, reliable chapter outline, `Aa`, `⋯`, one scrolling article, and a small status footer. Default prose is 14px/1.8 with 0.8em paragraph spacing, 16px medium-weight headings, 24px horizontal padding (16px in narrow panes); tools stay 12–13px. Global font scaling uses 80–200% with 100% as the default and includes Markdown content. Body typography retains its existing 12–24px baseline preference for compatibility, displays it as a percentage of the default 14px, and multiplies it by the global scale; line height remains independent. At 600px workspace height the body takes at least 80%. Use opaque light/dark reading backgrounds, left-aligned text, and local horizontal overflow for math/tables/code. Never insert page headings, source previews, extraction diagnostics, or per-paragraph action buttons into prose. Reuse the host paper title and suppress exact duplicate title blocks even after a copyright notice.

Read mode supports ordinary text selection. Locate mode changes only interaction and a quiet hover/focus marker: pointer clicks and Enter/Space locate the actual source block, with Arrow/Home/End keyboard movement. Selection drags, selected text, links and modified selection shortcuts do not locate. Keep page ranges and alternative locations in the footer. Use a transient native PDF highlight, or physical-page navigation when rectangles are absent. Cross-page paragraphs start at the first source position. Never create annotations or synchronize scrolling. Mode switches retain DOM/selection; updates replace only changed paragraphs. Save the block ID plus fractional in-block offset per translation record, and preserve it through font/width changes and reopening.

Full translation renders readable Markdown increments while generating; label unfinished text as a draft, and count only committed capacity chunks in progress. Show OCR physical page progress, waiting for the first response, and the active chunk separately. During generation force Read mode and disable Locate across buttons, pointer and keyboard routes. After stopping, completed chunks can locate their covered OCR source regions. Footer locations use physical `pageIndex + 1 / totalPages`, never journal page labels. Adjacent unfinished passages form one quiet notice; failures retain drafts and completed text. Put Copy all, history and explicit retranslation in `⋯`; progress/pause remain in the footer. Closing the view does not pause DocumentJobs. Manager history uses the same reader; old extraction records are read-only and opening them never starts OCR or translation.

Feature settings in Manager and native Preferences offer Install and start local OCR, installation status, and an expandable context/output capacity override used when model metadata is absent. Keep these controls readable in narrow panes and both themes. The installer uses a private local Python environment; failures offer retry and the manual README steps. Formulas remain local source crops, rendered at their preserved placeholders; neither formula recovery nor individual formula requests are required for full translation.

Selected-text translation windows open at a compact content-driven height and grow as streaming output and the source disclosure need more room, up to 560px or the reader viewport. Only an explicit vertical resize switches that window to a saved fixed height; position and width preferences remain stable. Windows retain a bottom-left `外观` disclosure for style and background transparency. Preferences update every open window immediately. Transparency affects the background only; text and buttons remain opaque. Glass must visibly blur the underlying PDF. On Gecko, use a live native element image of each PDF reading pane in the window's own blurred background layer, with an adjustable theme tint; plain backdrop CSS alone did not produce the required native effect. Inner reading surfaces stay transparent, and high-contrast mode restores an opaque system background. Drag the header to move, or any edge/corner to resize within the reader viewport. The focusable header supports arrow-key movement and Shift+arrow resizing; reading, selection, form controls and copy must remain usable. At the 300×220 minimum size and 24px font, the body and appearance menu scroll within their available height while the bottom toggle remains reachable.

## Unified PDF Reader Sidebar

- 工作台和原生功能配置均提供「翻译方式：AI 生成 / 翻译接口」。默认 AI 生成，沿用既有模型；翻译接口显示独立 Bing / Google 服务选择，隐藏 AI 翻译模型行，不受自动跟随开关影响。两类配置切换保留已有值，不改变 AI 对话、解析、图片解读。传统模式只输出译文，选文和全文沿用既有阅读与历史界面。
- 「翻译方式」与「翻译服务」标签旁使用可聚焦说明图标。悬浮/聚焦展示当前类别的能力边界和原文直传所选服务的说明，Escape 关闭提示；说明不常驻占据设置页。提示继承插件浅深主题，窄窗口保留完整标签与可用控件宽度；中英文文案保持相同含义。

- The native pane and standalone dock share six destinations. Chat keeps local conversations reachable. Saved full translations, selection translation history, summary, analysis notes and references belong to the current attachment. Summary, notes and references share its selected analysis version, including when opened in the workbench.
- Reader Chat uses the shared composer with plugin-owned textarea colors, placeholder and focus decoration in both themes, overriding native field styling only inside the plugin. Manager and Reader share the same compact inset status panel tucked behind the composer with no vertical gap. Reader adds PDF association to that panel; Manager hides the whole panel when status is empty. The dock and the area around Back to latest are transparent, without a backdrop mask; measured dock height reserves message scroll space and positions the floating latest button. Empty status occupies no height; errors remain readable and may wrap.
- The shell fills its actual host width and available height. Default width is 480px, the minimum usable target is 320 × 360px, and a smaller host is contained instead of overflowing. Never set a fixed content-height cap based on the previous scroll content. Size tests must resize the host, not constrain the plugin root and leave unused sidebar space.
- New Reader conversations associate the Reader's PDF. Selecting an existing conversation alone changes no sources. When the PDF is missing from that conversation, the composer states “发送时将关联当前 PDF”; Send (including its keyboard shortcut) confirms association before dispatch. Text extraction warnings remain visible; an invalid attachment cannot be replaced with the globally selected library item.
- Reader 草稿在标题栏显示「新对话」。再次点击「＋」保留问题和附件，并聚焦输入框；已有会话时可以切换历史。其他会话正在生成时，输入区显示其名称与「返回该对话」，停止操作位于所属会话中。输入文字、空态说明和配置提示随插件字号缩放。
- Translation reuses continuous reading, source positioning, appearance, progress, pause/resume and history. Opening its page restores results without starting work. Custom controls and bounded portal menus inherit plugin colors only; they never recolor Zotero's PDF or chrome.

- 模型触发器复用 webapp/public/model-logos/catalog.json 索引的品牌 Logo，按实际模型 ID 匹配（含 BYOK），智能路由保留模式图标；未知品牌保留后备标识。彩色素材保持原色，单色素材用主题前景色 mask；构建直接打包公共素材。触发器常规宽度显示图标与名称，Reader 对话内容容器不超过 380 px 时仅显示图标（32 px 按钮），完整名称保留在悬停提示和菜单中。侧栏高度按宿主可见区域计算，不能用自身内容高度反向限制；原生 context-pane 的最小宽度须容纳右侧宿主图标栏。

- Reader selection history shows only the current attachment’s exact item/library/key identity; the workbench aggregates all attachment histories under their parent paper. Local source navigation remains separate from Markdown links.

### 历史全文译文

侧栏按当前附件列出已保存的全文译文。已有记录沿用各自的原文和本地图片，空态提供「打开对照翻译」，进入当前 PDF 的对照阅读界面。

### 文献成果组件与运行状态

新增文献列表、附件详情和 Reader 成果页统一使用 `content/ui.css` 的主题控件与布局。搜索框显式移除系统外观；版本、附件及语言复用自制 `createJdxSelect`；选中翻译用按钮控制的折叠内容，保留 `aria-expanded` 与关联面板；译文工具菜单用自制面板，Escape 关闭并恢复触发器焦点。保留 HTML 按钮和输入的键盘语义，不依赖系统 select、details 或 progress 的视觉呈现。

文献行采用题名、书目信息、成果类型与活动时间的阅读层级；详情使用紧凑导航与成果页签，窄窗口页签自动换行以保持所有入口可见。空状态提供短标题与下一步说明。主题色仅作用于插件根节点，沿用中性灰阶导航与画布、玉绿功能信号、细分隔线和轻量圆角。

提取状态置于操作区下方，译文状态置于阅读器底部；进行中、暂停、部分完成、错误与保存风险均保留可读文案。自制进度条提供 progressbar ARIA 值，暂停后保留进度；完成后不显示过期阶段文案。未完整保存仅在译文底部提示一次，并直接提供「复制全文」，不要求用户寻找工具菜单。错误文字允许换行，正文与暂停/继续操作保持可达。

文献详情适配外层 panel：占满可用宽度，外层和正文仅保留 12px 内边距，不使用居中的 960px 限宽。操作栏透明且无可见控件时隐藏。工作台将解析总结、解析笔记、参考文献展开为一级成果 tabs；Reader 也将三个解析页平铺在左上角页面切换下拉菜单中。已保存的提取完成状态不常驻；本次提取、翻译完成与复制反馈使用 3.5 秒浮动 toast，不占正文布局。进行中与暂停、失败、保存风险仍可读取。

成果阅读页及详情导航的操作按钮统一使用 18px 线性图标、32px 点击区域、原生 title tooltip 与 aria-label，动态暂停/继续、重新提取、导入数量须同步可访问名称。tabs、菜单选项及当前选择值保留文字。全文翻译为胶囊组合控件：左侧目标语言，右侧「全文翻译」文字按钮，内部无间距；窄侧栏允许整个胶囊换行，不能拆开语言和按钮。

所有成果操作栏的图标从左侧起连续排列。Reader 菜单中的三个解析页共享解析版本控件，仅在有多个版本时显示；每页保留标题栏右侧的工作台入口。

### 功能配置分区

工作台和原生偏好均按「常规设置 → 快捷指令 → 选文翻译 → 图片解读 → 对照翻译 → 全文提取 → 文献解析 → 文献整理」列入左侧功能目录，不增加一级页签。右侧只显示当前功能，标题出现一次；图片解读与文献解析的字段名统一为「AI 模型」。目录宽 168px，贴合容器左侧与顶部，不设置外层内边距或目录/详情列间隙；目录仅保留 6px 点击区内边距，详情独立保留 16px 内边距；容器不超过 700px 时目录改为顶部换行按钮。切换隐藏原节点，保留控件、草稿及观察器；Home/End 与方向键可切换。高级参数折叠放在末尾，不用横线或大段留白区分功能。旧全文翻译不再有独立配置入口；对照翻译复用其服务与模型偏好以兼容历史。选文和对照翻译分别选择 AI / Bing / Google；传统模式隐藏 AI 模型与模型容量。全局跟随开启时显示实际模型并禁用独立选择，关闭后恢复已保存的独立模型。对照翻译集中提供默认范围、同步滚动、模型容量、请求并发/RPM/每批 token 与版面引擎跳转；语言按文献在阅读器设置。参考文献 AI 开关紧邻解析模型，核验不使用 AI。恢复请求保持页面级入口。两处均沿用宿主控件、行间距、窄屏堆叠和就近说明。

全文与选文 OCR 开关分别位于对应任务组，两处显示同一引擎的只读状态摘要和「配置 OCR」按钮。摘要只复用缓存、订阅及当前设置页状态，不额外触发检查或识别；未知显示尚未检查。云端保存与识别测试状态分开，仅对已保存且与测试一致的配置显示测试通过。跳转始终留在当前宿主，通过顶部页签切换，不再提供「返回功能配置」。「外置依赖配置」用相同目录布局，分为「OCR配置」和「版面解析引擎」，分别管理 OCR 服务/组件和 PDF 引擎准备、修复、离线导入、检测与取消；翻译行为不在依赖页配置。下载源收进排障区；已就绪的重新检查和修复继续可见。

工作台和原生偏好的「文献整理」说明分类使用对话默认模型，列出发送的数据和计费方式，并提供前往对话模型配置的按钮。发现前沿使用独立的文本模型选择器，说明实时初筛、中文检索词翻译与可选摘要评价的用途。首次引导将分类归入 AI 对话模型设置，将发现前沿的模型设置与离线演示入口分别说明。

文献条目右键「文献分类…」打开独立原生窗口。模型配置缺失时，点击生成预览会弹出设置引导，由用户选择是否跳转。先选择已有收藏夹再预览确认。目录使用文件夹图标、独立的父目录与子目录名称及 SVG chevron，末级加重，名称中的斜杠按原样显示。候选列表可搜索，预览区分原分类、推荐分类和将移除的分类。无匹配的条目跳过写入。默认保留原收藏夹，移除必须明确选择且限候选范围。窄窗支持表格横向滚动和操作按钮换行。选择分类、核对预览、完成三步分别提供生成、返回或确认，以及结果。关闭使用原生窗口标题栏按钮。搜索、全选和清空在足够宽时同排。


Full-document errors must be visible once when they occur and remain readable in the task. Points, authentication, rate limits, OCR readiness and incomplete output have actionable messages. Provide account/settings links, manual retry, and a copyable diagnostic ID; do not expose provider response bodies. Explicit user pause is not a failure. Image alt text changes do not invalidate an otherwise identical local resource reference.

文献分类窗口布局：默认内容尺寸 1080×720，受屏幕可用空间限制；窗口壳占满视口，顶部与底部操作栏不随内容滚动，中间目录/预览区域弹性填充并独立滚动。短窗口收紧留白，表格保留横向滚动与固定表头。原生 smoke 在默认、窄窗及 720×500 外窗下核对底栏位置。

### PDF 对照与原位阅读

- 顶部仅「对照翻译」常驻，是现有阅读操作折叠菜单规则的明确例外；窄窗缩为图标并保留可访问名称和提示。「仅显示译文」位于对照阅读控制栏，选中后整页显示译文，再次点击恢复左右对照。
- 共用一份保留版面的译文 PDF。对照模式左原右译、等宽、顶部对齐、首次适宽；仅显示译文时提供整页「查看原文／返回译文」。模式切换不发起重复翻译。
- 控制栏「多屏模式」将译文和阅读控件移至可拖往其他屏幕的独立窗口，原窗口恢复完整原文；沿用同步滚动开关。独立窗口关闭或点击「返回对照阅读」恢复双栏与阅读位置，关闭来源阅读器时一并清理独立窗口。
- 对照翻译自有控制栏保持单行：阅读模式、页码／总页数、搜索入口、当前任务动作、更多操作及关闭按空间呈现；窄窗把页码移入更多操作的阅读与视图组，图标仍有名称和提示，不使控制栏换行或横向溢出。更多操作按阅读与视图、保存、翻译设置、诊断分组，保留缩放、适宽、旋转、译文搜索、保存译文／对照、范围选择、显式重新翻译及排障。独立窗口以「返回对照阅读」代替不可用的模式按钮，原生窗口关闭也返回双栏；退出翻译视图在更多操作中。对照模式增加可记忆的「同步滚动」开关（默认开启，绿色边框表示开启）；两侧始终可操作，关闭后各自滚动。完成后隐藏修复引擎，保留设置中的修复入口。状态摘要与进度只占有限空间，完整诊断按需展开；原文始终可继续阅读。关闭恢复原生阅读与批注；译文不写原附件批注。
- PDF 页面保留原有颜色和图表；插件控制栏遵循自有浅深色变量。准备引擎位于外置依赖配置，翻译服务在功能配置的对照翻译分区设置，语言按文献保存，扫描页明确提示原样保留。

## 沿波讨源

独立 Zotero chrome 窗口。星图、时间河和原生 HTML 列表共享选择与筛选；顶栏采用集成搜索框、浮动筛选弹层（入库状态分段、年份与最低被引预设、自研可搜索分支下拉及开放获取/相似关系开关）和仅在生效时显示的活跃筛选标签条，不使用原生 `<details>` 折叠表单。OpenAlex API Key、申请指引、默认每种子施引数量上限与脉络缓存管理归入工作台与原生偏好的「设置 → 功能配置 → 沿波讨源」，窗口顶栏提供状态点与直达入口。默认仅本地，不触发参考文献提取；联网操作须明确披露。演示隔离于真实文库。持久化只保存用户显式保存的图与界面状态，不保存 API Key。键盘路线应覆盖列表、视图切换、筛选弹层、节点选择与缩放。
