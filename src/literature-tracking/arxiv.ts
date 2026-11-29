/** arXiv Atom 适配：固定 HTTPS、无凭证、提交日期查询与串行分页；论文只作为数据。 */
import type { Paper } from './model'
import { uiText as t } from '@/zotero/ui-preferences'
const stamp = (value: string) => new Date(value).toISOString().replace(/[-:T]/g, '').slice(0, 12)
const quote = (value: string) => `"${value.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`
export function query(keywords: string[], from: string, to: string) {
  return `(${keywords.map(word => `(ti:${quote(word)} OR abs:${quote(word)})`).join(' OR ')}) AND submittedDate:[${stamp(from)} TO ${stamp(to)}]`
}
export function parseFeed(xml: string, parser: DOMParser) {
  const doc = parser.parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error(t('arXiv 返回内容无法解析', 'Invalid arXiv response'))
  const text = (node: Element | Document, name: string) => node.getElementsByTagNameNS('*', name)[0]?.textContent?.trim().replace(/\s+/g, ' ') ?? ''
  const papers: Paper[] = []
  for (const node of Array.from(doc.getElementsByTagNameNS('*', 'entry'))) {
    const full = text(node, 'id').match(/arxiv\.org\/abs\/(.+)$/)?.[1]
    if (!full || !/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i.test(full)) continue
    const id = full.replace(/v\d+$/, '')
    papers.push({ id, version: full, title: text(node,'title'), authors: Array.from(node.getElementsByTagNameNS('*','author')).map(author => text(author,'name')), abstract: text(node,'summary'), published: text(node,'published'), updated: text(node,'updated'), journal: text(node,'journal_ref'), doi: text(node,'doi'), url: `https://arxiv.org/abs/${full}`, pdf: `https://arxiv.org/pdf/${full}` })
  }
  // arXiv 也可能用合法 Atom 表达错误，不能把它伪装成零结果。
  if (doc.getElementsByTagNameNS('*','entry').length && !papers.length && /api\/errors/.test(xml)) throw new Error(t('arXiv 查询失败', 'arXiv query failed'))
  return { total: Number(text(doc,'totalResults')) || papers.length, papers }
}
export function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new Error(t('已停止', 'Stopped'))) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
    signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort()
  })
}
export async function searchArxiv(input: { keywords: string[]; from: string; to: string; limit: number; signal: AbortSignal; fetcher: typeof fetch; parser: DOMParser; onPage(papers: Paper[], total: number): Promise<void> }) {
  const seen = new Set<string>(); let offset = 0, total = Infinity
  while (seen.size < input.limit && offset < total) {
    input.signal.throwIfAborted()
    if (offset) await delay(3100, input.signal)
    const size = Math.min(100, input.limit - seen.size)
    const params = new URLSearchParams({ search_query: query(input.keywords, input.from, input.to), start: String(offset), max_results: String(size), sortBy: 'submittedDate', sortOrder: 'descending' })
    const controller = new AbortController(), abort = () => controller.abort()
    input.signal.addEventListener('abort', abort, { once: true }); const timer = setTimeout(abort, 30000)
    try {
      const response = await input.fetcher(`https://export.arxiv.org/api/query?${params}`, { signal: controller.signal, credentials: 'omit', redirect: 'error' })
      if (!response.ok) throw new Error(`arXiv HTTP ${response.status}`)
      const page = parseFeed(await response.text(), input.parser); total = page.total
      const fresh = page.papers.filter(paper => { if (seen.has(paper.id)) return false; seen.add(paper.id); return true })
      await input.onPage(fresh, total); offset += page.papers.length
      if (!page.papers.length) break
    } finally { clearTimeout(timer); input.signal.removeEventListener('abort', abort) }
  }
}
