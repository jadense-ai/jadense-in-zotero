import { targetLanguage, type TargetLanguage } from './translation-languages'
import { readLiteratureIdentity, type LiteratureIdentity } from "@/zotero/document-identity"
import { uiText } from "@/zotero/ui-preferences"
import { splitAnalysisWarnings } from "./paper-analysis-warnings"
/**
 * Zotero profile 中独立的文献解析历史。
 * 保存附件身份、元数据、总结与可读笔记备份；不读取或迁移本地对话记录，笔记不作为原生写入输入。
 */

export const PAPER_ANALYSIS_HISTORY_PREF_KEY = "extensions.jadenseInZotero.paperAnalysisHistory"

export type PaperAnalysisHistoryPreferenceStore = {
  get(key: string): unknown
  set(key: string, value: unknown): void
  clear?(key: string): void
}

export type PaperAnalysisSource = {
  literature?: LiteratureIdentity
  itemID: number
  libraryID: number
  itemKey: string
  title: string
  authors: string[]
  date?: string
  year?: string
  publicationTitle?: string
  doi?: string
}

export type PaperAnalysisRecord = {
  outputLanguage?: TargetLanguage
  id: string
  createdAt: string
  source: PaperAnalysisSource
  summary: string
  notes?: string
  /** 独立文件索引标记该记录存在按需加载的解析笔记。 */
  hasNotes?: boolean
  warnings?: string[]
  /** 内部抽样诊断，不作为用户可见警告或解析失败依据。 */
  coverageWarnings?: string[]
  referenceTaskID?: string
}

export type PaperAnalysisIndexRecord = Omit<PaperAnalysisRecord, "notes">

export type PaperAnalysisHistory = {
  version: 1
  records: PaperAnalysisRecord[]
}

export const MAX_PAPER_ANALYSIS_RECORDS = 200
export const MAX_PREF_UTF8_BYTES = 768_000
const MAX_AUTHORS = 32
const MAX_AUTHOR_LENGTH = 200
const MAX_SUMMARY_LENGTH = 1_600
export const MAX_ANALYSIS_NOTES_LENGTH = 96_000
const utf8Encoder = new TextEncoder()

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  return text(value, maxLength) || undefined
}

function identityText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return ""
  const normalized = value.trim()
  return normalized.length <= maxLength ? normalized : ""
}

function positiveInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined
}

function nonNegativeInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined
}

