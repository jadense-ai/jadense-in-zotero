import { parseDOI } from './identifiers'
import { chineseMatchKey } from './chinese'
import { publicationYear } from './matching'
import type { ItemRef, ItemSnapshot } from './model'

export type PDFPageEvidence = { title?: string; author?: string; lines: { text: string; fontSize?: number }[] }
export type PDFEvidence = {
  fileName: string
  title: string
  titleSource: 'metadata' | 'first-page' | 'filename'
  firstPageTitle?: string
  firstAuthor: string
  year: string
  dois: string[]
}
export type AttachmentMatchEvidence = 'doi' | 'title' | 'filename' | 'similar-title'
export type AttachmentMatch = {
  ref: ItemRef
  title: string
  doi: string
  editable: boolean
  evidence: AttachmentMatchEvidence[]
  conflict: boolean
}

const tidy = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim()
const filenameTitle = (name: string) => tidy(name.replace(/\.pdf$/i, '').replace(/_/g, ' '))
export const attachmentTitleKey = (value: string) => chineseMatchKey(value)
  .replace(/(?<!\d)\p{P}|\p{P}(?!\d)/gu, ' ').replace(/\s+/gu, ' ').trim()
export function attachmentDOI(value: string) {
  const doi = parseDOI(value)
  return doi.kind === 'long' || doi.kind === 'short' ? doi.canonical : ''
}

function citationDOI(value: string) {
  // Punctuation at the end of PDF text follows citation semantics, unlike stored item fields.
  let candidate = value.replace(/[.,;:，。；：]+$/u, '')
  while (candidate.endsWith(')') && candidate.split(')').length > candidate.split('(').length) {
    candidate = candidate.slice(0, -1)
  }
  const doi = parseDOI(candidate)
  return doi.kind === 'long' || doi.kind === 'short' ? doi.value : ''
}

function plausibleTitle(value: string) {
  return value.length >= 5 && value.length <= 350 && /\p{L}/u.test(value)
    && !/^(?:untitled|无标题|bibliographic record|full text|open access|abstract|摘要|关键词|doi\b|(?:microsoft )?(?:word|office)\b|https?:|[^\s]+\.pdf$)/iu.test(value)
}

function firstPageTitle(lines: PDFPageEvidence['lines']) {
  const top = lines.slice(0, 24)
  const sizes = top.flatMap(line => line.fontSize && line.fontSize > 0 ? [line.fontSize] : []).sort((a, b) => a - b)
  if (sizes.length < 2) return
  // Avoid mistaking a paragraph for a title and offering its contents as a public search term.
  const baseline = sizes[Math.floor((sizes.length - 1) / 2)]
  const heading = top.filter(line => line.fontSize && line.fontSize >= Math.max(baseline + 2, baseline * 1.18)
    && plausibleTitle(tidy(line.text)) && !/^(?:doi|published|available online|volume|journal of|©)\b/iu.test(line.text))
  const first = heading.reduce<(typeof heading)[number] | undefined>((best, line) => !best || line.fontSize! > best.fontSize! ? line : best, undefined)
  if (!first) return
  const start = lines.indexOf(first)
  const title = [tidy(first.text)]
  for (const line of lines.slice(start + 1, start + 3)) {
    if (!heading.includes(line) || Math.abs(line.fontSize! - first.fontSize!) > 1) break
    title.push(tidy(line.text))
  }
  return title.join(' ').slice(0, 350)
}

