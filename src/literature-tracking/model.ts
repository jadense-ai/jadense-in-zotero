/** 前沿雷达追踪契约：档案 → 固定运行快照 → 候选/入选状态；不持久化令牌或 Provider 信息。 */
import type { SourceID } from './sources'
import { defaultSources, sourceInfo } from './sources'
import type { PaperOrigin, FullText, PaperType } from './papers'
import type { JadenseChatSelection } from '@/jadense/api'
import { normalizeJadenseChatSelection } from '@/zotero/ai-settings'
import { uiText as t } from '@/zotero/ui-preferences'
export type Profile = { sources: SourceID[]; keywords: string[]; searchMode?: 'all' | 'any'; customDates: boolean; days: number; from: string; to: string; review: boolean; model: JadenseChatSelection; automatic: boolean; time: string; limit: number }
export type Paper = { origins?: PaperOrigin[]; fullTexts?: FullText[]; itemType?: PaperType; oa?: 'open' | 'closed' | 'unknown'; pmid?: string; dateKind?: 'published' | 'submitted' | 'indexed'; datePrecision?: 'year' | 'month' | 'day' | 'time'; id: string; version: string; title: string; authors: string[]; abstract: string; published: string; updated: string; journal: string; doi: string; url: string; pdf: string }
export type Receipt = { libraryID: number; itemID?: number; itemKey?: string; uncertain?: boolean; pdf?: boolean; error?: string }
export type RelevanceScore = { value: number; source: 'jev' | 'ai-screening' | 'ai' | 'precomputed-ai' }
export type Judgment = { accepted: boolean; score?: RelevanceScore }
export type ReviewData = { version: 1; overview: string; relevance: { interestIndex: number; reason: string }[]; highlights: { title: string; detail: string }[] }
export type PaperReview = { text: string; reviewData?: ReviewData; score?: RelevanceScore }
export type Candidate = { paper: Paper; decision: 'pending' | 'accepted' | 'rejected' | 'failed'; review: 'off' | 'pending' | 'complete' | 'failed' | 'unavailable'; text?: string; reviewData?: ReviewData; score?: RelevanceScore; error?: string; imports: Receipt[] }
export type SourceStatus = { id: SourceID; received: number; processed: number; total?: number; truncated: boolean; error?: string }
export type Run = { outputLanguage?: import('@/chat/translation-languages').TargetLanguage; mode: 'generic' | 'jadense'; sourceStatus?: SourceStatus[]; id: string; started: string; profile: Profile; account: string; source: 'manual' | 'automatic' | 'demo'; status: 'running' | 'complete' | 'partial' | 'stopped' | 'interrupted' | 'failed'; stage: string; current?: string; keywords: string[]; from: string; to: string; total: number; candidates: Candidate[]; warnings: string[] }
export type SavedState = { version: 2; profile: Profile; runs: Run[]; schedule: { day: string }; cache: Record<string, string>; imports: Record<string, Receipt> }
const positive = (value: unknown, fallback: number) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
const DEFAULT_DAYS = 3, DEFAULT_LIMIT = 30
export const defaultProfile = (): Profile => ({ sources: [...defaultSources], keywords: [], searchMode: 'any', customDates: false, days: DEFAULT_DAYS, from: '', to: '', review: false, model: { kind: 'default' }, automatic: false, time: '09:00', limit: DEFAULT_LIMIT })
/** 可选评分只影响展示；非法值丢弃，不把缺分归为零分。 */
export function normalizeScore(value: unknown): RelevanceScore | undefined {
  if (!value || typeof value !== 'object') return
  const score = value as Partial<RelevanceScore>
  if (typeof score.value !== 'number' || !Number.isFinite(score.value) || score.value < 0 || score.value > 10) return
  if (score.source !== 'jev' && score.source !== 'ai-screening' && score.source !== 'ai' && score.source !== 'precomputed-ai') return
  return { value: Math.round(score.value), source: score.source }
}
/** 运行快照决定 AI 分数可见性；旧记录和未知来源保持无分数。 */
export function visibleScore(row: Candidate, reviewEnabled: boolean) {
  const score = normalizeScore(row.score)
  return score && (score.source === 'jev' || score.source === 'ai-screening' || reviewEnabled && row.review === 'complete') ? score : undefined
}
/** 整数分数稳定排序，不改变发现顺序与持久化候选列表。 */
export function selectedPapers(rows: Candidate[], reviewEnabled: boolean) {
  return rows.filter(row => row.decision === 'accepted').sort((a, b) => (visibleScore(b, reviewEnabled)?.value ?? -1) - (visibleScore(a, reviewEnabled)?.value ?? -1))
}
/** 识别旧档案与独立偏好中明确保存的攻玉路由。 */
export function isLegacyRadarRoute(value: unknown) {
  if (!value || typeof value !== 'object') return false
  const row = value as { kind?: unknown; routeTier?: unknown }
  return row.kind === 'route' && typeof row.routeTier === 'string' && row.routeTier.trim() !== ''
}

/** 只选择本操作拥有的字段，未知字段忽略；坏的展示偏好回默认值。 */
export function normalizeProfile(value: unknown): Profile {
  const row = value && typeof value === 'object' ? value as Partial<Profile> : {}
  const model = row.model
  const selection: JadenseChatSelection = model?.kind === 'model' && typeof model.modelId === 'string'
    ? { kind: 'model', modelId: model.modelId, ...(typeof model.thinkingEffort === 'string' && model.thinkingEffort.trim() ? { thinkingEffort: model.thinkingEffort.trim() } : {}) }
    : model?.kind === 'auto' || isLegacyRadarRoute(model) ? normalizeJadenseChatSelection({ kind: 'auto' }) : { kind: 'default' }
  return { sources: Array.isArray(row.sources) ? [...new Set(row.sources.filter((v): v is SourceID => typeof v === 'string'))] : ['arxiv'], keywords: [...new Set((Array.isArray(row.keywords) ? row.keywords : []).filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean))],
    searchMode: row.searchMode === 'all' ? 'all' : 'any', customDates: row.customDates === true, days: positive(row.days, DEFAULT_DAYS), from: typeof row.from === 'string' ? row.from : '', to: typeof row.to === 'string' ? row.to : '',
    review: row.review === true, model: selection,
    automatic: row.automatic === true, time: typeof row.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(row.time) ? row.time : '09:00', limit: positive(row.limit, DEFAULT_LIMIT) }
}

export function profileSources(profile: Profile): SourceID[] {
  return profile.sources.filter(source => sourceInfo(source))
}
export function range(profile: Profile, now: Date) {
  if (!profile.customDates) return { from: new Date(now.getTime() - profile.days * 86400000).toISOString(), to: now.toISOString() }
  const from = new Date(`${profile.from}T00:00:00`), end = new Date(`${profile.to}T00:00:00`)
  end.setDate(end.getDate() + 1); end.setMilliseconds(-1)
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(end.getTime()) || from > end) throw new Error(t('model.choose-a-valid-date-range'))
  return { from: from.toISOString(), to: end.toISOString() }
}
export const localDay = (now: Date) => `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
export function due(profile: Profile, day: string, now: Date) { return profile.automatic && day !== localDay(now) && `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}` >= profile.time }
export function point(id: string) {
  let hash = 2166136261
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  const angle = (hash >>> 0) % 360 * Math.PI / 180, radius = 12 + ((hash >>> 9) % 30)
  return { x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius }
}
