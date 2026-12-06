import { parseDOI } from "../identifiers"
import { publicationYear } from "../matching"
import type { CandidateAuthor, CandidateProvider, DatePrecision, FieldValues, MetadataCandidate } from "../model"

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
export const text = (value: unknown) => typeof value === "string" ? value.trim() : ""
const first = (value: unknown) => text(Array.isArray(value) ? value[0] : value)
const dateParts = (value: unknown) => list(list(record(value)["date-parts"])[0])
const cleanTitle = (value: string) => value.replace(/<\/?(?:jats:)?(?:i|b|em|strong|sub|sup|italic|bold)\b[^>]*>/giu, "").trim()
const authorPart = (value: unknown) => {
  const label = text(value)
  return label && label.length <= 300 && /\p{L}/u.test(label) && !/[\p{Cc}\p{Cf}]/u.test(label) ? label : ""
}

function author(literal: unknown, surname?: unknown, firstName?: unknown): CandidateAuthor | undefined {
  const family = authorPart(surname), given = authorPart(firstName), complete = authorPart(literal)
  return family ? { family, ...(given && { given }) } : complete ? { literal: complete } : undefined
}

function authorList(rows: unknown, read: (row: Record<string, unknown>) => CandidateAuthor | undefined) {
  return list(rows).flatMap(value => {
    const candidate = read(record(value))
    return candidate ? [candidate] : []
  })
}

const crossrefTypes: Record<string, string> = {
  "journal-article": "journalArticle", "book": "book", "book-chapter": "bookSection",
  "proceedings-article": "conferencePaper", "dissertation": "thesis", "report": "report", "posted-content": "preprint",
}
const dataciteTypes: Record<string, string> = {
  JournalArticle: "journalArticle", Book: "book", BookChapter: "bookSection",
  ConferencePaper: "conferencePaper", Dissertation: "thesis", Report: "report", Preprint: "preprint",
}

export function crossrefRows(payload: unknown): unknown[] {
  const message = record(payload).message
  const items = record(message).items
  return Array.isArray(items) ? items : [message]
}

/** Shared Crossref source fields. Reference verification keeps its own DOI comparison and output policy. */
export function crossrefCore(value: unknown) {
  const row = record(value)
  const authors = list(row.author).map(record).map(author => ({
    lastName: text(author.family) || text(author.name), firstName: text(author.given),
  }))
  const type = crossrefTypes[text(row.type)]
  return { row, title: first(row.title), authors, itemType: typeof type === "string" ? type : "",
    dates: [row.published, row["published-print"], row["published-online"], row.issued].map(dateParts),
    publication: first(row["container-title"]) }
}

function isoDate(parts: readonly unknown[]): { value: string; precision: DatePrecision } | undefined {
  const [year, month, day] = parts
  if (typeof year !== "number" || !Number.isInteger(year) || year < 1 || year > 9999) return
  const y = String(year).padStart(4, "0")
  const m = typeof month === "number" && Number.isInteger(month) && month >= 1 && month <= 12 ? String(month).padStart(2, "0") : ""
  if (!m) return { value: y, precision: "year" }
  const ym = `${y}-${m}`
  const iso = typeof day === "number" && Number.isInteger(day) && day > 0 && day <= 31 ? `${ym}-${String(day).padStart(2, "0")}` : ""
  if (iso) {
    const time = Date.parse(iso)
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(iso)) return { value: iso, precision: "day" }
  }
  return { value: ym, precision: "month" }
}

function stringDate(value: string) {
  const iso = value.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u)
  return iso ? isoDate(iso.slice(1).map(part => part === undefined ? undefined : Number(part))) : undefined
}

type CandidateInput = {
  rawDOI: string; title: string; firstAuthor: string; itemType: string; date?: ReturnType<typeof isoDate>;
  publication: string; fields: FieldValues; year?: string; authors?: CandidateAuthor[]
}