function normalizeAuthors(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((author) => text(author, MAX_AUTHOR_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_AUTHORS)
}

function normalizeRecord(value: unknown): PaperAnalysisRecord | null {
  const row = object(value)
  const source = object(row?.source)
  const id = identityText(row?.id, 120)
  const createdAt = identityText(row?.createdAt, 64)
  const itemID = positiveInteger(source?.itemID)
  const libraryID = nonNegativeInteger(source?.libraryID)
  const itemKey = identityText(source?.itemKey, 80)
  const title = text(source?.title, 500)
  const summary = text(row?.summary, MAX_SUMMARY_LENGTH)
  const notes = text(row?.notes, MAX_ANALYSIS_NOTES_LENGTH)
  const splitWarnings = splitAnalysisWarnings(Array.isArray(row?.warnings)
    ? row.warnings.map((entry) => text(entry, 800)).filter(Boolean)
    : [])
  const warnings = splitWarnings.warnings.slice(0, 24)
  const coverageWarnings = [...new Set([
    ...splitWarnings.coverageWarnings,
    ...(Array.isArray(row?.coverageWarnings) ? row.coverageWarnings.map((entry) => text(entry, 800)).filter(Boolean) : []),
  ])].slice(0, 24)
  if (!id || !createdAt || !Number.isFinite(Date.parse(createdAt))
    || itemID === undefined || libraryID === undefined || !itemKey || !title || !summary) return null

  return {
    id,
    createdAt,
    ...(targetLanguage(row?.outputLanguage) ? { outputLanguage: targetLanguage(row?.outputLanguage) } : {}),
    source: {
      ...(readLiteratureIdentity(source?.literature) ? { literature: readLiteratureIdentity(source?.literature) } : {}),
      itemID,
      libraryID,
      itemKey,
      title,
      authors: normalizeAuthors(source?.authors),
      ...(optionalText(source?.date, 80) ? { date: optionalText(source?.date, 80) } : {}),
      ...(optionalText(source?.year, 20) ? { year: optionalText(source?.year, 20) } : {}),
      ...(optionalText(source?.publicationTitle, 500)
        ? { publicationTitle: optionalText(source?.publicationTitle, 500) }
        : {}),
      ...(optionalText(source?.doi, 500) ? { doi: optionalText(source?.doi, 500) } : {}),
    },
    summary,
    ...(typeof row?.referenceTaskID === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(row.referenceTaskID)
      ? { referenceTaskID: row.referenceTaskID } : {}),
    ...(notes ? { notes: typeof row?.notes === "string" && row.notes.trim().length > MAX_ANALYSIS_NOTES_LENGTH
      ? `${notes.slice(0, -20)}\n…（笔记过长，后续已截断）` : notes } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(coverageWarnings.length ? { coverageWarnings } : {}),
  }
}

export function normalizePaperAnalysisRecord(value: unknown): PaperAnalysisRecord | null {
  return normalizeRecord(value)
}

export function projectPaperAnalysisIndexRecord(record: PaperAnalysisRecord, forceHasNotes?: boolean): PaperAnalysisIndexRecord {
  const { notes, hasNotes, ...rest } = record
  const present = forceHasNotes ?? (Boolean(notes) || hasNotes === true)
  return present ? { ...rest, hasNotes: true } : rest
}

export function dedupeAndSortPaperAnalysisRecords<T extends { id: string; createdAt: string }>(
  records: readonly T[],
  limit = MAX_PAPER_ANALYSIS_RECORDS,
): T[] {
  const ids = new Set<string>()
  return [...records]
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .filter((record) => {
      if (ids.has(record.id)) return false
      ids.add(record.id)
      return true
    })
    .slice(0, limit)
}

export function fitPaperAnalysisHistory(records: PaperAnalysisRecord[]): PaperAnalysisHistory {
  const candidates = dedupeAndSortPaperAnalysisRecords(records, MAX_PAPER_ANALYSIS_RECORDS)
  const fitted: PaperAnalysisRecord[] = []
  let usedBytes = utf8ByteLength('{"version":1,"records":[]}')
  for (const candidate of candidates) {
    const rowBytes = utf8ByteLength(JSON.stringify(candidate)) + (fitted.length ? 1 : 0)
    if (fitted.length && usedBytes + rowBytes > MAX_PREF_UTF8_BYTES) break
    if (!fitted.length && usedBytes + rowBytes > MAX_PREF_UTF8_BYTES) break
    fitted.push(candidate)
    usedBytes += rowBytes
  }
  while (fitted.length && utf8ByteLength(JSON.stringify({ version: 1, records: fitted })) > MAX_PREF_UTF8_BYTES) {
    fitted.pop()
  }
  return { version: 1, records: fitted }
}

/** 读取旧版 Prefs 中的全部有效记录（最多 200 条），供迁移至独立目录时无损提取，不因 768KB Prefs 回退阈值提前丢弃旧项。 */
export function readRawPaperAnalysisPreferenceRecords(preferences: PaperAnalysisHistoryPreferenceStore): PaperAnalysisRecord[] {
  try {
    const raw = preferences.get(PAPER_ANALYSIS_HISTORY_PREF_KEY)
    if (typeof raw !== "string" || !raw.trim()) return []
    const value = object(JSON.parse(raw))
    if (value?.version !== 1) return []
    return dedupeAndSortPaperAnalysisRecords(
      (Array.isArray(value?.records) ? value.records : [])
        .map(normalizeRecord)
        .filter((record): record is PaperAnalysisRecord => Boolean(record)),
      MAX_PAPER_ANALYSIS_RECORDS,
    )
  } catch {
    return []
  }
}

export function readPaperAnalysisHistory(preferences: PaperAnalysisHistoryPreferenceStore): PaperAnalysisHistory {
  return fitPaperAnalysisHistory(readRawPaperAnalysisPreferenceRecords(preferences))
}

export function appendPaperAnalysisRecord(
  preferences: PaperAnalysisHistoryPreferenceStore,
  input: PaperAnalysisRecord,
): PaperAnalysisRecord {
  const record = normalizeRecord(input)
  if (!record) throw new Error(uiText('paper-analysis-history.the-analysis-record-is-missing-a-valid'))
  const next = fitPaperAnalysisHistory([record, ...readPaperAnalysisHistory(preferences).records])
  preferences.set(PAPER_ANALYSIS_HISTORY_PREF_KEY, JSON.stringify(next))
  return record
}
