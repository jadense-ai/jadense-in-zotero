/** 沿波讨源筛选状态、活跃标签、年份快捷区间与 OpenAlex 错误提示纯逻辑。 */
import type { Work } from './model'
import { OpenAlexError } from './openalex'

export type LibraryFilter = '' | 'in' | 'out'

export type LineageFilterState = {
  search: string
  minYear: string
  maxYear: string
  citationFloor: string
  branch: string
  library: LibraryFilter
  onlyOpen: boolean
  similar: boolean
}

export type FilterChipKey = 'search' | 'year' | 'citationFloor' | 'branch' | 'library' | 'onlyOpen' | 'similar'

export type FilterChip = {
  key: FilterChipKey
  label: string
}

export type YearPreset = {
  id: 'all' | '3y' | '5y' | '10y'
  minYear: string
  maxYear: string
}

export const CITATION_PRESETS = ['', '10', '50', '100'] as const

export function defaultLineageFilters(): LineageFilterState {
  return {
    search: '',
    minYear: '',
    maxYear: '',
    citationFloor: '',
    branch: '',
    library: '',
    onlyOpen: false,
    similar: false,
  }
}

export function normalizeLibraryFilter(value: unknown): LibraryFilter {
  return value === 'in' || value === 'out' ? value : ''
}

export function filterLineageWorks(nodes: readonly Work[], filters: LineageFilterState): Work[] {
  const query = filters.search.trim().toLocaleLowerCase()
  const floor = filters.citationFloor.trim() === '' ? null : Number(filters.citationFloor)
  const minYear = filters.minYear.trim() === '' ? null : Number(filters.minYear)
  const maxYear = filters.maxYear.trim() === '' ? null : Number(filters.maxYear)
  return nodes.filter(node =>
    (!query || [node.title, node.doi, node.topic, node.branch, ...node.authors]
      .some(field => field?.toLocaleLowerCase().includes(query)))
    && (floor === null || !Number.isFinite(floor) || (node.citedBy ?? 0) >= floor)
    && (!filters.branch || (node.topic || node.branch) === filters.branch)
    && (!filters.library || (filters.library === 'in') === Boolean(node.itemID))
    && (!filters.onlyOpen || Boolean(node.oaURL || node.pdfUrl))
    && (minYear === null || !Number.isFinite(minYear) || (node.year ?? -Infinity) >= minYear)
    && (maxYear === null || !Number.isFinite(maxYear) || (node.year ?? Infinity) <= maxYear),
  )
}

/** 计数仅统计筛选弹层内的条件数量（不含顶栏搜索词），用于触发按钮徽标。 */
export function countActivePopoverFilters(filters: LineageFilterState): number {
  let count = 0
  if (filters.minYear.trim() || filters.maxYear.trim()) count += 1
  if (filters.citationFloor.trim()) count += 1
  if (filters.branch) count += 1
  if (filters.library) count += 1
  if (filters.onlyOpen) count += 1
  if (filters.similar) count += 1
  return count
}

export function clearFilterByKey(filters: LineageFilterState, key: FilterChipKey): LineageFilterState {
  switch (key) {
    case 'search': return { ...filters, search: '' }
    case 'year': return { ...filters, minYear: '', maxYear: '' }
    case 'citationFloor': return { ...filters, citationFloor: '' }
    case 'branch': return { ...filters, branch: '' }
    case 'library': return { ...filters, library: '' }
    case 'onlyOpen': return { ...filters, onlyOpen: false }
    case 'similar': return { ...filters, similar: false }
  }
}

export function buildActiveFilterChips(
  filters: LineageFilterState,
  t: typeof import('@/i18n/messages').uiText,
): FilterChip[] {
  const chips: FilterChip[] = []
  const query = filters.search.trim()
  if (query) {
    const preview = query.length > 20 ? `${query.slice(0, 20)}…` : query
    chips.push({ key: 'search', label: t('filters.search', { preview }) })
  }
  if (filters.library === 'in') chips.push({ key: 'library', label: t('filters.library-in-library') })
  else if (filters.library === 'out') chips.push({ key: 'library', label: t('filters.library-not-in-library') })
  const min = filters.minYear.trim()
  const max = filters.maxYear.trim()
  if (min || max) {
    const span = min && max ? `${min}–${max}` : min ? `${min}+` : `≤ ${max}`
    chips.push({ key: 'year', label: t('filters.year', { span }) })
  }
  const floor = filters.citationFloor.trim()
  if (floor) chips.push({ key: 'citationFloor', label: t('filters.citations', { floor }) })
  if (filters.branch) chips.push({ key: 'branch', label: t('filters.branch', { branch: filters.branch }) })
  if (filters.onlyOpen) chips.push({ key: 'onlyOpen', label: t('filters.open-access') })
  if (filters.similar) chips.push({ key: 'similar', label: t('filters.similarity-edges') })
  return chips
}

/** 基于当前图谱中的最新发表年份生成“近 3/5/10 年”快捷区间，避免演示或历史图谱落空。 */
export function computeYearPresets(nodes: readonly Work[], fallbackYear = new Date().getFullYear()): YearPreset[] {
  let latest = 0
  for (const node of nodes) {
    if (typeof node.year === 'number' && Number.isFinite(node.year) && node.year > latest) latest = node.year
  }
  const anchor = latest || fallbackYear
  return [
    { id: 'all', minYear: '', maxYear: '' },
    { id: '3y', minYear: String(anchor - 2), maxYear: String(anchor) },
    { id: '5y', minYear: String(anchor - 4), maxYear: String(anchor) },
    { id: '10y', minYear: String(anchor - 9), maxYear: String(anchor) },
  ]
}

export function openAlexErrorMessage(error: unknown, t: typeof import('@/i18n/messages').uiText): string {
  if (error instanceof OpenAlexError) {
    switch (error.kind) {
      case 'key-not-activated':
        return t('filters.your-openalex-api-key-is-not-activated')
      case 'key-invalid':
        return t('filters.your-openalex-api-key-was-rejected-check')
      case 'daily-budget':
        return t('filters.openalex-daily-budget-reached-configure-a-free')
      case 'rate-limited':
        return t('filters.openalex-rate-limit-reached-retry-shortly-or')
      case 'timeout':
        return t('filters.openalex-timed-out-local-data-is-still')
      default:
        break
    }
  }
  return t('filters.openalex-lookup-did-not-finish-local-data')
}
