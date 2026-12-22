# Zotero 入门指南

[返回 README](../README.zh-CN.md) · [安装指南](installation.md) · [快速入门](quick-start.md) · [完整图文手册](usage-guide.md) · [FAQ](faq.md)

## Zotero 是什么？

Zotero 是免费开源的桌面文献管理工具，用于收集题录信息（标题、作者、DOI 等）、保存 PDF 附件、管理笔记与批注，并在写作时插入引文与生成参考文献列表。基础操作可参考 [Zotero 官方入门](https://www.zotero.org/support/quick_start_guide)。

Jadense in Zotero 作为插件运行在 Zotero 桌面端内，直接基于你现有的 Zotero 资料库提供翻译、AI 问答、文献解析、图表解读与前沿追踪功能，不改变原有文献存储方式。

## 先认识三个核心概念

| 概念 | 含义 | 与插件功能的关系 |
| --- | --- | --- |
| **文献条目** | 论文的标题、作者、期刊、DOI 等元数据记录 | 用于关联论文上下文、核验参考文献与文献分类 |
| **PDF 附件** | 挂在条目下、本机可打开的 PDF 文件 | 翻译、解析与正文溯源需要本机可访问且可提取文字的 PDF |
| **分类与笔记** | 分类（文件夹）用于归类文献，笔记与批注用于沉淀阅读所得 | 同一条目可属于多个分类无需重复导入；插件解析可直接生成 Zotero 原生高亮批注 |

> 注意：条目里仅有标题和 DOI 并不代表本机已有 PDF 全文。使用插件精读前，先展开条目并双击打开 PDF，确认能正常阅读和选中文字。

## 从零开始 5 步走

1. 从 [Zotero 官网](https://www.zotero.org/download/)安装桌面端程序（v2.1.0 兼容 **Zotero 8.0–11.\***，请按[安装指南](installation.md)核对所下载版本的兼容范围）。
2. 将论文导入 Zotero：可通过官网浏览器扩展 **Zotero Connector** 从网页抓取、在 Zotero 中用魔术棒图标输入 DOI 添加，或直接拖入已有 PDF 文件。
3. 核对条目的标题、作者与 DOI，确认 PDF 正确挂在对应条目之下。
4. 新建一个课题分类放入相关文献，双击 PDF 打开阅读器。
5. 按 [安装指南](installation.md) 安装 `.xpi` 插件，再按 [快速入门](quick-start.md) 启用免密钥翻译或配置 BYOK，完成首次翻译与提问。

> **Zotero Connector 说明**：Connector 安装在浏览器里用于抓网页文献，Jadense 插件安装在 Zotero 桌面端里，两者各自独立，装没装 Connector 都不影响本插件运行。

## 延伸阅读

- [Zotero 官方文档](https://www.zotero.org/support/)：资料库管理、内置 PDF 阅读器、引文插件与同步。
- [安装指南](installation.md)与[快速入门](quick-start.md)：下载安装插件、选择接入方式并完成首次阅读。
- [完整图文手册](usage-guide.md)与[常见问题](faq.md)：深入使用各项高级功能及故障排查。
