import { settingsPrefs } from "./settings-store"
/** 全文提取策略：传统文字层默认可用，OCR 只由设置启用，失败不阻断传统提取。 */
import type { ZoteroLike } from './runtime'
import { checkCancelled, readTextDocument, type DocumentHost } from './pdf-document'
import { readEngineDocument } from './cloud-ocr'
import { CloudOCRError } from './cloud-ocr-client'
import { uiText } from './ui-preferences'

export const DOCUMENT_OCR_PREF = 'extensions.jadenseInZotero.documentOCR'
export const MARKDOWN_OCR_PREF = 'extensions.jadenseInZotero.markdownOCR'
export const ANALYSIS_OCR_PREF = 'extensions.jadenseInZotero.analysisOCR'
/** 旧总开关仅作未配置用途的兼容默认值；新设置互不覆盖，也不在读取时写偏好。 */
function scopedOCREnabled(host: ZoteroLike, key: string) {
  const value = settingsPrefs(host)?.get(key, true)
  return typeof value === 'boolean' ? value : settingsPrefs(host)?.get(DOCUMENT_OCR_PREF, true) === true
}
export function documentOCREnabled(host: ZoteroLike) { return scopedOCREnabled(host, MARKDOWN_OCR_PREF) }
export function analysisOCREnabled(host: ZoteroLike) { return scopedOCREnabled(host, ANALYSIS_OCR_PREF) }

/** 参考文献与定位解析属于同一用途，Markdown 保持独立；显式单次选择仍优先。 */
export function extractionOCREnabled(host: ZoteroLike, kind: 'extraction' | 'references', override?: boolean) {
  return override ?? (kind === 'references' ? analysisOCREnabled(host) : documentOCREnabled(host))
}

export async function readDocument(host: ZoteroLike, itemID: number, signal: AbortSignal, progress: (text: string) => void = () => {}, useOCR = documentOCREnabled(host)) {
  let warning = ''
  if (useOCR) {
    try {
      return await readEngineDocument(host, itemID, signal, progress)
    } catch (error) {
      checkCancelled(signal)
      warning = uiText('OCR 增强不可用，已使用传统文字层提取。可前往 OCR 配置重新检查。', 'OCR enhancement is unavailable; extracted the text layer instead. Check OCR configuration.')
      if (error instanceof CloudOCRError) warning += ` (${error.code})`
      progress(warning)
    }
  }
  const document = await readTextDocument(host as unknown as DocumentHost, itemID, signal, (page, total) => progress(uiText(`正在提取文字：${page.pageIndex + 1} / ${total} 页`, `Extracting text: ${page.pageIndex + 1} / ${total} pages`)))
  for (const page of document.pages) if (!page.paragraphs.some(paragraph => paragraph.text.trim())) {
    page.warning = [page.warning, uiText('此页没有可读文字层，扫描内容需要 OCR。', 'This page has no readable text layer; scanned content needs OCR.')].filter(Boolean).join('\n')
  }
  if (warning && document.pages[0]) document.pages[0].warning = [document.pages[0].warning, warning].filter(Boolean).join('\n')
  return document
}
