/** 文献规范化与精确合并：来源标识不依赖标题，开放状态与文件可用性独立。 */
import type { Paper } from './model'
import type { SourceID } from './sources'
import { sourceInfo } from './sources'
export type PaperOrigin = { source: SourceID; id: string; url: string }
export type FullText = { url: string; kind: 'pdf' | 'html'; source: SourceID }
export type PaperType = 'journalArticle' | 'conferencePaper' | 'preprint' | 'report' | 'thesis' | 'book' | 'bookSection' | 'document'
export const normalizeDOI = (doi: string) => doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,'').toLowerCase()
/** 外部地址仅允许公开 HTTPS；防止特权宿主访问本机/局域网及带凭据地址。 */
export function publicURL(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    const u = new URL(value), h = u.hostname.toLowerCase()
    if (u.protocol !== 'https:' || u.username || u.password || u.port && u.port !== '443' || !h.includes('.') || h.includes(':') || /^[\d.]+$/.test(h) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(h)) return ''
    return u.href
  } catch { return '' }
}
export const origins = (p: Paper): PaperOrigin[] => p.origins?.length ? p.origins : [{source:'arxiv',id:p.id,url:p.url}]
export function identities(p: Paper) {
  return [...origins(p).map(o=>`${o.source}:${o.source==='arxiv'?o.id.replace(/v\d+$/,''):o.id}`),...(p.doi?[`doi:${normalizeDOI(p.doi)}`]:[]),...(p.pmid?[`pmid:${p.pmid}`]:[])]
}
export const paperIdentity = (p: Paper) => identities(p)[0]
export const sourceLabel = (p: Paper) => [...new Set(origins(p).map(o=>sourceInfo(o.source)?.name ?? o.source))].join(' · ')
export function fullTexts(p: Paper): FullText[] {
  const entries = p.fullTexts ?? (p.pdf ? [{url:p.pdf,kind:'pdf' as const,source:origins(p)[0].source}] : [])
  return entries.filter(e=>publicURL(e.url))
}
export function mergePaper(target: Paper, incoming: Paper) {
  target.origins = [...new Map([...origins(target),...origins(incoming)].map(o=>[`${o.source}:${o.id}`,o])).values()]
  target.fullTexts = [...new Map([...fullTexts(target),...fullTexts(incoming)].map(f=>[f.url,f])).values()]
  if (!target.abstract) target.abstract=incoming.abstract
  if (!target.doi) target.doi=incoming.doi
  if (!target.pmid) target.pmid=incoming.pmid
  if (!target.authors.length) target.authors=incoming.authors
  if (!target.journal) target.journal=incoming.journal
  if (incoming.oa==='open') target.oa='open'
  if (!target.pdf) target.pdf=target.fullTexts.find(f=>f.kind==='pdf')?.url ?? ''
}
/** 不以空摘要、未知 OA 或缺少 PDF 丢弃记录。 */
export function normalizePaper(raw: Paper): Paper {
  const str=(v: unknown)=>typeof v==='string'?v:''
  const p: Paper={id:raw.id,version:str(raw.version)||raw.id,title:str(raw.title),authors:Array.isArray(raw.authors)?raw.authors.filter(v=>typeof v==='string'):[],abstract:str(raw.abstract),published:str(raw.published),updated:str(raw.updated),journal:str(raw.journal),doi:normalizeDOI(str(raw.doi)),url:publicURL(raw.url),pdf:publicURL(raw.pdf)}
  p.origins=Array.isArray(raw.origins)?raw.origins.filter(o=>o&&typeof o.source==='string'&&typeof o.id==='string').map(o=>({source:o.source,id:o.id,url:publicURL(o.url)})):origins(p)
  p.fullTexts=Array.isArray(raw.fullTexts)?raw.fullTexts.filter(f=>f&&(f.kind==='pdf'||f.kind==='html')&&typeof f.source==='string'&&publicURL(f.url)).map(f=>({url:publicURL(f.url),kind:f.kind,source:f.source})):fullTexts(p)
  p.itemType=['journalArticle','conferencePaper','preprint','report','thesis','book','bookSection','document'].includes(raw.itemType??'')?raw.itemType:'preprint'
  p.oa=raw.oa==='open'||raw.oa==='closed'?raw.oa:raw.origins?'unknown':'open'
  p.dateKind=raw.dateKind==='indexed'||raw.dateKind==='submitted'?raw.dateKind:raw.origins?'published':'submitted'
  p.datePrecision=['year','month','day','time'].includes(raw.datePrecision??'')?raw.datePrecision:(p.published.length>10?'time':p.published.length===10?'day':p.published.length===7?'month':'year')
  p.pmid=str(raw.pmid)
  return p
}
