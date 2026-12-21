/** 选文可选增强边界：原文与范围由 Reader 同步捕获，失败只影响 OCR，不阻断引用或翻译。 */
import { readSelectionOCR, type OCRSelectionRegion } from './local-ocr'
import { readEngineSelection } from './cloud-ocr'
import type { ZoteroLike } from './runtime'
import { checkCancelled } from './pdf-document'
import { uiText } from './ui-preferences'

export async function enhanceSelection<T extends { itemID: number; text?: string }>(host: ZoteroLike, selection: T,
  regions: OCRSelectionRegion[] | undefined, signal: AbortSignal, progress: (text: string) => void,
  warning: (text: string) => void): Promise<T> {
  if (!readSelectionOCR(host)) return selection
  checkCancelled(signal)
  if (!regions?.length) {
    warning(uiText('selection-ocr.selection-coordinates-could-not-be-verified-using'))
    return selection
  }
  try {
    progress(uiText('selection-ocr.extracting-selected-text-and-formulas-with-ocr'))
    const text = await readEngineSelection(host, selection.itemID, regions, signal, progress)
    checkCancelled(signal)
    return { ...selection, text }
  } catch {
    checkCancelled(signal)
    warning(uiText('selection-ocr.selection-ocr-did-not-complete-using-the'))
    return selection
  }
}
