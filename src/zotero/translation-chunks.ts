import { settingsPrefs } from "./settings-store"
/** 连续全文容量切片：版面块只提供来源映射，不决定请求数；公式占位符不可拆。 */
import type { PdfTextDocument, PdfParagraph } from './pdf-document'
import type { TranslationPage } from './document-store'
import type { ZoteroLike } from './runtime'
import { translationModelBudget, textTokenCost } from './model-budget'

export const OCR_EXTRACTION_VERSION = 6
export const TRANSLATION_CAPACITY_PREF = 'extensions.jadenseInZotero.translationCapacity'
export const DEFAULT_TRANSLATION_CONTEXT_WINDOW = 131072
export const FORMULA_MARKER = /⟦F\d+⟧/gu
export const tokenCost = textTokenCost

export function translationCapacity(host: ZoteroLike) {
  let local: { contextWindow?: number } = {}
  try { local = JSON.parse(String(settingsPrefs(host)?.get(TRANSLATION_CAPACITY_PREF, true) ?? '{}')) ?? {} } catch { /* 可选容量降级。 */ }
  return translationModelBudget(host, local.contextWindow)
}

/** 优先采用容量最后 20% 中的句界/空白；没有边界则按 Unicode 字符切开。 */
export function capacitySlices(text: string, limit: number, measure: (text: string) => number): Array<{ text: string; start: number; end: number }> {
  const atom = /!\[[^\]\n]*\]\(jdx-asset:image-\d+\)|⟦F\d+⟧/uy
  const result = []
  let start = 0
  while (start < text.length) {
    let end = start, cost = 0, boundary = start
    let oversizedImageEnd = start
    while (end < text.length) {
      const code = text.codePointAt(end)!
      let length = code > 0xffff ? 2 : 1
      if (code === 0x21 || code === 0x27e6) {
        atom.lastIndex = end
        const match = atom.exec(text)
        if (match) length = match[0].length
      }
      const unit = text.slice(end, end + length), weight = measure(unit)
      if (end === start && unit.startsWith('![')) oversizedImageEnd = end + length
      if (!(cost + weight <= limit)) break
      cost += weight; end += length
      if (cost >= limit * .8 && /[\s。！？.!?]/u.test(unit)) boundary = end
    }
    if (end === start && oversizedImageEnd > start) end = oversizedImageEnd // 图片引用不发送给 Provider，始终作为完整原子保留。
    if (end === start) throw new Error('Translation capacity cannot fit one source unit')
    const stop = end === text.length ? end : boundary > start ? boundary : end
    result.push({ text: text.slice(start, stop), start, end: stop })
    start = stop
  }
  return result
}

/** 每片保留覆盖的所有原文区间与页坐标；显示段落留在 Markdown 内部。 */
export function chunkTranslationDocument(document: PdfTextDocument & { markdown?: string }, limit: number, measure = tokenCost): TranslationPage[] {
  const originals: Array<{ paragraph: PdfParagraph; start: number; end: number }> = []
  let text = ''
  for (const page of document.pages) for (const paragraph of page.paragraphs) {
    if (!paragraph.text) continue
    if (text) text += '\n\n'
    const start = text.length; text += paragraph.text
    originals.push({ paragraph, start, end: text.length })
  }
  const pages: TranslationPage[] = document.pages.map(page => ({ ...page, lines: [], paragraphs: [], pieces: [], translations: {} }))
  // 独立提取成果以保存的 Markdown 为正文权威；块数据只提供原文位置。
  let firstSource = 0
  for (const [index, slice] of capacitySlices(document.markdown ?? text, limit, measure).entries()) {
    // 分片和来源均按字符区间递增，只扫描当前相交段落。
    while (firstSource < originals.length && originals[firstSource].end <= slice.start) firstSource++
    const sources: typeof originals = []
    for (let source = firstSource; source < originals.length && originals[source].start < slice.end; source++) sources.push(originals[source])
    const first = sources[0]?.paragraph ?? originals.at(-1)?.paragraph
    if (!first) continue
    const byPage = new Map<number, NonNullable<PdfParagraph['locations']>[number]>()
    for (const location of sources.flatMap(row => row.paragraph.locations?.length ? row.paragraph.locations : [{ pageIndex: row.paragraph.pageIndex, pageLabel: String(row.paragraph.pageIndex + 1), rects: row.paragraph.rects }])) {
      const previous = byPage.get(location.pageIndex)
      if (previous) previous.rects.push(...location.rects)
      else byPage.set(location.pageIndex, { pageIndex: location.pageIndex, pageLabel: String(location.pageIndex + 1), rects: [...location.rects] })
    }
    const locations = [...byPage.values()]
    const formulas = Object.assign({}, ...sources.map(row => row.paragraph.formulas ?? {})) as Record<string, string>
    const id = `chunk-${index}`
    const paragraph: PdfParagraph = { id, text: slice.text, pageIndex: first.pageIndex, pageLabel: String(first.pageIndex + 1), rects: first.rects,
      lineIDs: sources.map(row => row.paragraph.id), locations, sourceRange: { start: slice.start, end: slice.end }, formulas }
    const page = pages[first.pageIndex]
    page.paragraphs.push(paragraph); page.pieces.push({ id, paragraphID: id, text: slice.text })
  }
  return pages
}

export function hasTranslatableText(text: string) { return /\p{L}/u.test(text.replace(FORMULA_MARKER, '').replace(/!\[[^\]\n]*\]\(jdx-asset:image-\d+\)/gu, '')) }

/** 公式缺失不会被当成完成；保持草稿供查看，用户继续时重试此片。 */
export function formulasPreserved(source: string, translated: string) {
  const markers = /⟦F\d+⟧|!\[[^\]\n]*\]\([^\s)]+\)/gu
  const identity = (text: string) => (text.match(markers) ?? []).map(marker => marker.startsWith('![') ? marker.slice(marker.lastIndexOf('](') + 2, -1) : marker)
  const expected = identity(source), actual = identity(translated)
  return expected.length === actual.length && expected.every((marker, i) => marker === actual[i])
}
