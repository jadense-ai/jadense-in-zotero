import { hasHan } from '../chinese'
import { parseDOI } from '../identifiers'
import type { MetadataCandidate } from '../model'
import { list, record, text } from './records'
import type { SourceResult } from './scheduler'

export function doajArticleSearchURL(title: string) {
  const phrase = title.replace(/[\\"]/gu, character => '\\' + character)
  return 'https://doaj.org/api/v4/search/articles/' + encodeURIComponent(`bibjson.title:"${phrase}"`) + '?pageSize=5&page=1'
}

function candidate(raw: unknown, retrievedAt: number): MetadataCandidate | undefined {
  const row = record(raw), bibliographic = record(row.bibjson), journal = record(bibliographic.journal)
  const recordID = text(row.id)
  const title = text(bibliographic.title)
  if (!/^[\da-f]{32}$/iu.test(recordID) || !title || !hasHan(title)) return
  const identifiers = list(bibliographic.identifier).map(record)
  const doi = parseDOI(text(identifiers.find(identifier => text(identifier.type).toLowerCase() === 'doi')?.id))
  const year = text(bibliographic.year)
  const month = text(bibliographic.month)
  const date = /^\d{4}$/u.test(year) ? year + (/^(?:0?[1-9]|1[0-2])$/u.test(month) ? `-${month.padStart(2, '0')}` : '') : undefined
  const publication = text(journal.title)
  const firstPage = text(bibliographic.start_page), lastPage = text(bibliographic.end_page)
  const firstName = text(record(list(bibliographic.author)[0]).name)
  const firstAuthor = /[\d,，、;；]/u.test(firstName) ? '' : firstName
  const authors = list(bibliographic.author).map(value => text(record(value).name))
    .filter(name => name.length <= 300 && /\p{L}/u.test(name) && !/[\d,，、;；\p{Cc}\p{Cf}]/u.test(name))
    .map(literal => ({ literal }))
  const languages = list(journal.language).map(value => text(value).toLowerCase()).filter(Boolean)
  const provider = 'doaj'
  return {
    id: `${provider}:${recordID}`, provider, recordID, title, firstAuthor, itemType: 'journalArticle', year: date ? year : '',
    ...(authors.length && { authors }),
    doi: doi.kind === 'long' ? doi.value : undefined, publication: publication || undefined,
    origins: [{ provider, recordID }], retrievedAt,
    datePrecision: date?.length === 4 ? 'year' : date ? 'month' : undefined,
    fields: {
      DOI: doi.kind === 'long' ? doi.value : undefined, date,
      publicationTitle: publication, volume: text(journal.volume), issue: text(journal.number),
      pages: firstPage && lastPage && firstPage !== lastPage ? `${firstPage}-${lastPage}` : firstPage || lastPage,
      language: languages.length && languages.every(language => language === 'zh' || language === 'zho' || language === 'chi') ? 'zh' : undefined,
    },
  }
}

export function readDOAJArticles(value: unknown, checkedAt: number, code: number): SourceResult {
  const { results } = record(value)
  if (!Array.isArray(results)) return { status: 'invalid-response', checkedAt, code }
  const candidates = results.slice(0, 5).flatMap(row => {
    const value = candidate(row, checkedAt)
    return value ? [value] : []
  })
  return { status: candidates.length ? 'found' : 'not-found', checkedAt, code, candidates }
}