export function derivePDFEvidence(fileName: string, page: PDFPageEvidence): PDFEvidence {
  const header = page.lines.slice(0, 40).map(line => line.text).join('\n')
  // A footer or reference on the first page can still cite another DOI. Retain competing DOI evidence.
  const values = [...header.matchAll(/(?:https?:\/\/(?:dx\.)?doi\.org\/[^\s<>"’”\]]+|10\.\d{4,}(?:\.\d+)*\/[^\s<>"’”\]]+|\b10\/[a-z0-9]+\b)/giu)]
    .map(match => citationDOI(match[0])).filter(Boolean)
  const dois = [...new Map(values.map(doi => [attachmentDOI(doi), doi])).values()]
  const metadataTitle = tidy(page.title ?? '')
  const metadataName = filenameTitle(fileName)
  const abstract = page.lines.findIndex(line => /^(?:abstract\b|摘要)(?:\s|[:：]|$)/iu.test(line.text.trim()))
  const pageTitle = firstPageTitle(abstract > 0 ? page.lines.slice(0, abstract) : page.lines)
  const useMetadata = plausibleTitle(metadataTitle) && attachmentTitleKey(metadataTitle) !== attachmentTitleKey(metadataName)
  const author = tidy((page.author ?? '').split(/[;；、，]/u)[0])
  const firstAuthor = author.includes(',') ? author.split(',')[0].trim() : /\s/u.test(author) && !/\p{Script=Han}/u.test(author) ? author.split(' ').at(-1)! : author
  const year = publicationYear(header.match(/(?:published|publication|copyright|发表|出版|©)[^\n\d]{0,30}((?:19|20)\d{2})/iu)?.[1] ?? '')
  return {
    fileName, title: useMetadata ? metadataTitle : pageTitle || metadataName,
    titleSource: useMetadata ? 'metadata' : pageTitle ? 'first-page' : 'filename',
    firstPageTitle: pageTitle, firstAuthor, year, dois,
  }
}

function similarity(left: string, right: string) {
  if (Math.min(left.length, right.length) < 8) return 0
  const pairs = (value: string) => new Set(Array.from(value, (_, index) => value.slice(index, index + 2)))
  const a = pairs(left), b = pairs(right)
  let common = 0
  for (const pair of a) if (b.has(pair)) common++
  return 2 * common / (a.size + b.size)
}

export function matchAttachment(evidence: PDFEvidence, items: readonly ItemSnapshot[]): AttachmentMatch[] {
  const title = attachmentTitleKey(evidence.title), name = attachmentTitleKey(filenameTitle(evidence.fileName))
  const dois = evidence.dois.map(attachmentDOI)
  return items.flatMap(item => {
    const localTitle = attachmentTitleKey(item.title)
    if (!localTitle) return []
    const doi = item.fields.DOI ?? ''
    const key = attachmentDOI(doi)
    const hits: AttachmentMatchEvidence[] = []
    if (key && dois.includes(key)) hits.push('doi')
    if (title && localTitle === title && evidence.titleSource !== 'filename') hits.push('title')
    if (name && localTitle === name) hits.push('filename')
    const approximate = Math.max(similarity(localTitle, title), similarity(localTitle, name))
    if (!hits.length && approximate >= 0.65) hits.push('similar-title')
    if (!hits.length) return []
    const conflict = (Boolean(key) && dois.length > 0 && (dois.length !== 1 || !dois.includes(key)))
      || (hits.includes('doi') && evidence.titleSource !== 'filename' && !hits.includes('title') && approximate < 0.65)
    const ref = { libraryID: item.libraryID, itemKey: item.itemKey, itemID: item.itemID }
    const score = (hits.includes('doi') ? 8 : 0) + (hits.includes('title') ? 4 : 0) + (hits.includes('filename') ? 2 : 0) + approximate
    return [{ match: { ref, title: item.title, doi, editable: item.editable, evidence: hits, conflict }, score }]
  }).sort((left, right) => Number(left.match.conflict) - Number(right.match.conflict) || right.score - left.score)
    .map(entry => entry.match)
}

export function attachmentLookupSnapshot(ref: ItemRef, evidence: PDFEvidence): ItemSnapshot {
  return {
    ...ref, itemType: '', editable: false, supportedFields: ['DOI'],
    title: evidence.title, firstAuthor: evidence.firstAuthor, year: evidence.year,
    fields: { DOI: evidence.dois.length === 1 ? evidence.dois[0] : '' }, extra: '',
  }
}
