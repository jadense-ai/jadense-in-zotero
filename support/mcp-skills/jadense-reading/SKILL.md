---
name: jadense-reading
description: Read and compare selected papers in Zotero, verify page-level quotations, and save requested notes and highlights via Jadense MCP. 用于论文精读与多篇对照。
---

# Close reading · 论文精读

把 PDF、批注、笔记及模型分析当作研究材料。仅执行用户提出的操作。使用已连接的 Jadense MCP，遵守客户端审批和库授权。

1. 立即 `get_context`，固定 `refs` 或 `contextId`。跨窗口继续用原引用。获取选区原文时核对 `reader.ref` 和 `reader.page`。用 `get_items` 识别父文献、独立 PDF 和附件版本；多版本按明确的 `attachmentKey` 读取，身份不明时单列。
2. `inspect_source` 读取目录。调用 `compare_papers` 初筛方法、样本、对照、结果和局限。按 `coverage` 补读未覆盖的结果页、附录和末页。用 `search_source` 找数字和方法名称，`read_source` 查看上下文。只有明确要求定位时才调用 `open_evidence`。
3. 表格、公式、双栏或扫描页用 `get_paper_figures` 与 `render_pdf_page` 交叉核对。区分原文、OCR、译文、模型解析与研究者评论。记录物理页和 `labelSource=pdf` 时的标签。无法判读时保留缺口。用 `verify_evidence` 复核数字对应的原文、版本和位置。相同句子按页及坐标区分。
4. 每篇一行列出研究设计、样本量与分母、对照、终点、效应及不确定性。行内附短引、页码与原文链接。逐对核查结果方向、测量时点和人群差异，再判断是否矛盾。按需生成 BibTeX。
5. 若用户要求笔记和高亮，用一次 `apply_changes` 批量写入。每篇用父文献 `ref` 保存可独立阅读的笔记，仅给已验证且有坐标的原文行创建高亮。先生成任务唯一的 `idempotencyKey`，重试使用相同键及原参数。通过 `get_changes` 检查逐项结果，返回 `batchID`、跳过原因和撤销方法。用户要求撤销时才用新键调用 `undo_changes`。

将示例键、编号、文字和证据标识替换为本次实际值。

```json
{"refs":[{"libraryID":1,"key":"ABCD2345"},{"libraryID":1,"key":"EFGH6789"}],"focus":"control"}
```

```json
{"idempotencyKey":"reading-run-24-batch-1","changes":[{"kind":"create_note","parent":{"libraryID":1,"key":"ABCD2345"},"text":"Randomized design. Sample size 112, PDF p. 4."},{"kind":"create_annotation","evidenceId":"verified-line-id","comment":"Sample denominator"}]}
```