function candidate(provider: CandidateProvider, input: CandidateInput, retrievedAt: number): MetadataCandidate | undefined {
  const doi = parseDOI(input.rawDOI)
  const title = cleanTitle(input.title)
  if (!title || doi.kind !== "long") return
  const fields: FieldValues = { ...input.fields, DOI: doi.value }
  if (input.date) fields.date = input.date.value
  if (input.publication && input.itemType === "journalArticle") fields.publicationTitle = input.publication
  if (input.publication && input.itemType === "conferencePaper") fields.proceedingsTitle = input.publication
  return {
    id: `${provider}:${doi.canonical}`, provider, recordID: doi.value, doi: doi.value, title,
    firstAuthor: input.firstAuthor, ...(input.authors?.length && { authors: input.authors }),
    itemType: input.itemType, year: input.date?.value.slice(0, 4) || input.year || "",
    fields, publication: input.publication || undefined, datePrecision: input.date?.precision,
    origins: [{ provider, recordID: doi.value }], retrievedAt,
  }
}

export function crossrefCandidate(value: unknown, checkedAt: number) {
  const { row, title, authors, itemType, dates, publication } = crossrefCore(value)
  return candidate("crossref", {
    rawDOI: text(row.DOI), title, firstAuthor: authors[0]?.lastName ?? "", itemType,
    authors: authorList(row.author, row => author(row.name, row.family, row.given)),
    date: dates.map(isoDate).find(date => !!date), publication,
    fields: { language: text(row.language), volume: text(row.volume), issue: text(row.issue), pages: text(row.page) },
  }, checkedAt)
}

export function dataciteCandidate(value: unknown, checkedAt: number) {
  const row = record(value), attrs = record(row.attributes)
  const kind = dataciteTypes[text(record(attrs.types).resourceTypeGeneral)]
  const itemType = typeof kind === "string" ? kind : ""
  const creator = record(list(attrs.creators)[0]), container = record(attrs.container)
  const issued = list(attrs.dates).map(record).find(date => date.dateType === "Issued")
  // The publisher itself is not a journal or a conference proceedings title.
  const publication = container.type === "Journal" && itemType === "journalArticle" ||
    container.type === "Proceedings" && itemType === "conferencePaper" ? text(container.title) : ""
  const pages = [text(container.firstPage), text(container.lastPage)]
  return candidate("datacite", {
    rawDOI: text(attrs.doi) || text(row.id), title: text(record(list(attrs.titles)[0]).title),
    firstAuthor: text(creator.familyName) || (creator.nameType === "Organizational" ? text(creator.name) : ""), itemType,
    authors: authorList(attrs.creators, row => row.nameType === "Organizational" ? author(row.name) : author(row.name, row.familyName, row.givenName)),
    date: stringDate(text(issued?.date)) ?? isoDate([attrs.publicationYear]), publication,
    fields: {
      language: text(attrs.language), volume: text(container.volume), issue: text(container.issue),
      pages: pages[0] && pages[1] && pages[0] !== pages[1] ? pages.join("-") : pages[0],
    },
  }, checkedAt)
}

export function zoteroCandidate(value: unknown, checkedAt: number) {
  const row = record(value)
  const creators = list(row.creators).map(record).filter(creator => !creator.creatorType || creator.creatorType === "author")
  const [firstCreator] = creators
  const itemType = text(row.itemType)
  return candidate("zotero", {
    rawDOI: text(row.DOI), title: text(row.title), firstAuthor: text(firstCreator?.lastName) || text(firstCreator?.name), itemType,
    authors: authorList(creators, creator => creator.fieldMode === 1 ? author(creator.name || creator.lastName) : author(creator.name, creator.lastName, creator.firstName)),
    date: stringDate(text(row.date)), year: publicationYear(text(row.date)),
    publication: text(itemType === "conferencePaper" ? row.proceedingsTitle : row.publicationTitle),
    fields: { language: text(row.language), volume: text(row.volume), issue: text(row.issue), pages: text(row.pages) },
  }, checkedAt)
}
