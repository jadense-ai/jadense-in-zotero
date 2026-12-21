/** 上传结果的界面摘要；原始结果字段保持稳定，不产生新的上传请求。 */
import { getUiLocale, uiText } from "./ui-preferences"

function formatCountLine(zh: string, en: string, value: number) {
  return `${uiText(zh, en)}${uiText('sync-result.symbol')}${new Intl.NumberFormat(getUiLocale()).format(value)}`
}

function collectFailureLines(items: unknown): string[] {
  if (!Array.isArray(items)) return []
  return items.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return []
    const item = raw as { title?: string; metadataStatus?: string; metadataError?: string; pdf?: { status?: string; error?: string } }
    const title = item.title || uiText('classification-ui.paper')
    if (item.pdf?.status === "failed" && item.pdf.error) {
      return [`${title}${uiText('sync-result.symbol')}${item.pdf.error}`]
    }
    if (item.metadataStatus === "failed" && item.metadataError) {
      return [`${title}${uiText('sync-result.symbol')}${item.metadataError}`]
    }
    return []
  }).slice(0, 3)
}

export function formatJadenseSyncResult(result: unknown) {
  if (!result || typeof result !== "object") return String(result ?? uiText('source-picker.done'))
  const record = result as Record<string, unknown>

  if (typeof record.collectionName === "string") {
    return [
      `${uiText('sync-result.collection')}${record.collectionName}`,
      ...([
        ["totalCount", "条目总数", "Total items"],
        ["importedCount", "元数据已导入", "Metadata imported"],
        ["skippedCount", "元数据已跳过", "Metadata skipped"],
        ["failedCount", "元数据失败", "Metadata failed"],
        ["pdfUploadedCount", "PDF 已上传", "PDFs uploaded"],
        ["pdfSkippedCount", "PDF 已跳过", "PDFs skipped"],
        ["pdfFailedCount", "PDF 失败", "PDFs failed"],
      ] as const).map(([key, zh, en]) => formatCountLine(zh, en, Number(record[key] ?? 0))),
      ...(Number(record.pdfAssociationPendingCount) > 0 ? [uiText('sync-result.pdfs-saved-awaiting-association-upload-again-to', { pdfAssociationPendingCount: record.pdfAssociationPendingCount })] : []),
      ...collectFailureLines(record.items),
    ].join("\n")
  }

  if (
    typeof record.importedCount === "number"
    || typeof record.skippedCount === "number"
    || typeof record.failedCount === "number"
  ) {
    const importedCount = Number(record.importedCount ?? 0)
    const skippedCount = Number(record.skippedCount ?? 0)
    const failedCount = Number(record.failedCount ?? 0)
    const totalCount = typeof record.totalCount === "number"
      ? record.totalCount
      : Array.isArray(record.items)
        ? record.items.length
        : importedCount + skippedCount + failedCount
    const hasPdfCounts = typeof record.pdfUploadedCount === "number"
      || typeof record.pdfSkippedCount === "number"
      || typeof record.pdfFailedCount === "number"
    return [
      formatCountLine("条目总数", "Total items", totalCount),
      formatCountLine("元数据已导入", "Metadata imported", importedCount),
      formatCountLine("元数据已跳过", "Metadata skipped", skippedCount),
      formatCountLine("元数据失败", "Metadata failed", failedCount),
      ...(hasPdfCounts
        ? [
          formatCountLine("PDF 已上传", "PDFs uploaded", Number(record.pdfUploadedCount ?? 0)),
          formatCountLine("PDF 已跳过", "PDFs skipped", Number(record.pdfSkippedCount ?? 0)),
          formatCountLine("PDF 失败", "PDFs failed", Number(record.pdfFailedCount ?? 0)),
        ]
        : []),
      ...(Number(record.pdfAssociationPendingCount) > 0
        ? [uiText('sync-result.pdfs-saved-awaiting-association-upload-again-to', { pdfAssociationPendingCount: record.pdfAssociationPendingCount })]
        : []),
      ...collectFailureLines(record.items),
    ].join("\n")
  }

  return JSON.stringify(result, null, 2)
}
