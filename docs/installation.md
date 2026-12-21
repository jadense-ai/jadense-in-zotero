# 安装指南

[English](installation.en.md)

[返回 README](../README.zh-CN.md) · [快速入门](quick-start.md) · [完整图文手册](usage-guide.md) · [常见问题](faq.md)

本指南说明如何在 Zotero 桌面端安装 **Jadense in Zotero v2.0.0**、确认插件入口以及按需准备本机引擎。安装完成后，继续阅读 [快速入门](quick-start.md#first-run) 配置翻译或 AI 服务。

## 1. 安装前准备

### 确认 Zotero 桌面版环境

本插件仅安装在 **Zotero 电脑桌面版**中，不能安装到 Zotero 网页版、移动端或浏览器扩展中。如尚未安装 Zotero，请先前往 [Zotero 官网](https://www.zotero.org/download/)下载，首次接触 Zotero 可先看 [Zotero 入门指南](zotero-guide.md)。

| 检查项 | v2.0.0 要求与说明 |
| --- | --- |
| **Zotero 版本** | 兼容 **Zotero 8.0 至 10.0.\***；Zotero 7 不在支持范围内。插图自动识别框需要 **Zotero 10.0.1+**（不影响手动框选或普通翻译）。 |
| **操作系统** | Windows、macOS、Linux 桌面端均支持安装 `.xpi`；此前划词工具条和简阅流程在 Windows 的 Zotero 10.0.10 隔离配置中验证，兼容声明不代表所有平台与版本均在本版复测。 |
| **普通安装包 `.xpi`** | 跨平台通用，不区分操作系统。 |
| **完整离线套装 `.zip`** | **仅适用 Windows x64**（常见 Intel / AMD 64 位电脑）；不适用于 Windows ARM64、macOS 或 Linux。 |
| **可用磁盘空间** | 仅装 `.xpi` 只需数 MB；使用完整离线套装建议预留约 **6 GiB**（供下载、解压与替换校验）。 |
| **Python / Connector** | 均**不需要**提前安装。本机引擎由插件隔离管理；浏览器扩展 Zotero Connector 与本插件互不影响。 |

> **如何查看版本与架构**：在 Zotero 菜单选择 **帮助 → 关于 Zotero**（macOS：**Zotero → 关于 Zotero**）；Windows 可在 **系统设置 → 系统 → 系统信息 → 系统类型** 确认是否为 `x64`。

### 需要先准备账号或 API Key 吗？

安装插件与打开工作台不需要任何账号或密钥：
- 仅使用内置 6 种免密钥翻译接口或「发现前沿」离线演示时，无需账号或 API Key。
- 需要 AI 提问、文献解析、图表解读或大模型翻译时，安装后再到设置页配置自己的 **BYOK API Key**（推荐）或可选授权攻玉账号即可。

## 2. 选择并下载安装包

### 普通 `.xpi` 与完整离线套装怎么选？

| 使用场景 | 推荐下载 | 包含内容 |
| --- | --- | --- |
| 首次体验，主要使用划词翻译、大纲翻译、简阅模式、AI 提问与文献解析 | **普通 `.xpi` 安装包** | 插件本体；后续需要 PDF 对照翻译或扫描件 OCR 时再按需准备引擎 |
| Windows x64 电脑，计划使用 **PDF 原版面对照翻译**或**本机离线 OCR**，或在线下载引擎较慢 | **Windows x64 完整离线 `.zip`** | 同版本 `.xpi`、PDF 版面解析引擎 ZIP、本机 OCR 引擎 ZIP 及 [离线安装手册 PDF](<jadense-in-zotero 离线安装详细流程.pdf>) |
| macOS / Linux / Windows ARM64 | **普通 `.xpi` 安装包** | 勿下载 Windows x64 离线包；需要本机引擎时按对应系统指南在线或手动准备 |

> **注意**：离线套装解决的是本机引擎（Python / 模型 / 字体）的下载问题，不会让在线 AI 模型离线运行；使用在线翻译或大模型仍需网络与相应服务配置。

### 下载渠道

前往 [v2.0.0 GitHub Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.0.0)（或已装旧版工作台的 **帮助 → 检查更新** 中的百度网盘、夸克网盘入口，以及 [攻玉官网插件页](https://jadense.cn/plugin/zotero)）：

- **普通插件包**：[jadense-in-zotero-v2.0.0.xpi](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.0.0/jadense-in-zotero-v2.0.0.xpi)
- **Windows x64 完整离线套装**：[jadense-in-zotero-v2.0.0-windows-x64-offline.zip](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.0.0/jadense-in-zotero-v2.0.0-windows-x64-offline.zip)
- **源码自行构建**：参见 [CONTRIBUTING.md](../CONTRIBUTING.md#开发与本机验证)

> GitHub 发布页的附件在 **Assets** 列表中（折叠时点击展开）。**不要下载底部的 `Source code (zip)`**——那是源码包，不能作为插件安装。

### 解压离线套装（仅离线套装用户）

将 `jadense-in-zotero-v2.0.0-windows-x64-offline.zip` 解压到易查找的文件夹，里面包含三类核心文件：
- `jadense-in-zotero-v2.0.0.xpi`：安装到 Zotero 的插件文件。
- `jadense-pdf-engine-*.zip`：PDF 版面解析引擎包（用于对照翻译）。
- `jadense-ocr-engine-*.zip`：本机 OCR 引擎包（用于扫描件识别）。

**只解压最外层套装，里面两个引擎 ZIP 保持原样不要解压。** 引擎 ZIP 通过插件设置页导入，不要交给 Zotero 插件管理器，也不要跨版本混用。

## 3. 安装 `.xpi` 到 Zotero

无论普通包还是离线套装，都从安装 `.xpi` 开始：

1. 打开 Zotero 桌面程序，点击顶部菜单 **工具 → 插件**（英文界面：**Tools → Plugins**）。
2. 点击插件管理器右上角的 **齿轮图标**，选择 **从文件安装插件…**（**Install Add-on From File…**）。
3. 选中 `jadense-in-zotero-v2.0.0.xpi` 并确认；安装后按提示重启 Zotero（如未自动提示，建议主动退出再重开）。

![Zotero 插件管理器，右上角是用于打开安装菜单的齿轮按钮](images/guide-install-plugin-manager.png)

*图 1：在「工具 → 插件」窗口点击右上角齿轮并选择「从文件安装插件…」。也可直接将 `.xpi` 拖入该窗口（不要拖进文献列表或 PDF 阅读区，也不要解压 `.xpi`）。*

<a id="verify-install"></a>
<a id="24-确认安装成功"></a>

## 4. 确认安装成功

检查以下三项均正常即表示安装成功：

1. **插件列表**：在 **工具 → 插件** 中可见 **Jadense in Zotero**（版本 `1.1.1`）且处于启用状态。
2. **工具菜单**：Zotero 顶部 **工具** 菜单中出现 **Jadense** 子菜单。
3. **工作台入口**：点击 **工具 → Jadense → 打开攻玉工作台**（或 PDF 阅读器工具栏插件图标）可正常打开工作台。

> 此时直接点击翻译若提示「未配置服务」，属于正常现象（默认翻译方式为 `AI 生成`），继续按 [快速入门](quick-start.md#first-run) 切换免密钥接口或配置 BYOK 即可。

## 5. 按需准备本地引擎（PDF 版面引擎 / 本机 OCR）

两项本机引擎各自独立，普通可选中文字的 PDF 在划词翻译、大纲翻译、简阅模式和 AI 提问时**均无需安装**。

| 你的需求 | 是否需要额外引擎 |
| --- | --- |
| 普通文字型 PDF：划词翻译、大纲翻译、AI 提问、文献解析 | 不需要 |
| 简阅模式 | 不需要（依赖 Zotero 阅读器自身正文提取；扫描件不保证可用） |
| 扫描版 PDF 识别文字 | 需要配置 OCR（可选本机 OCR 或免安装的第三方云 OCR） |
| 保留原排版的 PDF 对照翻译 | 需要 **PDF 版面解析引擎** + 翻译渠道（扫描页保留原文，OCR 与版面引擎互不替代） |

### 方式一：在线自动准备（网络顺畅时）

打开工作台左下角齿轮进入 **设置 → 外置依赖配置**：
- **PDF 版面解析引擎**：在 **版面解析引擎** 分类点击 **准备 PDF 翻译引擎**。
- **本机 OCR**：在 **OCR配置** 分类选择本机 OCR（国内可先切换模型下载源为魔搭 ModelScope 或 HF-Mirror），点击 **启用本机 OCR**；中断后可点 **继续准备**。

等待界面明确显示 **已就绪** 即可使用。

### 方式二：Windows x64 离线包导入（国内或受限网络推荐）

1. 打开 **设置 → 外置依赖配置 → 版面解析引擎**，点击 **导入离线包**，选择套装中的 `jadense-pdf-engine-*.zip`，等待显示 **PDF 翻译引擎已就绪**。
2. 切到 **设置 → 外置依赖配置 → OCR配置**，在 **本机 OCR** 下点击 **导入离线包**，选择 `jadense-ocr-engine-*.zip`，等待校验通过显示 **已就绪**。

> 无需预装 Python，通常不需要管理员权限。选文公式增强所用的额外 `CodeFormulaV2` 模型仍会在首次启用时联网下载。若导入失败，保留报错并查看 [离线套装环境排查](usage-guide.md#windows-x64-zip-离线安装)、[PDF 引擎指南](pdf-engine.md) 或 [本机 OCR 指南](local-ocr.md)。

## 6. 更新、停用与卸载

### 更新插件

- **检查更新**：在工作台 **帮助 → 检查更新** 可查看新版本要点及百度网盘、夸克网盘、GitHub 下载入口；Zotero 插件管理器齿轮菜单也支持检查更新。
- **覆盖升级（相同插件 ID `jadense-in-zotero@jadense.cn`）**：下载新版 `.xpi`，按上文「从文件安装插件…」覆盖安装并重启，已有 BYOK 密钥、本地引擎、笔记与翻译历史自动保留，首次升至 `v0.7.0` 会导入旧版对话至本地数据库。
- **极早期版本（如 `0.3.2`，插件 ID `jadense-in-zotero@jadense.com`）**：请**先禁用或移除旧插件，再安装新版 `.xpi`**，切勿同时启用两者（详见 [README 升级说明](../README.zh-CN.md#upgrade)）。

### 停用与卸载

先停止正在执行的任务，再进入 **工具 → 插件** 找到 **Jadense in Zotero**：
- 临时不用：选择 **禁用**。
- 移除插件：选择 **移除** 并按提示重启。

移除插件不会自动清空本机历史、设置与引擎文件，也**切勿**为卸载插件去删除 Zotero 资料库或整个 profile 目录。如需单独清理 OCR 依赖，参见 [本机 OCR 删除与重装](local-ocr.md#repair)。

## 7. 安装常见问题速查

| 现象 | 排查步骤 |
| --- | --- |
| 双击 `.xpi` 无法打开或被解压软件接管 | 不要双击，回到 Zotero **工具 → 插件 → 齿轮 → 从文件安装插件…** 选择该文件 |
| 提示插件不兼容 | 检查 Zotero 版本是否在 `8.0–10.0.*`，并确认选中的是 `.xpi` 而非 ZIP |
| 重启后没有 `Jadense` 菜单 | 在插件管理器确认插件已启用，彻底退出 Zotero 后重新启动 |
| 选中的文件无法安装 | 检查是否误选了 `Source code (zip)`、最外层离线 ZIP 或内部引擎 ZIP |
| 装好了但点击翻译报错 | 默认翻译方式为 `AI 生成`；按 [快速入门](quick-start.md#first-run) 切为免密钥 `翻译接口` 或配置 BYOK |
| 引擎下载失败或报权限/策略拦截 | Windows x64 改用同版本离线包导入；脚本/写入受阻见 [离线安装环境排查](usage-guide.md#windows-x64-zip-离线安装) |

仍无法解决时，可在 **工具 → Jadense → 导出错误诊断** 导出日志（提交 Issue 前删去个人密钥与私密论文内容）。
