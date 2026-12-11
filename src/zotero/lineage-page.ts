import {
  CITATION_PRESETS,
  buildActiveFilterChips,
  clearFilterByKey,
  computeYearPresets,
  countActivePopoverFilters,
  defaultLineageFilters,
  filterLineageWorks,
  normalizeLibraryFilter,
  openAlexErrorMessage,
  type LineageFilterState,
} from '@/lineage/filters'
import { layoutLineage, layoutTimeline, lineageNodeRadius, type Point, type TimelineLayout } from '@/lineage/layout'
import {
  addEdge,
  addSimilarity,
  addWork,
  annotateBranches,
  demoGraph,
  shortestChain,
  type LineageGraph,
  type Work,
} from '@/lineage/model'
import { createOpenAlexProvider, type OpenAlexWork } from '@/lineage/openalex'
import { OpenAlexCache } from '@/lineage/openalex-cache'
import {
  addLineageItemsToCollection,
  associateLineageItems,
  importLineageWork,
  saveLineageExport,
  saveLineageSnapshot,
} from './lineage-actions'
import { createLineageProfileCache } from './lineage-cache'
import { hasLineageCredential, readLineageCredential } from './lineage-credential'
import { LINEAGE_MAX_SEEDS, localLineage, selectedLineageIDs } from './lineage-local'
import { recordTelemetryError, recordTelemetryFeature } from './telemetry-runtime'
import { observeLineageCitationsLimit, readLineageCitationsLimit } from './lineage-settings'
import type { LineageWindow } from './lineage-window'
import { wireManagerTitlebar } from './manager-titlebar'
import { openManagerWindow, type ZoteroManagerWindow } from './manager-window'
import { createChevron } from './ui/chevron'
import { createJdxSelect, type JdxSelectOption } from './ui/select'
import { initializeUiLocale, observeTheme, uiText } from './ui-preferences'

type Mode = 'star' | 'timeline' | 'list'
type SortField = 'year' | 'title' | 'citedBy'
type ExportFormat = 'csv' | 'json' | 'graphml' | 'svg' | 'png'
type Saved = {
  graph: LineageGraph
  ids: number[]
  mode: Mode
  search: string
  min: string
  max: string
  demo: boolean
  selected: string[]
  pins?: [string, Point][]
  cited?: string
  branch?: string
  library?: string
  oa?: boolean
  similar?: boolean
  savedAt: string
}

const XHTML_NS = 'http://www.w3.org/1999/xhtml'
const SVG_NS = 'http://www.w3.org/2000/svg'
const SESSION_PREF = 'extensions.jadense-in-zotero.lineage.saved'
const INSPECTOR_WIDTH_PREF = 'extensions.jadense-in-zotero.lineage.inspectorWidth'
const INSPECTOR_COLLAPSED_PREF = 'extensions.jadense-in-zotero.lineage.inspectorCollapsed'
const DEFAULT_INSPECTOR_WIDTH = 300
const MIN_INSPECTOR_WIDTH = 220
const MAX_INSPECTOR_WIDTH = 560
const DEFAULT_INSPECTOR_HEIGHT = 220
const MIN_INSPECTOR_HEIGHT = 120
const MIN_ZOOM = 0.12
const MAX_ZOOM = 20
const defaultPage = (typeof window !== 'undefined' ? window : undefined) as LineageWindow | undefined

function makeSvg(doc: Document, paths: readonly string[], size = 15, className = 'jdx-lineage-icon') {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', className)
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.55')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

const ICONS = {
  star: ['M8 3.2v9.6', 'M3.2 8h9.6', 'M4.7 4.7l6.6 6.6', 'M11.3 4.7l-6.6 6.6'],
  timeline: ['M2.5 4.5h11', 'M2.5 8h11', 'M2.5 11.5h11', 'M6 4.5a1 1 0 1 0 0 .01', 'M10.5 8a1 1 0 1 0 0 .01', 'M5 11.5a1 1 0 1 0 0 .01'],
  list: ['M3 4.2h10', 'M3 8h10', 'M3 11.8h10'],
  search: ['M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z', 'M13.5 13.5l-2.6-2.6'],
  close: ['M4.2 4.2l7.6 7.6', 'M11.8 4.2l-7.6 7.6'],
  filter: ['M2.5 3.5h11l-4.2 4.8v4l-2.6 1.2V8.3L2.5 3.5Z'],
  settings: ['M2.5 4.5h11', 'M2.5 8h11', 'M2.5 11.5h11', 'M6 3v3', 'M10.5 6.5v3', 'M5.5 10v3'],
  minus: ['M3.5 8h9'],
  plus: ['M8 3.5v9', 'M3.5 8h9'],
  fit: ['M2.5 6V3.5a1 1 0 0 1 1-1H6', 'M10 2.5h2.5a1 1 0 0 1 1 1V6', 'M13.5 10v2.5a1 1 0 0 1-1 1H10', 'M6 13.5H3.5a1 1 0 0 1-1-1V10'],
  network: ['M8 4.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Z', 'M3.2 13.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Z', 'M12.8 13.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Z', 'M7 4l-3 6.2', 'M9 4l3 6.2', 'M4.9 11.8h6.2'],
  sidebar: ['M2 4.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7Z', 'M10.2 2.5v11'],
} as const

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function initializeLineagePage(maybeWindow: LineageWindow | undefined = defaultPage) {
  if (!maybeWindow) return
  const targetWindow: LineageWindow = maybeWindow
  const context = targetWindow.JadenseLineage ?? targetWindow.arguments?.[0]
  if (!context) return
  const doc = targetWindow.document
  const host = context.zotero
  initializeUiLocale(host)
  doc.title = uiText('沿波讨源', 'Citation Lineage')
  const stopTheme = observeTheme(host, doc.documentElement)

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
    const node = doc.createElementNS(XHTML_NS, tag) as HTMLElementTagNameMap[K]
    if (text) node.textContent = text
    if (className) node.className = className
    return node
  }
  const btn = (zh: string, en: string, run: () => void, className = 'jdx-lineage-btn') => {
    const node = el('button', uiText(zh, en), className)
    node.type = 'button'
    node.addEventListener('click', run)
    return node
  }

  let graph: LineageGraph = { nodes: [], edges: [] }
  let mode: Mode = 'star'
  let demo = false
  let online = false
  let titleAllowed = false
  let disposed = false
  let request: AbortController | undefined
  let ids: number[] = []
  let positions = new Map<string, Point>()
  let timelineLayout: TimelineLayout | null = null
  const pinned = new Map<string, Point>()
  const selection = new Set<string>()
  let focused = ''
  let hoveredId = ''
  let path: string[] = []
  let sort: SortField = 'year'
  let sortAsc = false
  let zoom = 1
  let dx = 0
  let dy = 0
  let frame = 0
  let paintTimer = 0
  let fitPending = true
  let paintSequence = 0
  let settleTimer = 0
  let viewport = { width: 1, height: 1 }
  let minimapTransform = { minX: 0, minY: 0, scale: 1, padX: 0, padY: 0 }
  let layoutKey = ''
  let layoutEpoch = 0
  let savedKey = ''
  let filters: LineageFilterState = defaultLineageFilters()
  let popoverOpen = false
  let lastBranchesKey = ''
  let lastPointer: { clientX: number; clientY: number } | null = null

  const readPrefNumber = (key: string, fallback: number, min: number, max: number) => {
    try {
      const raw = host.Prefs?.get(key, true)
      const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
      return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : fallback
    } catch { return fallback }
  }
  const readPrefBool = (key: string, fallback: boolean) => {
    try {
      const raw = host.Prefs?.get(key, true)
      if (typeof raw === 'boolean') return raw
      if (raw === 'true') return true
      if (raw === 'false') return false
      return fallback
    } catch { return fallback }
  }
  let inspectorWidth = readPrefNumber(INSPECTOR_WIDTH_PREF, DEFAULT_INSPECTOR_WIDTH, MIN_INSPECTOR_WIDTH, MAX_INSPECTOR_WIDTH)
  let inspectorCollapsed = readPrefBool(INSPECTOR_COLLAPSED_PREF, false)
  let inspectorHeight = DEFAULT_INSPECTOR_HEIGHT

  const onlineAllowed = () => online && !disposed && !demo
  const profileCache = createLineageProfileCache(host, onlineAllowed)
  const newProvider = () => createOpenAlexProvider({
    isAllowed: onlineAllowed,
    apiKey: () => savedKey || undefined,
    allowTitleSearch: () => titleAllowed,
    cache: new OpenAlexCache(profileCache),
  })
  const provider = newProvider()

  const header = el('header', '', 'jdx-lineage-header')
  const topbar = el('div', '', 'jdx-lineage-topbar')
  const topbarMain = el('div', '', 'jdx-lineage-topbar-main')
  const brand = el('div', '', 'jdx-lineage-brand')
  const brandIcon = makeSvg(doc, ICONS.network, 15, 'jdx-lineage-brand-icon')
  const title = el('h1', doc.title)
  const dragSpace = el('div', '', 'jdx-lineage-drag-space')
  dragSpace.setAttribute('aria-hidden', 'true')
  const tabs = el('div', '', 'jdx-lineage-view-tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', uiText('脉络视图', 'Lineage views'))

  const windowControls = el('div', '', 'jdx-window-controls')
  windowControls.id = 'jadense-window-controls'
  windowControls.hidden = true
  const minBtn = el('button', '−')
  minBtn.id = 'jadense-window-minimize'
  minBtn.type = 'button'
  minBtn.title = uiText('最小化', 'Minimize')
  minBtn.setAttribute('aria-label', minBtn.title)
  const maxBtn = el('button', '□')
  maxBtn.id = 'jadense-window-maximize'
  maxBtn.type = 'button'
  maxBtn.title = uiText('最大化', 'Maximize')
  maxBtn.setAttribute('aria-label', maxBtn.title)
  const closeBtn = el('button', '×')
  closeBtn.id = 'jadense-window-close'
  closeBtn.type = 'button'
  closeBtn.title = uiText('关闭窗口', 'Close window')
  closeBtn.setAttribute('aria-label', closeBtn.title)
  windowControls.append(minBtn, maxBtn, closeBtn)

  const main = el('main', '', 'jdx-lineage-workspace')
  const surface = el('section', '', 'jdx-lineage-stage')
  const splitter = el('div', '', 'jdx-lineage-splitter')
  splitter.dataset.lineageSplitter = ''
  splitter.setAttribute('role', 'separator')
  splitter.setAttribute('aria-controls', 'lineage-inspector')
  splitter.tabIndex = 0
  splitter.title = uiText('拖动调整侧栏宽度；双击重置', 'Drag to resize sidebar; double-click to reset')
  const details = el('aside', '', 'jdx-lineage-inspector')
  details.id = 'lineage-inspector'
  details.setAttribute('aria-label', uiText('详情与脉络洞察', 'Details and insights'))
  const footer = el('footer', '', 'jdx-lineage-footer')

  const count = el('span', '', 'jdx-lineage-count')
  count.dataset.lineageCount = ''
  const status = el('span', '', 'jdx-lineage-status')
  status.setAttribute('role', 'status')
  const canvas = el('canvas')
  canvas.dataset.lineageCanvas = ''
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', uiText('引用脉络图；方向键选择文献，亦可切换至列表', 'Citation network; choose with arrow keys or switch to List'))
  const list = el('table', '', 'jdx-lineage-table')
  list.dataset.lineageList = ''
  const empty = el('div', '', 'jdx-lineage-empty')
  const hoverCard = el('div', '', 'jdx-lineage-hover-card')
  hoverCard.hidden = true
  hoverCard.setAttribute('aria-hidden', 'true')

  const minimap = el('canvas')
  minimap.dataset.lineageMinimap = ''
  minimap.width = 148
  minimap.height = 92
  minimap.setAttribute('aria-hidden', 'true')

  const announce = (zh: string, en: string, tone: 'info' | 'success' | 'error' = 'info') => {
    status.textContent = uiText(zh, en)
    if (tone === 'info') delete status.dataset.tone
    else status.dataset.tone = tone
  }
  const failed = () => announce('操作未完成，请检查数据和权限。', 'The action did not finish. Check available data and permissions.', 'error')
  const action = (run: () => Promise<unknown>) => { void run().catch(failed) }

  // Search box
  const queryGroup = el('div', '', 'jdx-lineage-query-group')
  const searchWrap = el('div', '', 'jdx-lineage-search')
  const search = el('input')
  search.type = 'search'
  search.placeholder = uiText('搜索题名、作者、DOI', 'Search title, author, DOI')
  search.setAttribute('aria-label', search.placeholder)
  const searchClear = el('button', '', 'jdx-lineage-search-clear')
  searchClear.type = 'button'
  searchClear.hidden = true
  searchClear.setAttribute('aria-label', uiText('清空搜索', 'Clear search'))
  searchClear.append(makeSvg(doc, ICONS.close, 12))
  searchWrap.append(makeSvg(doc, ICONS.search, 14, 'jdx-lineage-search-icon'), search, searchClear)

  // Modern Filter Trigger & Popover
  const filterTrigger = el('button', '', 'jdx-lineage-filter-trigger')
  filterTrigger.type = 'button'
  filterTrigger.dataset.lineageFilterTrigger = ''
  filterTrigger.setAttribute('aria-haspopup', 'dialog')
  filterTrigger.setAttribute('aria-expanded', 'false')
  filterTrigger.setAttribute('aria-controls', 'lineage-filter-popover')
  const filterBadge = el('span', '', 'jdx-lineage-filter-badge')
  filterBadge.hidden = true
  filterTrigger.append(
    makeSvg(doc, ICONS.filter, 14),
    el('span', uiText('筛选', 'Filters')),
    filterBadge,
    createChevron(doc, 'jdx-lineage-filter-chevron', 'down', 14),
  )
  queryGroup.append(searchWrap, filterTrigger)

  const filterPopover = el('div', '', 'jdx-lineage-filter-popover')
  filterPopover.id = 'lineage-filter-popover'
  filterPopover.setAttribute('role', 'dialog')
  filterPopover.setAttribute('aria-label', uiText('筛选与视图选项', 'Filters & options'))
  filterPopover.dataset.lineageFilterPopover = ''
  filterPopover.hidden = true

  const popoverHead = el('div', '', 'jdx-lineage-popover-head')
  const popoverTitleWrap = el('div', '', 'jdx-lineage-popover-title-wrap')
  const popoverMatch = el('span', '', 'jdx-lineage-popover-count')
  popoverTitleWrap.append(el('h2', uiText('筛选与视图选项', 'Filters & options')), popoverMatch)
  const popoverReset = el('button', uiText('重置', 'Reset'), 'jdx-lineage-popover-reset')
  popoverReset.type = 'button'
  popoverReset.dataset.lineageFilterReset = ''
  popoverHead.append(popoverTitleWrap, popoverReset)

  // 1) Library segmented control
  const libraryGroup = el('div', '', 'jdx-lineage-filter-group')
  libraryGroup.append(el('span', uiText('入库状态', 'Library status'), 'jdx-lineage-filter-label'))
  const librarySegmented = el('div', '', 'jdx-lineage-segmented')
  librarySegmented.setAttribute('role', 'group')
  librarySegmented.setAttribute('aria-label', uiText('入库状态', 'Library status'))
  const libraryButtons = new Map<'' | 'in' | 'out', HTMLButtonElement>()
  for (const [value, zh, en] of [['', '全部', 'All'], ['in', '已入库', 'In library'], ['out', '未入库', 'Not in library']] as const) {
    const choice = el('button', uiText(zh, en))
    choice.type = 'button'
    choice.dataset.lineageLibraryChoice = value || 'all'
    choice.setAttribute('aria-pressed', String(value === ''))
    choice.addEventListener('click', () => {
      filters = { ...filters, library: value }
      applyFilterChange()
    })
    libraryButtons.set(value, choice)
    librarySegmented.append(choice)
  }
  libraryGroup.append(librarySegmented)

  // 2) Publication year presets & inputs
  const yearGroup = el('div', '', 'jdx-lineage-filter-group')
  yearGroup.append(el('span', uiText('发表年份', 'Publication year'), 'jdx-lineage-filter-label'))
  const yearPresetRow = el('div', '', 'jdx-lineage-preset-row')
  const yearRangeInputs = el('div', '', 'jdx-lineage-range-inputs')
  const minYear = el('input', '', 'jdx-lineage-number-input')
  minYear.type = 'number'
  minYear.inputMode = 'numeric'
  minYear.placeholder = uiText('起始年份', 'From year')
  minYear.setAttribute('aria-label', minYear.placeholder)
  minYear.dataset.lineageMinYear = ''
  const maxYear = el('input', '', 'jdx-lineage-number-input')
  maxYear.type = 'number'
  maxYear.inputMode = 'numeric'
  maxYear.placeholder = uiText('结束年份', 'To year')
  maxYear.setAttribute('aria-label', maxYear.placeholder)
  maxYear.dataset.lineageMaxYear = ''
  yearRangeInputs.append(minYear, el('span', '–', 'jdx-lineage-range-sep'), maxYear)
  yearGroup.append(yearPresetRow, yearRangeInputs)

  // 3) Citation floor presets & input
  const citationGroup = el('div', '', 'jdx-lineage-filter-group')
  citationGroup.append(el('span', uiText('最低被引次数', 'Minimum citations'), 'jdx-lineage-filter-label'))
  const citationPresetRow = el('div', '', 'jdx-lineage-preset-row')
  const citationPresetButtons = new Map<string, HTMLButtonElement>()
  for (const floor of CITATION_PRESETS) {
    const label = floor ? `≥ ${floor}` : uiText('不限', 'Any')
    const choice = el('button', label, 'jdx-lineage-preset-btn')
    choice.type = 'button'
    choice.dataset.lineageCitationPreset = floor || 'any'
    choice.addEventListener('click', () => {
      filters = { ...filters, citationFloor: floor }
      citationFloor.value = floor
      applyFilterChange()
    })
    citationPresetButtons.set(floor, choice)
    citationPresetRow.append(choice)
  }
  const citationFloor = el('input', '', 'jdx-lineage-number-input')
  citationFloor.type = 'number'
  citationFloor.min = '0'
  citationFloor.inputMode = 'numeric'
  citationFloor.placeholder = uiText('输入自定义最低被引数', 'Custom minimum citations')
  citationFloor.setAttribute('aria-label', uiText('最低被引次数', 'Minimum citations'))
  citationFloor.dataset.lineageCitationFloor = ''
  citationGroup.append(citationPresetRow, citationFloor)

  // 4) Research branch select (custom searchable JdxSelect)
  const branchGroup = el('div', '', 'jdx-lineage-filter-group')
  const branchLabelId = 'lineage-branch-filter-label'
  const branchLabel = el('span', uiText('研究分支', 'Research branch'), 'jdx-lineage-filter-label')
  branchLabel.id = branchLabelId
  const branchHost = el('div')
  branchHost.dataset.lineageBranchSelect = ''
  branchHost.setAttribute('aria-labelledby', branchLabelId)
  const branchSelect = createJdxSelect(branchHost, {
    ariaLabel: uiText('研究分支', 'Research branch'),
    searchPlaceholder: uiText('搜索主题分支…', 'Filter branches…'),
  })
  branchSelect.onChange(value => {
    filters = { ...filters, branch: value }
    applyFilterChange()
  })
  branchGroup.append(branchLabel, branchHost)

  // 5) Quick switches (Open Access & Similarity edges)
  const switchesGroup = el('div', '', 'jdx-lineage-switches')
  const createSwitch = (titleZh: string, titleEn: string, descZh: string, descEn: string, attr: string, onToggle: () => void) => {
    const row = el('button', '', 'jdx-lineage-switch-row')
    row.type = 'button'
    row.setAttribute('role', 'switch')
    row.setAttribute('aria-checked', 'false')
    row.dataset[attr] = ''
    const copy = el('span', '', 'jdx-lineage-switch-copy')
    copy.append(el('span', uiText(titleZh, titleEn), 'jdx-lineage-switch-title'), el('span', uiText(descZh, descEn), 'jdx-lineage-switch-desc'))
    const track = el('span', '', 'jdx-lineage-switch-track')
    track.setAttribute('aria-hidden', 'true')
    track.append(el('span', '', 'jdx-lineage-switch-thumb'))
    row.append(copy, track)
    row.addEventListener('click', onToggle)
    return row
  }
  const openAccessSwitch = createSwitch(
    '仅开放获取',
    'Open access only',
    '只显示含开放获取链接或 PDF 的文献',
    'Only show works with an open-access link or PDF',
    'lineageOnlyOpen',
    () => {
      filters = { ...filters, onlyOpen: !filters.onlyOpen }
      applyFilterChange()
    },
  )
  const similarSwitch = createSwitch(
    '显示相似关系',
    'Show similarity edges',
    '用虚线叠加共被引与文献耦合边（不可替代真实引用）',
    'Overlay dashed co-citation & coupling edges (not citation evidence)',
    'lineageSimilar',
    () => {
      filters = { ...filters, similar: !filters.similar }
      applyFilterChange()
    },
  )
  switchesGroup.append(openAccessSwitch, similarSwitch)
  filterPopover.append(popoverHead, libraryGroup, yearGroup, citationGroup, branchGroup, switchesGroup)

  // Active filter chips bar
  const activeFilterBar = el('div', '', 'jdx-lineage-active-filters')
  activeFilterBar.dataset.lineageActiveFilters = ''
  activeFilterBar.hidden = true

  // Popover open/close & positioning
  function positionFilterPopover() {
    if (!popoverOpen) return
    const rect = filterTrigger.getBoundingClientRect()
    const headerBottom = header.getBoundingClientRect().bottom
    const anchorBottom = Math.max(rect.bottom, headerBottom)
    const vw = targetWindow.innerWidth || 960
    const vh = targetWindow.innerHeight || 640
    const width = Math.min(376, vw - 16)
    const left = Math.max(8, Math.min(rect.left, vw - width - 8))
    const spaceBelow = vh - anchorBottom - 12
    const spaceAbove = rect.top - 12
    filterPopover.style.left = `${Math.round(left)}px`
    filterPopover.style.width = `${Math.round(width)}px`
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      filterPopover.style.top = ''
      filterPopover.style.bottom = `${Math.round(vh - rect.top + 6)}px`
      filterPopover.style.maxHeight = `${Math.max(160, Math.floor(spaceAbove))}px`
    } else {
      filterPopover.style.bottom = ''
      filterPopover.style.top = `${Math.round(anchorBottom + 6)}px`
      filterPopover.style.maxHeight = `${Math.max(160, Math.floor(spaceBelow))}px`
    }
  }

  function closeFilterPopover(restoreFocus = false) {
    if (!popoverOpen) return
    popoverOpen = false
    branchSelect.close()
    filterPopover.hidden = true
    filterTrigger.setAttribute('aria-expanded', 'false')
    doc.removeEventListener('pointerdown', onOutsidePopoverClick, true)
    doc.removeEventListener('keydown', onPopoverKeydown, true)
    targetWindow.removeEventListener('resize', positionFilterPopover)
    if (restoreFocus) filterTrigger.focus()
  }

  function openFilterPopover() {
    if (popoverOpen) return
    popoverOpen = true
    filterPopover.hidden = false
    filterTrigger.setAttribute('aria-expanded', 'true')
    syncFilterControls()
    positionFilterPopover()
    doc.addEventListener('pointerdown', onOutsidePopoverClick, true)
    doc.addEventListener('keydown', onPopoverKeydown, true)
    targetWindow.addEventListener('resize', positionFilterPopover)
    libraryButtons.get(filters.library)?.focus({ preventScroll: true })
  }

  function onOutsidePopoverClick(event: Event) {
    const target = event.target as Node | null
    if (!target) return
    if (filterPopover.contains(target) || filterTrigger.contains(target)) return
    closeFilterPopover(false)
  }

  function onPopoverKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (branchHost.dataset.open === 'true') return
      event.preventDefault()
      closeFilterPopover(true)
    }
  }

  filterTrigger.addEventListener('click', () => {
    if (popoverOpen) closeFilterPopover(false)
    else openFilterPopover()
  })

  const resetAllFilters = () => {
    filters = defaultLineageFilters()
    search.value = ''
    minYear.value = ''
    maxYear.value = ''
    citationFloor.value = ''
    applyFilterChange()
  }
  popoverReset.addEventListener('click', resetAllFilters)

  search.addEventListener('input', () => {
    filters = { ...filters, search: search.value }
    applyFilterChange()
  })
  searchClear.addEventListener('click', () => {
    search.value = ''
    filters = { ...filters, search: '' }
    applyFilterChange()
    search.focus()
  })
  minYear.addEventListener('input', () => {
    filters = { ...filters, minYear: minYear.value }
    applyFilterChange()
  })
  maxYear.addEventListener('input', () => {
    filters = { ...filters, maxYear: maxYear.value }
    applyFilterChange()
  })
  citationFloor.addEventListener('input', () => {
    filters = { ...filters, citationFloor: citationFloor.value }
    applyFilterChange()
  })

  // Toolbar source & OpenAlex actions
  const toolbarActions = el('div', '', 'jdx-lineage-toolbar-actions')
  const selectButton = btn('读取选中', 'Use selected', () => { void load(selectedLineageIDs(host)) })
  selectButton.title = uiText('读取当前 Zotero 选中的文献作为种子', 'Load currently selected Zotero items as seeds')
  const offline = btn('仅本地', 'Local only', () => { online = false; void load(ids) })
  offline.dataset.lineageLocal = ''
  const demoButton = btn('离线演示', 'Demo', () => {
    request?.abort()
    online = false
    titleAllowed = false
    demo = true
    savedKey = ''
    pinned.clear()
    graph = demoGraph()
    annotateBranches(graph, uiText('引用分支', 'Citation branch'))
    selection.clear()
    path = []
    layoutEpoch++
    fit()
    render()
    announce('合成演示数据，未联网。', 'Synthetic demonstration data. No network used.')
  })
  demoButton.title = uiText('加载 120 篇合成数据的离线演示', 'Load 120-work offline demonstration')
  demoButton.dataset.lineageDemo = ''

  const consent = btn('从 OpenAlex 扩展…', 'Extend OpenAlex…', () => {
    const seeds = graph.nodes.filter(n => n.seed)
    if (demo || !seeds.length) return
    if (!targetWindow.confirm(uiText(
      '继续后会向 OpenAlex 发送种子 DOI，并用 OpenAlex 作品 ID 查询参考及施引文献。不会发送 PDF 或笔记；题名匹配会单独询问。继续吗？',
      'Send seed DOIs to OpenAlex and use OpenAlex work IDs to fetch references and citing works? PDFs and notes will not be sent, and title matching requires separate approval.',
    ))) return
    const missing = seeds.filter(n => !n.doi && !n.openalex)
    titleAllowed = Boolean(missing.length && targetWindow.confirm(uiText(
      `有 ${missing.length} 篇种子没有 DOI。允许另外发送其中最多前 10 篇的题名给 OpenAlex 查找元数据吗？取消将跳过这些种子。`,
      `${missing.length} seeds have no DOI. Send the titles of up to 10 of these works to OpenAlex to match metadata? Cancel skips these seeds.`,
    )))
    online = true
    if (hasLineageCredential(host)) {
      try { savedKey = readLineageCredential(host) } catch { savedKey = '' }
    } else {
      savedKey = ''
    }
    void expand(seeds, 'both', titleAllowed)
  }, 'jdx-lineage-btn jdx-lineage-btn-primary')
  consent.dataset.lineageOnline = ''

  const openAlexSettingsButton = el('button', '', 'jdx-lineage-btn jdx-lineage-btn-outline jdx-lineage-settings-btn')
  openAlexSettingsButton.type = 'button'
  openAlexSettingsButton.dataset.lineageSettings = ''
  const settingsDot = el('span', '', 'jdx-lineage-settings-dot')
  settingsDot.setAttribute('aria-hidden', 'true')
  openAlexSettingsButton.append(
    makeSvg(doc, ICONS.settings, 14),
    el('span', uiText('OpenAlex 设置', 'OpenAlex')),
    settingsDot,
  )
  openAlexSettingsButton.setAttribute('aria-label', uiText('OpenAlex 设置', 'OpenAlex settings'))
  const syncKeyIndicator = () => {
    const configured = hasLineageCredential(host)
    openAlexSettingsButton.dataset.keyConfigured = String(configured)
    openAlexSettingsButton.title = configured
      ? uiText('已配置 OpenAlex API Key；点击前往「设置 → 功能配置 → 沿波讨源」', 'OpenAlex API key configured. Open Settings → Feature settings → Citation Lineage.')
      : uiText('配置 OpenAlex API Key、施引上限与申请指引（设置 → 功能配置 → 沿波讨源）', 'Configure OpenAlex API key, citation limit, and setup guide in Settings.')
  }
  syncKeyIndicator()
  openAlexSettingsButton.addEventListener('click', () => {
    const opened = openManagerWindow({
      zotero: host,
      win: host.getMainWindow?.() as ZoteroManagerWindow | null,
      context: { pluginID: 'jadense-in-zotero@jadense.cn', rootURI: '' },
      section: 'settings-features',
      featureGroup: 'lineage',
    })
    if (!opened) {
      announce(
        '请从 Zotero 菜单打开「工具 → Jadense → 打开攻玉工作台」或偏好设置，进入「功能配置 → 沿波讨源」配置 OpenAlex。',
        'Open Jadense Manager or Zotero Preferences → Feature settings → Citation Lineage to configure OpenAlex.',
      )
    }
  })

  const toolbarSep = el('span', '', 'jdx-lineage-toolbar-sep')
  toolbarSep.setAttribute('aria-hidden', 'true')
  const inspectorSep = el('span', '', 'jdx-lineage-toolbar-sep')
  inspectorSep.setAttribute('aria-hidden', 'true')
  const inspectorToggle = el('button', '', 'jdx-lineage-btn jdx-lineage-inspector-toggle')
  inspectorToggle.type = 'button'
  inspectorToggle.dataset.lineageInspectorToggle = ''
  inspectorToggle.setAttribute('aria-controls', 'lineage-inspector')
  inspectorToggle.append(makeSvg(doc, ICONS.sidebar, 16))
  toolbarActions.append(selectButton, offline, demoButton, toolbarSep, consent, openAlexSettingsButton, inspectorSep, inspectorToggle)

  const isStackedLayout = () => (targetWindow.innerWidth || 1280) <= 840
  const maxInspectorWidthForViewport = () => {
    const mainWidth = main.getBoundingClientRect().width || targetWindow.innerWidth || 1280
    return Math.max(MIN_INSPECTOR_WIDTH, Math.min(MAX_INSPECTOR_WIDTH, Math.floor(mainWidth - 320)))
  }
  const maxInspectorHeightForViewport = () => {
    const mainHeight = main.getBoundingClientRect().height || targetWindow.innerHeight || 620
    return Math.max(MIN_INSPECTOR_HEIGHT, Math.floor(mainHeight - 190))
  }
  const saveInspectorPrefs = () => {
    try {
      host.Prefs?.set(INSPECTOR_WIDTH_PREF, String(inspectorWidth), true)
      host.Prefs?.set(INSPECTOR_COLLAPSED_PREF, String(inspectorCollapsed), true)
    } catch { /* 持久化偏好不可用时保持当前会话状态。 */ }
  }
  const applyInspectorLayout = () => {
    const stacked = isStackedLayout()
    const maxW = maxInspectorWidthForViewport()
    const clampedW = Math.max(MIN_INSPECTOR_WIDTH, Math.min(maxW, inspectorWidth))
    const maxH = maxInspectorHeightForViewport()
    const clampedH = Math.max(MIN_INSPECTOR_HEIGHT, Math.min(maxH, inspectorHeight))
    main.style.setProperty('--jdx-lineage-inspector-width', `${clampedW}px`)
    main.style.setProperty('--jdx-lineage-inspector-height', `${clampedH}px`)
    main.dataset.inspectorCollapsed = String(inspectorCollapsed)
    details.hidden = inspectorCollapsed
    splitter.hidden = inspectorCollapsed
    const label = inspectorCollapsed
      ? uiText('展开侧栏', 'Expand sidebar')
      : uiText('收起侧栏', 'Collapse sidebar')
    inspectorToggle.setAttribute('aria-expanded', String(!inspectorCollapsed))
    inspectorToggle.dataset.active = String(!inspectorCollapsed)
    inspectorToggle.title = label
    inspectorToggle.setAttribute('aria-label', label)
    splitter.setAttribute('aria-orientation', stacked ? 'horizontal' : 'vertical')
    splitter.setAttribute('aria-label', stacked
      ? uiText('调整底部侧栏高度', 'Resize bottom sidebar height')
      : uiText('调整详情侧栏宽度', 'Resize inspector sidebar width'))
    splitter.setAttribute('aria-valuemin', String(stacked ? MIN_INSPECTOR_HEIGHT : MIN_INSPECTOR_WIDTH))
    splitter.setAttribute('aria-valuemax', String(stacked ? maxH : maxW))
    splitter.setAttribute('aria-valuenow', String(stacked ? clampedH : clampedW))
    drawSoon()
  }
  const setInspectorCollapsed = (next: boolean) => {
    inspectorCollapsed = next
    saveInspectorPrefs()
    applyInspectorLayout()
  }
  inspectorToggle.addEventListener('click', () => setInspectorCollapsed(!inspectorCollapsed))

  let splitterDrag: { pointerId: number; stacked: boolean } | undefined
  splitter.addEventListener('pointerdown', e => {
    if (inspectorCollapsed) return
    e.preventDefault()
    splitterDrag = { pointerId: e.pointerId, stacked: isStackedLayout() }
    splitter.dataset.dragging = 'true'
    doc.body.dataset.resizingInspector = 'true'
    splitter.setPointerCapture?.(e.pointerId)
  })
  splitter.addEventListener('pointermove', e => {
    if (!splitterDrag) return
    const rect = main.getBoundingClientRect()
    if (splitterDrag.stacked) {
      const maxH = maxInspectorHeightForViewport()
      inspectorHeight = Math.max(MIN_INSPECTOR_HEIGHT, Math.min(maxH, Math.round(rect.bottom - e.clientY)))
    } else {
      const maxW = maxInspectorWidthForViewport()
      inspectorWidth = Math.max(MIN_INSPECTOR_WIDTH, Math.min(maxW, Math.round(rect.right - e.clientX)))
    }
    applyInspectorLayout()
  })
  const stopSplitterDrag = () => {
    if (!splitterDrag) return
    splitterDrag = undefined
    delete splitter.dataset.dragging
    delete doc.body.dataset.resizingInspector
    saveInspectorPrefs()
    drawSoon()
  }
  splitter.addEventListener('pointerup', stopSplitterDrag)
  splitter.addEventListener('pointercancel', stopSplitterDrag)
  splitter.addEventListener('dblclick', () => {
    if (isStackedLayout()) inspectorHeight = DEFAULT_INSPECTOR_HEIGHT
    else inspectorWidth = DEFAULT_INSPECTOR_WIDTH
    saveInspectorPrefs()
    applyInspectorLayout()
  })
  splitter.addEventListener('keydown', e => {
    const stacked = isStackedLayout()
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setInspectorCollapsed(!inspectorCollapsed)
      inspectorToggle.focus()
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      if (stacked) inspectorHeight = DEFAULT_INSPECTOR_HEIGHT
      else inspectorWidth = DEFAULT_INSPECTOR_WIDTH
      saveInspectorPrefs()
      applyInspectorLayout()
      return
    }
    const grow = stacked ? e.key === 'ArrowUp' : e.key === 'ArrowLeft'
    const shrink = stacked ? e.key === 'ArrowDown' : e.key === 'ArrowRight'
    if (!grow && !shrink) return
    e.preventDefault()
    const step = e.shiftKey ? 40 : 20
    if (stacked) {
      inspectorHeight = Math.max(MIN_INSPECTOR_HEIGHT, Math.min(maxInspectorHeightForViewport(), inspectorHeight + (grow ? step : -step)))
    } else {
      inspectorWidth = Math.max(MIN_INSPECTOR_WIDTH, Math.min(maxInspectorWidthForViewport(), inspectorWidth + (grow ? step : -step)))
    }
    saveInspectorPrefs()
    applyInspectorLayout()
  })

  const localMode = () => {
    online = false
    titleAllowed = false
    savedKey = ''
  }

  const visibleNodes = () => filterLineageWorks(graph.nodes, filters)

  function updateBranches() {
    const counts = new Map<string, number>()
    for (const node of graph.nodes) {
      const name = node.topic || node.branch
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const choices = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const nextKey = choices.map(([name, n]) => `${name}:${n}`).join('\0')
    if (filters.branch && !counts.has(filters.branch)) filters = { ...filters, branch: '' }
    if (nextKey === lastBranchesKey) {
      branchSelect.setValue(filters.branch)
      return
    }
    lastBranchesKey = nextKey
    branchSelect.setOptions([
      { value: '', label: uiText('所有分支', 'All branches'), meta: graph.nodes.length ? String(graph.nodes.length) : undefined },
      ...choices.map(([name, n]) => ({ value: name, label: name, meta: String(n) })),
    ], filters.branch)
  }

  function renderYearPresets() {
    const presets = computeYearPresets(graph.nodes)
    yearPresetRow.replaceChildren()
    const labels: Record<string, [string, string]> = {
      all: ['不限', 'Any'],
      '3y': ['近 3 年', 'Last 3 yrs'],
      '5y': ['近 5 年', 'Last 5 yrs'],
      '10y': ['近 10 年', 'Last 10 yrs'],
    }
    for (const preset of presets) {
      const [zh, en] = labels[preset.id]
      const button = el('button', uiText(zh, en), 'jdx-lineage-preset-btn')
      button.type = 'button'
      button.dataset.lineageYearPreset = preset.id
      const active = filters.minYear.trim() === preset.minYear && filters.maxYear.trim() === preset.maxYear
      button.setAttribute('aria-pressed', String(active))
      button.addEventListener('click', () => {
        filters = { ...filters, minYear: preset.minYear, maxYear: preset.maxYear }
        minYear.value = preset.minYear
        maxYear.value = preset.maxYear
        applyFilterChange()
      })
      yearPresetRow.append(button)
    }
  }

  function syncFilterControls() {
    const activeCount = countActivePopoverFilters(filters)
    filterBadge.hidden = activeCount === 0
    filterBadge.textContent = String(activeCount)
    filterTrigger.dataset.active = String(activeCount > 0)
    searchClear.hidden = !filters.search
    for (const [value, button] of libraryButtons) button.setAttribute('aria-pressed', String(filters.library === value))
    for (const [floor, button] of citationPresetButtons) button.setAttribute('aria-pressed', String(filters.citationFloor.trim() === floor))
    openAccessSwitch.setAttribute('aria-checked', String(filters.onlyOpen))
    similarSwitch.setAttribute('aria-checked', String(filters.similar))
    renderYearPresets()
    updateBranches()
    const total = visibleNodes().length
    popoverMatch.textContent = uiText(`匹配 ${total} / ${graph.nodes.length} 篇`, `${total} / ${graph.nodes.length} works`)
    const chips = buildActiveFilterChips(filters, uiText)
    popoverReset.disabled = activeCount === 0 && !filters.search.trim()
    activeFilterBar.hidden = chips.length === 0
    activeFilterBar.replaceChildren()
    if (chips.length > 0) {
      activeFilterBar.append(el('span', uiText(`显示 ${total} / ${graph.nodes.length} 篇`, `Showing ${total} of ${graph.nodes.length}`), 'jdx-lineage-match-pill'))
      for (const chip of chips) {
        const chipBtn = el('button', '', 'jdx-lineage-chip')
        chipBtn.type = 'button'
        chipBtn.dataset.lineageFilterChip = chip.key
        chipBtn.setAttribute('aria-label', uiText(`移除筛选：${chip.label}`, `Remove filter: ${chip.label}`))
        chipBtn.append(el('span', chip.label), makeSvg(doc, ICONS.close, 11, 'jdx-lineage-chip-close'))
        chipBtn.addEventListener('click', () => {
          filters = clearFilterByKey(filters, chip.key)
          search.value = filters.search
          minYear.value = filters.minYear
          maxYear.value = filters.maxYear
          citationFloor.value = filters.citationFloor
          applyFilterChange()
        })
        activeFilterBar.append(chipBtn)
      }
      const clearAll = el('button', uiText('清空筛选', 'Clear all'), 'jdx-lineage-clear-all')
      clearAll.type = 'button'
      clearAll.dataset.lineageClearFilters = ''
      clearAll.addEventListener('click', resetAllFilters)
      activeFilterBar.append(clearAll)
    }
    if (popoverOpen) positionFilterPopover()
  }

  function applyFilterChange() {
    render()
  }

  const setPick = (node: Work, multi: boolean) => {
    if (!multi) selection.clear()
    if (selection.has(node.id)) selection.delete(node.id)
    else selection.add(node.id)
    focused = node.id
    path = []
    render(mode !== 'list')
    if (mode === 'list') {
      for (const item of Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-work-id]'))) {
        const picked = selection.has(item.dataset.workId ?? '')
        item.setAttribute('aria-pressed', String(picked))
        const tr = item.closest('tr')
        if (tr) tr.dataset.selected = String(picked)
      }
    }
  }

  const fit = () => { fitPending = true; drawSoon() }
  const tabsByMode = new Map<Mode, HTMLButtonElement>()
  function setMode(next: Mode) {
    mode = next
    surface.dataset.view = next
    hoveredId = ''
    hoverCard.hidden = true
    canvas.dataset.hovering = 'false'
    fit()
    for (const [name, tab] of tabsByMode) {
      tab.setAttribute('aria-selected', String(next === name))
      tab.tabIndex = next === name ? 0 : -1
    }
    render()
  }

  for (const [name, zh, en, ariaEn, icon] of [
    ['star', '星图', 'Star', 'Star map', ICONS.star],
    ['timeline', '时间河', 'Timeline', 'Timeline', ICONS.timeline],
    ['list', '列表', 'List', 'List', ICONS.list],
  ] as const) {
    const tab = el('button')
    tab.type = 'button'
    tab.dataset.lineageView = name
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-label', uiText(zh, ariaEn))
    tab.append(makeSvg(doc, icon, 14), el('span', uiText(zh, en)))
    tab.addEventListener('click', () => setMode(name))
    tab.addEventListener('keydown', event => {
      const all: Mode[] = ['star', 'timeline', 'list']
      const at = all.indexOf(name)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : event.key === 'ArrowLeft' ? (at + 2) % 3 : event.key === 'ArrowRight' ? (at + 1) % 3 : -1
      if (next >= 0) {
        event.preventDefault()
        setMode(all[next])
        tabsByMode.get(all[next])?.focus()
      }
    })
    tabs.append(tab)
    tabsByMode.set(name, tab)
  }

  // Floating canvas zoom controls
  const zoomDock = el('div', '', 'jdx-lineage-zoom-dock')
  zoomDock.setAttribute('role', 'group')
  zoomDock.setAttribute('aria-label', uiText('画布缩放', 'Canvas zoom'))
  const zoomOutBtn = el('button')
  zoomOutBtn.type = 'button'
  zoomOutBtn.setAttribute('aria-label', uiText('缩小', 'Zoom out'))
  zoomOutBtn.title = uiText('缩小 (-)', 'Zoom out (-)')
  zoomOutBtn.append(makeSvg(doc, ICONS.minus, 14))
  const zoomFitBtn = el('button', uiText('适应', 'Fit'))
  zoomFitBtn.type = 'button'
  zoomFitBtn.title = uiText('适应视图 (0)', 'Fit view (0)')
  const zoomInBtn = el('button')
  zoomInBtn.type = 'button'
  zoomInBtn.setAttribute('aria-label', uiText('放大', 'Zoom in'))
  zoomInBtn.title = uiText('放大 (+)', 'Zoom in (+)')
  zoomInBtn.append(makeSvg(doc, ICONS.plus, 14))
  zoomDock.append(zoomOutBtn, zoomFitBtn, zoomInBtn)

  const nodeWorldRadius = (node: Work) => {
    const base = lineageNodeRadius(node, mode === 'timeline' ? 'timeline' : 'star')
    return zoom > 1 ? base / Math.pow(zoom, 0.52) : base
  }
  const coordinates = (nodes: Work[], width: number, height: number) => {
    const cached = [mode, width, height, layoutEpoch, ...nodes.map(n => n.id)].join('|')
    if (cached === layoutKey) return positions
    layoutKey = cached
    if (mode === 'timeline') {
      timelineLayout = layoutTimeline(nodes, width, height)
      return positions = timelineLayout.positions
    }
    timelineLayout = null
    return positions = layoutLineage(nodes, graph.edges, 'star', width, height, pinned)
  }

  function updateZoomLabel() {
    zoomFitBtn.textContent = `${Math.round(zoom * 100)}%`
  }

  function draw() {
    if (frame) { targetWindow.cancelAnimationFrame(frame); frame = 0 }
    if (paintTimer) { targetWindow.clearTimeout(paintTimer); paintTimer = 0 }
    if (disposed || mode === 'list' || canvas.hidden) return
    const started = targetWindow.performance.now()
    const { width, height } = canvas.getBoundingClientRect()
    const ratio = Math.min(2, targetWindow.devicePixelRatio || 1)
    if (width < 1 || height < 1) return
    viewport = { width, height }
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio)
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const style = targetWindow.getComputedStyle(doc.body)
    const palette = new Map<string, string>()
    const color = (name: string, fallback: string) => {
      const cached = palette.get(name)
      if (cached) return cached
      const value = style.getPropertyValue(name).trim() || fallback
      palette.set(name, value)
      return value
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const nodes = visibleNodes()
    const coords = coordinates(nodes, width, height)
    const byID = new Map(nodes.map(n => [n.id, n]))
    if (fitPending && coords.size) {
      fitPending = false
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (const [id, p] of coords) {
        const node = byID.get(id)!
        const r = lineageNodeRadius(node, mode === 'timeline' ? 'timeline' : 'star')
        left = Math.min(left, p.x - r)
        right = Math.max(right, p.x + r)
        top = Math.min(top, p.y - r)
        bottom = Math.max(bottom, p.y + r)
      }
      if (mode === 'timeline' && timelineLayout?.lanes.length) {
        top = Math.min(top, timelineLayout.lanes[0].topY)
        bottom = Math.max(bottom, timelineLayout.lanes[timelineLayout.lanes.length - 1].bottomY)
      }
      const padTop = mode === 'timeline' ? 34 : 24
      const padBottom = mode === 'timeline' ? 76 : 48
      const padX = 28
      zoom = Math.max(MIN_ZOOM, Math.min(1.1, (width - padX * 2) / Math.max(1, right - left), (height - padTop - padBottom) / Math.max(1, bottom - top)))
      dx = (width - (right + left) * zoom) / 2
      dy = padTop + (height - padTop - padBottom - (bottom + top) * zoom) / 2
    }
    updateZoomLabel()
    ctx.translate(dx, dy)
    ctx.scale(zoom, zoom)
    const margin = 32 / zoom
    const left = -dx / zoom - margin
    const top = -dy / zoom - margin
    const right = (width - dx) / zoom + margin
    const bottom = (height - dy) / zoom + margin
    const onScreen = (p: Point) => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom

    const highlighted = new Map<string, Set<string>>()
    for (let i = 1; i < path.length; i++) {
      const prior = path[i - 1], next = path[i]
      const forward = highlighted.get(prior) ?? new Set<string>()
      const backward = highlighted.get(next) ?? new Set<string>()
      forward.add(next); backward.add(prior)
      highlighted.set(prior, forward); highlighted.set(next, backward)
    }

    const movingDense = settleTimer !== 0 && (nodes.length > 500 || graph.edges.length > 1200)
    const topics = [...new Set(nodes.flatMap(node => (node.topic || node.branch) ? [(node.topic || node.branch)!] : []))]

    // Subtle world-space swimlane spines and year columns in Time River.
    if (mode === 'timeline' && timelineLayout && !movingDense) {
      const guideTop = Math.min(top, (timelineLayout.lanes[0]?.topY ?? 24) - 8)
      const guideBottom = Math.max(bottom, (timelineLayout.lanes[timelineLayout.lanes.length - 1]?.bottomY ?? height) + 16)
      const guideLeft = Math.min(left, timelineLayout.minX - 24)
      const guideRight = Math.max(right, timelineLayout.maxX + 24)
      ctx.save()
      ctx.strokeStyle = color('--jdx-line', '#e4e4e2')
      ctx.lineWidth = 1 / zoom
      ctx.globalAlpha = 0.48
      let lastGuideScreenX = -Infinity
      for (const tick of timelineLayout.years) {
        const sx = tick.x * zoom + dx
        if (sx < -24 || sx > width + 24) continue
        if (sx < lastGuideScreenX + 46) continue
        lastGuideScreenX = sx
        ctx.beginPath()
        ctx.moveTo(tick.x, guideTop)
        ctx.lineTo(tick.x, guideBottom)
        ctx.stroke()
      }
      ctx.globalAlpha = 0.56
      for (const lane of timelineLayout.lanes) {
        if (lane.centerY < top || lane.centerY > bottom) continue
        ctx.beginPath()
        ctx.moveTo(guideLeft, lane.centerY)
        ctx.lineTo(guideRight, lane.centerY)
        ctx.stroke()
      }
      ctx.restore()
    }

    const activeFocusId = hoveredId || (selection.size === 1 ? [...selection][0] : '')
    const focusNeighbors = new Set<string>()
    if (hoveredId) {
      for (const edge of graph.edges) {
        if (edge.kind !== 'cites') continue
        if (edge.source === hoveredId) focusNeighbors.add(edge.target)
        else if (edge.target === hoveredId) focusNeighbors.add(edge.source)
      }
    }

    const edgeStride = movingDense ? Math.max(1, Math.ceil(graph.edges.length / 420)) : 1
    const line = new Path2D(), focusLine = new Path2D(), dash = new Path2D(), chain = new Path2D(), arrows = new Path2D()
    const arrowLen = Math.min(5.5, 5 / Math.pow(Math.max(1, zoom), 0.45))
    for (let edgeIndex = 0; edgeIndex < graph.edges.length; edgeIndex++) {
      const edge = graph.edges[edgeIndex]
      const touchesFocus = Boolean(
        (activeFocusId && (edge.source === activeFocusId || edge.target === activeFocusId))
        || selection.has(edge.source)
        || selection.has(edge.target),
      )
      const isChain = edge.kind === 'cites' && Boolean(highlighted.get(edge.source)?.has(edge.target))
      if (edgeIndex % edgeStride && !touchesFocus && !isChain && edge.source !== focused && edge.target !== focused) continue
      const a = coords.get(edge.source), b = coords.get(edge.target)
      if (!a || !b || (edge.kind !== 'cites' && !filters.similar)
        || Math.max(a.x, b.x) < left || Math.min(a.x, b.x) > right || Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom) continue
      const segment = isChain
        ? chain
        : edge.kind !== 'cites'
          ? dash
          : touchesFocus
            ? focusLine
            : line
      segment.moveTo(a.x, a.y)
      if (mode === 'timeline' && !movingDense) segment.bezierCurveTo((a.x + b.x) / 2, a.y, (a.x + b.x) / 2, b.y, b.x, b.y)
      else segment.lineTo(b.x, b.y)
      if (edge.kind === 'cites' && onScreen(b) && (isChain || touchesFocus)) {
        const toward = byID.get(edge.target)!
        const radius = nodeWorldRadius(toward) + 2.2 / Math.max(1, Math.pow(zoom, 0.55))
        const angle = Math.atan2(b.y - a.y, b.x - a.x)
        const tx = b.x - Math.cos(angle) * radius
        const ty = b.y - Math.sin(angle) * radius
        const tip = isChain ? chain : arrows
        tip.moveTo(tx, ty); tip.lineTo(tx - arrowLen * Math.cos(angle - 0.52), ty - arrowLen * Math.sin(angle - 0.52))
        tip.moveTo(tx, ty); tip.lineTo(tx - arrowLen * Math.cos(angle + 0.52), ty - arrowLen * Math.sin(angle + 0.52))
      }
    }

    const baseLineWidth = (mode === 'timeline' ? 0.9 : 1) / Math.max(0.65, zoom)
    ctx.save()
    ctx.lineWidth = baseLineWidth
    ctx.strokeStyle = color('--jdx-lineage-edge', '#7b808c')
    ctx.globalAlpha = (activeFocusId || path.length) ? 0.16 : (mode === 'timeline' ? 0.34 : 0.48)
    ctx.setLineDash([])
    ctx.stroke(line)
    if (filters.similar) {
      ctx.globalAlpha = (activeFocusId || path.length) ? 0.14 : 0.32
      ctx.setLineDash([4 / Math.max(1, zoom), 3 / Math.max(1, zoom)])
      ctx.stroke(dash)
      ctx.setLineDash([])
    }
    if (activeFocusId || selection.size) {
      ctx.globalAlpha = 0.9
      ctx.lineWidth = 1.55 / Math.max(0.65, zoom)
      ctx.strokeStyle = color('--jdx-green', '#0e7a55')
      ctx.stroke(focusLine)
      ctx.stroke(arrows)
    }
    if (path.length) {
      ctx.globalAlpha = 1
      ctx.lineWidth = 2.2 / Math.max(0.65, zoom)
      ctx.strokeStyle = color('--jdx-green', '#0e7a55')
      ctx.stroke(chain)
    }
    ctx.restore()

    if (drag?.box && drag.moved) {
      ctx.setLineDash([3 / Math.max(1, zoom), 3 / Math.max(1, zoom)])
      ctx.lineWidth = 1.2 / Math.max(0.65, zoom)
      ctx.strokeStyle = color('--jdx-green', '#0e7a55')
      ctx.strokeRect(drag.start.x, drag.start.y, drag.end.x - drag.start.x, drag.end.y - drag.start.y)
      ctx.setLineDash([])
    }

    const strokeScale = zoom > 1 ? Math.pow(zoom, 0.72) : 1
    for (const node of nodes) {
      const p = coords.get(node.id)!
      if (!onScreen(p)) continue
      const radius = nodeWorldRadius(node)
      const isSelected = selection.has(node.id) || focused === node.id
      const isHovered = hoveredId === node.id
      const dimmed = Boolean(hoveredId && !isHovered && !isSelected && !focusNeighbors.has(node.id))
      const ink = (node.topic || node.branch) && !node.seed
        ? color('--jdx-lineage-tone-' + (topics.indexOf((node.topic || node.branch)!) % 4), '#0e7a55')
        : color('--jdx-green', '#0e7a55')
      if (movingDense && !node.seed && !isSelected) {
        ctx.fillStyle = ink
        const dot = Math.max(1.5, Math.min(6, radius * 0.78))
        ctx.fillRect(p.x - dot / 2, p.y - dot / 2, dot, dot)
        continue
      }
      ctx.save()
      if (dimmed) ctx.globalAlpha = 0.36
      if (node.seed && !isSelected && !isHovered) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius + 2.2 / strokeScale, 0, Math.PI * 2)
        ctx.strokeStyle = color('--jdx-green', '#0e7a55')
        ctx.globalAlpha = dimmed ? 0.2 : 0.45
        ctx.lineWidth = 1.15 / strokeScale
        ctx.stroke()
        ctx.globalAlpha = dimmed ? 0.36 : 1
      }
      if (isSelected || isHovered) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius + 2.8 / strokeScale, 0, Math.PI * 2)
        ctx.strokeStyle = isSelected ? color('--jdx-green', '#0e7a55') : ink
        ctx.lineWidth = (isSelected ? 1.9 : 1.35) / strokeScale
        ctx.stroke()
      }
      ctx.strokeStyle = ink
      ctx.lineWidth = (isSelected ? 1.9 : 1.15) / strokeScale
      ctx.fillStyle = node.seed || node.itemID ? color('--jdx-green', '#0e7a55') : color('--jdx-surface', '#ffffff')
      ctx.beginPath()
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      // Vector checkmark inside in-library nodes when screen size keeps it crisp.
      if (node.itemID && radius * zoom >= 5.4) {
        const k = radius * 0.48
        ctx.strokeStyle = color('--jdx-on-accent', '#ffffff')
        ctx.lineWidth = Math.max(0.8, 1.4 / strokeScale)
        ctx.beginPath()
        ctx.moveTo(p.x - k * 0.95, p.y + k * 0.1)
        ctx.lineTo(p.x - k * 0.22, p.y + k * 0.78)
        ctx.lineTo(p.x + k * 1.05, p.y - k * 0.7)
        ctx.stroke()
      }
      if (mode === 'star' && pinned.has(node.id)) {
        ctx.fillStyle = color('--jdx-green-deep', '#0b6a49')
        ctx.beginPath()
        ctx.arc(p.x + radius + 1.8 / strokeScale, p.y - radius * 0.55, 2.2 / strokeScale, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    // Screen-space Time River overlays: subtle per-lane labels and pinned top year ruler.
    if (mode === 'timeline' && timelineLayout && !movingDense) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const bg = color('--jdx-background', '#ffffff')
      const lineCol = color('--jdx-line', '#e4e4e2')
      const muted = color('--jdx-muted', '#5b5d63')

      // Subtle lane labels tucked into each lane's headroom above its endpoints.
      ctx.font = '500 11px system-ui, -apple-system, sans-serif'
      const laneAnchorX = Math.max(12, Math.min(width - 180, (timelineLayout.minX - 6) * zoom + dx))
      for (const lane of timelineLayout.lanes) {
        if (!lane.label) continue
        const sy = (lane.topY + 11) * zoom + dy
        if (sy < 30 || sy > height - 14) continue
        const text = lane.label.length > 32 ? `${lane.label.slice(0, 32)}…` : lane.label
        const tw = Math.ceil(ctx.measureText(text).width)
        const pillW = tw + 22
        const pillH = 18
        ctx.save()
        ctx.globalAlpha = 0.88
        ctx.fillStyle = bg
        drawRoundedRect(ctx, laneAnchorX - 4, sy - 12, pillW, pillH, 4)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.fillStyle = color('--jdx-lineage-tone-' + lane.toneIndex, '#0e7a55')
        ctx.beginPath()
        ctx.arc(laneAnchorX + 3, sy - 3, 3, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = muted
        ctx.fillText(text, laneAnchorX + 11, sy + 0.5)
        ctx.restore()
      }

      // Sticky top year ruler strip so year columns remain legible at any zoom/pan.
      ctx.save()
      ctx.globalAlpha = 0.92
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, width, 24)
      ctx.globalAlpha = 1
      ctx.strokeStyle = lineCol
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, 24.5)
      ctx.lineTo(width, 24.5)
      ctx.stroke()

      ctx.font = '500 11px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = muted
      let lastScreenX = -Infinity
      if (timelineLayout.hasUnknownYear) {
        const ux = timelineLayout.unknownYearX * zoom + dx
        const unknownLabel = uiText('年份未知', 'Unknown')
        const uw = ctx.measureText(unknownLabel).width
        if (ux + uw / 2 > 8 && ux - uw / 2 < width - 8) {
          ctx.fillText(unknownLabel, Math.max(8, ux - uw / 2), 16)
          lastScreenX = Math.max(8, ux - uw / 2) + uw + 14
        }
      }
      for (const tick of timelineLayout.years) {
        const sx = tick.x * zoom + dx
        if (sx < 16 || sx > width - 20) continue
        if (sx < lastScreenX + 46) continue
        lastScreenX = sx
        const label = String(tick.year)
        const lw = ctx.measureText(label).width
        ctx.fillText(label, sx - lw / 2, 16)
      }
      ctx.restore()
    }

    const miniature = minimap.getContext('2d')
    if (miniature) {
      const mmRect = minimap.getBoundingClientRect()
      const mmW = Math.max(1, Math.round(mmRect.width || 148))
      const mmH = Math.max(1, Math.round(mmRect.height || 92))
      if (minimap.width !== Math.round(mmW * ratio)) minimap.width = Math.round(mmW * ratio)
      if (minimap.height !== Math.round(mmH * ratio)) minimap.height = Math.round(mmH * ratio)
      miniature.setTransform(ratio, 0, 0, ratio, 0, 0)
      miniature.clearRect(0, 0, mmW, mmH)
      let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity
      for (const p of coords.values()) {
        if (p.x < gMinX) gMinX = p.x
        if (p.x > gMaxX) gMaxX = p.x
        if (p.y < gMinY) gMinY = p.y
        if (p.y > gMaxY) gMaxY = p.y
      }
      if (!Number.isFinite(gMinX)) { gMinX = 0; gMaxX = width; gMinY = 0; gMaxY = height }
      const viewLeft = -dx / zoom, viewTop = -dy / zoom
      const viewRight = (width - dx) / zoom, viewBottom = (height - dy) / zoom
      const bMinX = Math.min(gMinX, viewLeft), bMaxX = Math.max(gMaxX, viewRight)
      const bMinY = Math.min(gMinY, viewTop), bMaxY = Math.max(gMaxY, viewBottom)
      const pad = 7
      const spanX = Math.max(1, bMaxX - bMinX), spanY = Math.max(1, bMaxY - bMinY)
      const scale = Math.min((mmW - pad * 2) / spanX, (mmH - pad * 2) / spanY)
      const padX = (mmW - spanX * scale) / 2
      const padY = (mmH - spanY * scale) / 2
      minimapTransform = { minX: bMinX, minY: bMinY, scale, padX, padY }
      miniature.fillStyle = color('--jdx-green', '#0e7a55')
      for (const p of coords.values()) {
        miniature.fillRect(padX + (p.x - bMinX) * scale - 1, padY + (p.y - bMinY) * scale - 1, 2, 2)
      }
      const rx = Math.max(1, padX + (viewLeft - bMinX) * scale)
      const ry = Math.max(1, padY + (viewTop - bMinY) * scale)
      const rw = Math.min(mmW - rx - 1, Math.max(6, (viewRight - viewLeft) * scale))
      const rh = Math.min(mmH - ry - 1, Math.max(6, (viewBottom - viewTop) * scale))
      miniature.strokeStyle = color('--jdx-green-deep', '#0b6a49')
      miniature.lineWidth = 1.25
      miniature.strokeRect(rx, ry, rw, rh)
    }
    canvas.dataset.lineagePaintedCount = String(nodes.length)
    canvas.dataset.lineagePaintedView = mode
    canvas.dataset.lineageDrawMs = (targetWindow.performance.now() - started).toFixed(1)
    canvas.dataset.lineageQuality = movingDense ? 'interactive' : 'full'
    canvas.dataset.lineageFrame = String(++paintSequence)
  }

  function cameraMotion() {
    if (settleTimer) targetWindow.clearTimeout(settleTimer)
    settleTimer = targetWindow.setTimeout(() => { settleTimer = 0; drawSoon() }, 160)
  }

  function fullyRedrawForCapture() {
    if (mode === 'list' || !settleTimer) return
    targetWindow.clearTimeout(settleTimer)
    settleTimer = 0
    draw()
  }

  function drawSoon() {
    if (frame || paintTimer || disposed) return
    if (!doc.hidden) frame = targetWindow.requestAnimationFrame(draw)
    paintTimer = targetWindow.setTimeout(draw, doc.hidden ? 35 : 120)
  }

  function drawList() {
    list.replaceChildren()
    if (mode !== 'list') return
    const head = el('thead'), labels = el('tr'), tableBody = el('tbody')
    for (const [field, zh, en] of [['title', '题名', 'Title'], ['year', '年份', 'Year'], ['citedBy', '被引', 'Citations']] as const) {
      const cell = el('th')
      cell.scope = 'col'
      const active = sort === field
      cell.setAttribute('aria-sort', active ? (sortAsc ? 'ascending' : 'descending') : 'none')
      const trigger = el('button', '', field === 'title' ? 'jdx-lineage-sort-btn' : 'jdx-lineage-sort-btn jdx-lineage-sort-btn-num')
      trigger.type = 'button'
      trigger.dataset.active = String(active)
      trigger.append(el('span', uiText(zh, en)))
      if (active) {
        const chevron = createChevron(doc, 'jdx-lineage-icon', 'down', 12)
        if (sortAsc) chevron.style.transform = 'rotate(180deg)'
        trigger.append(chevron)
      }
      trigger.addEventListener('click', () => {
        if (sort === field) sortAsc = !sortAsc
        else { sort = field; sortAsc = field === 'title' }
        drawList()
      })
      cell.append(trigger)
      labels.append(cell)
    }
    const branchTh = el('th', uiText('分支', 'Branch'), 'jdx-lineage-th-static')
    branchTh.scope = 'col'
    labels.append(branchTh)
    head.append(labels)
    list.append(head, tableBody)

    const dir = sortAsc ? 1 : -1
    const topicOrder = [...new Set(graph.nodes.flatMap(n => (n.topic || n.branch) ? [(n.topic || n.branch)!] : []))]
    const nodes = visibleNodes().sort((a, b) => sort === 'title'
      ? a.title.localeCompare(b.title) * dir
      : ((a[sort] ?? 0) - (b[sort] ?? 0)) * dir)

    for (const node of nodes) {
      const row = el('tr')
      const selected = selection.has(node.id)
      row.dataset.selected = String(selected)
      const titleCell = el('td')
      const pick = btn(node.title, node.title, () => setPick(node, true), 'jdx-lineage-work-pick')
      pick.dataset.workId = node.id
      pick.setAttribute('aria-pressed', String(selected))
      titleCell.append(pick)

      const meta = el('div', '', 'jdx-lineage-row-meta')
      if (node.seed) {
        const tag = el('span', uiText('种子', 'Seed'), 'jdx-lineage-tag')
        tag.dataset.tone = 'accent'
        meta.append(tag)
      }
      if (node.itemID) meta.append(el('span', uiText('已入库', 'In library'), 'jdx-lineage-tag'))
      if (node.oaURL || node.pdfUrl) meta.append(el('span', 'OA', 'jdx-lineage-tag'))
      if (node.authors.length) {
        const authorPreview = node.authors.slice(0, 2).join(', ') + (node.authors.length > 2 ? ' et al.' : '')
        meta.append(el('span', authorPreview))
      }
      if (meta.childElementCount) titleCell.append(meta)

      const yearCell = el('td', String(node.year ?? '—'), 'jdx-lineage-col-num')
      const citedCell = el('td', String(node.citedBy ?? '—'), 'jdx-lineage-col-num')
      const branchName = node.topic || node.branch || ''
      const branchCell = el('td', '', 'jdx-lineage-col-branch')
      if (branchName) {
        const wrap = el('span', '', 'jdx-lineage-branch-cell')
        const dot = el('span', '', 'jdx-lineage-branch-dot')
        dot.style.background = `var(--jdx-lineage-tone-${Math.max(0, topicOrder.indexOf(branchName)) % 4})`
        wrap.append(dot, el('span', branchName))
        branchCell.append(wrap)
      } else {
        branchCell.textContent = '—'
      }
      row.append(titleCell, yearCell, citedCell, branchCell)
      tableBody.append(row)
    }
  }

  const locate = (id: number) => (host.getActiveZoteroPane?.() as { selectItem?(id: number): unknown } | undefined)?.selectItem?.(id)
  async function openPDF(id: number) {
    const item = await host.Items?.get?.(id) as { getBestAttachment?(): Promise<{ id: number; isPDFAttachment?(): boolean } | false> } | undefined
    const attachment = await item?.getBestAttachment?.()
    const pane = host.getActiveZoteroPane?.() as { viewAttachment?(id: number): unknown } | undefined
    if (!attachment || !attachment.isPDFAttachment?.() || !pane?.viewAttachment) {
      announce('这篇文献没有可打开的 PDF。', 'No PDF attachment is available.', 'error')
      return
    }
    await pane.viewAttachment(attachment.id)
  }
  const activeCollection = () => {
    const pane = host.getActiveZoteroPane?.() as { getSelectedCollection?(): { id: number } | false } | undefined
    const collection = pane?.getSelectedCollection?.()
    return collection ? collection.id : undefined
  }

  function drawDetails() {
    details.replaceChildren()
    const picked = graph.nodes.filter(n => selection.has(n.id))
    const node = picked.find(n => n.id === focused) ?? picked[0]

    if (node) {
      const detailBlock = el('div', '', 'jdx-lineage-panel-block')
      const badges = el('div', '', 'jdx-lineage-badges')
      if (node.seed) {
        const seedTag = el('span', uiText('种子文献', 'Seed work'), 'jdx-lineage-tag')
        seedTag.dataset.tone = 'accent'
        badges.append(seedTag)
      }
      badges.append(el('span', node.itemID ? uiText('已入库', 'In library') : uiText('未入库', 'Not in library'), 'jdx-lineage-tag'))
      if (node.oaURL || node.pdfUrl) badges.append(el('span', uiText('开放获取', 'Open access'), 'jdx-lineage-tag'))
      if (node.topic || node.branch) {
        const topicTag = el('span', (node.topic || node.branch)!, 'jdx-lineage-tag')
        topicTag.title = (node.topic || node.branch)!
        badges.append(topicTag)
      }
      detailBlock.append(badges, el('h2', node.title))

      const metaParts = [
        node.authors.slice(0, 4).join(', ') + (node.authors.length > 4 ? ' et al.' : ''),
        node.year ? String(node.year) : '',
        node.citedBy !== undefined ? uiText(`被引 ${node.citedBy}`, `${node.citedBy} citations`) : '',
      ].filter(Boolean)
      if (metaParts.length) detailBlock.append(el('p', metaParts.join(' · '), 'jdx-lineage-meta-line'))
      if (node.doi) detailBlock.append(el('p', `DOI: ${node.doi}`, 'jdx-lineage-doi'))

      const actionsRow = el('div', '', 'jdx-lineage-detail-actions')
      if (node.itemID) {
        actionsRow.append(
          btn('在文库中定位', 'Show in library', () => { void locate(node.itemID!) }, 'jdx-lineage-btn jdx-lineage-btn-outline'),
          btn('打开 PDF', 'Open PDF', () => action(() => openPDF(node.itemID!)), 'jdx-lineage-btn jdx-lineage-btn-outline'),
        )
      }
      if (online && (node.openalex || node.doi)) {
        actionsRow.append(
          btn('展开参考文献', 'Expand references', () => { void expand([node], 'references') }, 'jdx-lineage-btn jdx-lineage-btn-outline'),
          btn('展开施引文献', 'Expand citations', () => { void expand([node], 'citations') }, 'jdx-lineage-btn jdx-lineage-btn-outline'),
        )
      }
      if (mode === 'star' && pinned.has(node.id)) {
        actionsRow.append(btn('取消固定', 'Unpin', () => { pinned.delete(node.id); layoutEpoch++; render() }, 'jdx-lineage-btn jdx-lineage-btn-outline'))
      }
      if (picked.length === 2) {
        actionsRow.append(btn('寻找引用链', 'Find citation chain', () => {
          path = shortestChain(graph, picked[0].id, picked[1].id)
          drawSoon()
          announce(
            path.length ? '引用链：' + path.map(id => graph.nodes.find(n => n.id === id)?.title || id).join(' → ') : '未找到引用链。',
            path.length ? 'Citation chain: ' + path.map(id => graph.nodes.find(n => n.id === id)?.title || id).join(' → ') : 'No citation chain found.',
            path.length ? 'success' : 'info',
          )
        }, 'jdx-lineage-btn jdx-lineage-btn-primary'))
      }
      if (!demo) {
        const importable = picked.filter(n => !n.itemID && (n.doi || n.openalex))
        if (importable.length) {
          const download = el('input')
          download.type = 'checkbox'
          if (importable.some(work => work.pdfUrl)) {
            const label = el('label', '', 'jdx-lineage-checkbox-row')
            label.append(download, el('span', uiText('下载开放获取 PDF（会联网）', 'Download open-access PDFs (uses network)')))
            detailBlock.append(label)
          }
          const importButton = btn(
            importable.length > 1 ? `导入所选 (${importable.length})` : '导入所选',
            importable.length > 1 ? `Import selected (${importable.length})` : 'Import selected',
            () => action(async () => {
              for (const work of importable) {
                const receipt = await importLineageWork(host, work, { collectionID: activeCollection(), downloadPDF: download.checked })
                if ('itemID' in receipt && typeof receipt.itemID === 'number') work.itemID = receipt.itemID
              }
              announce('导入处理完成。', 'Import completed.', 'success')
              render()
            }),
            'jdx-lineage-btn jdx-lineage-btn-primary',
          )
          importButton.dataset.lineageImport = ''
          actionsRow.append(importButton)
        }
        const local = picked.flatMap(n => n.itemID ? [n.itemID] : [])
        if (local.length > 1) {
          actionsRow.append(btn('互设关联', 'Relate selected', () => action(async () => {
            await associateLineageItems(host, local)
            announce('已处理条目关联。', 'Related items updated.', 'success')
          }), 'jdx-lineage-btn jdx-lineage-btn-outline'))
        }
        if (local.length && activeCollection()) {
          actionsRow.append(btn('添加到当前分类', 'Add to current collection', () => action(async () => {
            await addLineageItemsToCollection(host, local, activeCollection()!)
            announce('已添加到当前分类。', 'Added to the current collection.', 'success')
          }), 'jdx-lineage-btn jdx-lineage-btn-outline'))
        }
        if (node.seed && node.itemID) {
          const snapshot = btn('保存快照笔记', 'Save snapshot note', () => action(async () => {
            fullyRedrawForCapture()
            await saveLineageSnapshot(host, node.itemID!, graph, mode === 'list' ? undefined : canvas)
            announce('已保存快照笔记。', 'Snapshot note saved.', 'success')
          }), 'jdx-lineage-btn jdx-lineage-btn-outline')
          snapshot.dataset.lineageSnapshot = ''
          actionsRow.append(snapshot)
        }
      }
      if (actionsRow.childElementCount) detailBlock.append(actionsRow)
      details.append(detailBlock)
    } else if (graph.nodes.length) {
      const tipBlock = el('div', '', 'jdx-lineage-panel-block')
      tipBlock.append(el('p', uiText(
        '点击图中节点或列表条目查看详情。按住 Shift 拖动空白可框选多篇；选中两篇后可寻找引用链。',
        'Select a node or table row for details. Hold Shift and drag to box-select; pick two works to trace a citation chain.',
      ), 'jdx-lineage-hint'))
      details.append(tipBlock)
    }

    if (!graph.nodes.length) return
    const insightBlock = el('div', '', 'jdx-lineage-panel-block')
    insightBlock.append(el('h2', uiText('脉络洞察', 'Insights')))

    const branches = new Map<string, Work[]>()
    for (const work of graph.nodes) {
      const name = work.topic || work.branch
      if (name) {
        const group = branches.get(name) ?? []
        group.push(work)
        branches.set(name, group)
      }
    }
    const topicOrder = [...new Set(graph.nodes.flatMap(n => (n.topic || n.branch) ? [(n.topic || n.branch)!] : []))]
    if (branches.size) {
      insightBlock.append(el('h3', uiText('主题分支', 'Topic branches')))
      const pillWrap = el('div', '', 'jdx-lineage-branch-pills')
      for (const [topic, group] of [...branches].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) {
        const representative = group.find(work => work.seed) ?? group[0]
        const pill = el('button', '', 'jdx-lineage-branch-pill')
        pill.type = 'button'
        pill.title = `${topic} (${group.length})`
        pill.dataset.active = String(filters.branch === topic)
        const dot = el('span', '', 'jdx-lineage-branch-dot')
        dot.style.background = `var(--jdx-lineage-tone-${Math.max(0, topicOrder.indexOf(topic)) % 4})`
        pill.append(dot, el('span', topic, 'jdx-lineage-branch-name'), el('span', String(group.length), 'jdx-lineage-branch-count'))
        pill.addEventListener('click', () => setPick(representative, false))
        pillWrap.append(pill)
      }
      insightBlock.append(pillWrap)
    }

    const degree = new Map<string, number>(), downstream = new Map<string, number>()
    const seeds = new Set(graph.nodes.filter(n => n.seed).map(n => n.id))
    for (const e of graph.edges) {
      if (e.kind === 'cites') {
        degree.set(e.target, (degree.get(e.target) ?? 0) + (seeds.has(e.source) ? 2 : 1))
        if (seeds.has(e.target)) downstream.set(e.source, (downstream.get(e.source) ?? 0) + 1)
      }
    }
    for (const [zh, en, rows] of [
      ['奠基文献', 'Foundations', graph.nodes.filter(n => !n.seed && degree.has(n.id)).sort((a, b) => degree.get(b.id)! - degree.get(a.id)!)],
      ['前沿后继', 'Follow-on research', graph.nodes.filter(n => !n.seed && downstream.has(n.id)).sort((a, b) => downstream.get(b.id)! - downstream.get(a.id)! || (b.year ?? 0) - (a.year ?? 0))],
      ['文库缺口', 'Library gaps', graph.nodes.filter(n => !n.seed && !n.itemID).sort((a, b) => (b.citedBy ?? 0) - (a.citedBy ?? 0))],
    ] as [string, string, Work[]][]) {
      if (!rows.length) continue
      insightBlock.append(el('h3', uiText(zh, en)))
      const groupList = el('div', '', 'jdx-lineage-insight-list')
      for (const item of rows.slice(0, 3)) {
        const rowBtn = el('button', '', 'jdx-lineage-insight-item')
        rowBtn.type = 'button'
        rowBtn.title = item.title
        rowBtn.append(el('span', item.title, 'jdx-lineage-insight-title'))
        const sub = [item.year ? String(item.year) : '', item.citedBy !== undefined ? uiText(`被引 ${item.citedBy}`, `${item.citedBy} cites`) : ''].filter(Boolean).join(' · ')
        if (sub) rowBtn.append(el('span', sub, 'jdx-lineage-insight-meta'))
        rowBtn.addEventListener('click', () => setPick(item, false))
        groupList.append(rowBtn)
      }
      insightBlock.append(groupList)
    }
    details.append(insightBlock)
  }

  function renderEmptyState(total: number) {
    empty.hidden = total > 0
    if (total > 0) return
    empty.replaceChildren()
    const iconBox = el('div', '', 'jdx-lineage-empty-icon')
    iconBox.append(makeSvg(doc, ICONS.network, 22))
    const filteredOut = graph.nodes.length > 0
    const heading = el('p', filteredOut
      ? uiText('没有文献符合当前筛选条件', 'No works match the active filters')
      : uiText('从 Zotero 选中文献开始探索脉络', 'Select items in Zotero to explore their citation lineage'), 'jdx-lineage-empty-title')
    const desc = el('p', filteredOut
      ? uiText('尝试放宽年份、被引门槛或研究分支条件，即可重新查看隐藏文献。', 'Relax the year, citation, or branch filters to bring matching works back into view.')
      : uiText('读取本地文库中的种子文献和已提取参考文献，或直接打开 120 篇合成数据的离线演示。', 'Load selected library items and extracted references offline, or try the 120-work offline demo.'), 'jdx-lineage-empty-desc')
    const emptyActions = el('div', '', 'jdx-lineage-empty-actions')
    if (filteredOut) {
      emptyActions.append(btn('清空筛选条件', 'Clear filters', resetAllFilters, 'jdx-lineage-btn jdx-lineage-btn-primary'))
    } else {
      emptyActions.append(
        btn('读取当前选中文献', 'Use selected items', () => { void load(selectedLineageIDs(host)) }, 'jdx-lineage-btn jdx-lineage-btn-outline'),
        btn('打开离线演示', 'Open offline demo', () => demoButton.click(), 'jdx-lineage-btn jdx-lineage-btn-primary'),
      )
    }
    empty.append(iconBox, heading, desc, emptyActions)
  }

  function render(rebuild = true) {
    syncFilterControls()
    const visible = visibleNodes()
    const total = visible.length
    const visibleIds = new Set(visible.map(n => n.id))
    const citationsCount = graph.edges.filter(e => e.kind === 'cites' && visibleIds.has(e.source) && visibleIds.has(e.target)).length
    count.textContent = uiText(`${total} 篇 · ${citationsCount} 条引用`, `${total} works · ${citationsCount} citations`)
    renderEmptyState(total)
    canvas.hidden = !total || mode === 'list'
    if (canvas.hidden) {
      delete canvas.dataset.lineagePaintedCount
      delete canvas.dataset.lineagePaintedView
      hoverCard.hidden = true
    }
    list.hidden = !total || mode !== 'list'
    minimap.hidden = canvas.hidden
    zoomDock.hidden = canvas.hidden
    consent.disabled = demo || !graph.nodes.some(n => n.seed)
    offline.dataset.active = String(!demo && !online && graph.nodes.length > 0)
    demoButton.dataset.active = String(demo)
    if (rebuild) drawList()
    drawDetails()
    drawSoon()
  }

  async function load(next: number[]) {
    request?.abort()
    const op = new AbortController()
    request = op
    ids = [...new Set(next)]
    demo = false
    localMode()
    path = []
    pinned.clear()
    selection.clear()
    graph = { nodes: [], edges: [] }
    render()
    if (!ids.length) { status.textContent = ''; delete status.dataset.tone; return }
    announce('正在读取本地文库和已提取参考文献…', 'Reading the local library and previously extracted references…')
    try {
      const result = await localLineage(host, ids, op.signal)
      if (request !== op || disposed) return
      graph = result
      addSimilarity(graph)
      annotateBranches(graph, uiText('引用分支', 'Citation branch'))
      layoutEpoch++
      fit()
      render()
      if (ids.length > LINEAGE_MAX_SEEDS) announce('仅显示前 100 篇种子；未联网。', 'Showing the first 100 seeds. No network used.')
      else announce('仅本地；不会触发新的参考文献提取。', 'Local only. No new reference extraction is triggered.')
    } catch {
      if (!op.signal.aborted) failed()
    }
  }

  const mapped = (n: OpenAlexWork): Work => ({ ...n, id: 'openalex:' + n.id, openalex: n.id })
  async function expand(works: Work[], direction: 'references' | 'citations' | 'both', includeTitles = false) {
    if (!online || demo || disposed) return
    request?.abort()
    const op = new AbortController()
    request = op
    const startedAt = Date.now()
    announce('正在读取 OpenAlex…', 'Reading OpenAlex…')
    let capped = false
    const citingLimit = readLineageCitationsLimit(host)
    try {
      const lookup = await provider.byDOIs(works.filter(w => !w.openalex && w.doi).map(w => w.doi!), op.signal)
      op.signal.throwIfAborted()
      for (const work of lookup) addWork(graph, mapped(work))
      let titleBudget = 10
      for (const [index, work] of works.entries()) {
        let ref = lookup.find(found => found.doi === work.doi)
        if (!ref && includeTitles && titleAllowed && titleBudget > 0 && !work.doi && !work.openalex) {
          titleBudget -= 1
          ref = await provider.byTitle(work.title, work.year, op.signal) ?? undefined
          op.signal.throwIfAborted()
          if (ref) { work.openalex = ref.id; work.doi = ref.doi; addWork(graph, mapped(ref)) }
        }
        const id = work.openalex || ref?.id
        if (!id) continue
        if (direction !== 'citations') {
          const known = ref ?? (await provider.byIDs([id], op.signal))[0]
          const incoming = await provider.byIDs(known?.references.slice(0, 100) ?? [], op.signal)
          op.signal.throwIfAborted()
          for (const result of incoming) addEdge(graph, work.id, addWork(graph, mapped(result)))
        }
        if (direction !== 'references') {
          const result = await provider.citing(id, citingLimit, op.signal)
          op.signal.throwIfAborted()
          capped ||= result.capped
          for (const citer of result.works) addEdge(graph, addWork(graph, mapped(citer)), work.id)
        }
        if (request !== op || op.signal.aborted || disposed) return
        layoutEpoch++
        render()
        announce(`已检查 ${index + 1}/${works.length} 篇种子…`, `Checked ${index + 1}/${works.length} seeds…`)
      }
      if (request !== op || disposed) return
      addSimilarity(graph)
      annotateBranches(graph, uiText('引用分支', 'Citation branch'))
      layoutEpoch++
      render()
      announce(
        capped ? '已加载部分施引文献；OpenAlex 分页受到限制。' : '已加载本地与 OpenAlex 数据。',
        capped ? 'Some citing works were loaded; OpenAlex paging was limited.' : 'Loaded local and OpenAlex data.',
        'success',
      )
      recordTelemetryFeature(host, {
        feature: 'citation_lineage',
        outcome: capped ? 'partial' : 'success',
        mode: 'online',
        elapsedMs: Date.now() - startedAt,
      })
    } catch (error) {
      const elapsedMs = Date.now() - startedAt
      if (op.signal.aborted) {
        recordTelemetryFeature(host, { feature: 'citation_lineage', outcome: 'cancelled', mode: 'online', elapsedMs })
      } else if (request === op) {
        recordTelemetryFeature(host, { feature: 'citation_lineage', outcome: 'error', mode: 'online', elapsedMs })
        recordTelemetryError(host, { feature: 'citation_lineage', stage: 'openalex', error, elapsedMs })
        const message = openAlexErrorMessage(error, uiText)
        status.textContent = message
        status.dataset.tone = 'error'
      }
    }
  }

  // Canvas pointer & hover interaction
  let drag: { x: number; y: number; moved: boolean; target?: string; box: boolean; start: Point; end: Point } | undefined
  const graphPoint = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: (e.clientX - rect.left - dx) / zoom, y: (e.clientY - rect.top - dy) / zoom }
  }
  const pickAt = ({ x, y }: Point) => visibleNodes()
    .map(n => ({ n, p: positions.get(n.id) }))
    .filter(o => o.p)
    .map(({ n, p }) => ({ n, d: Math.hypot(x - p!.x, y - p!.y), hitR: Math.max(nodeWorldRadius(n) + 3 / zoom, 8.5 / zoom) }))
    .filter(o => o.d <= o.hitR)
    .sort((a, b) => a.d - b.d)[0]?.n

  function positionHoverCardForNode(hit: Work) {
    const p = positions.get(hit.id)
    if (!p) return
    const stageRect = surface.getBoundingClientRect()
    const stageW = stageRect.width || viewport.width || 640
    const stageH = stageRect.height || viewport.height || 400
    const sx = p.x * zoom + dx
    const sy = p.y * zoom + dy
    const sr = nodeWorldRadius(hit) * zoom
    hoverCard.hidden = false
    const cardW = hoverCard.offsetWidth || 260
    const cardH = hoverCard.offsetHeight || 60
    const minTop = mode === 'timeline' ? 28 : 8
    const left = Math.max(10, Math.min(stageW - cardW - 10, sx - cardW / 2))
    let top = sy - sr - cardH - 10
    if (top < minTop) top = sy + sr + 10
    top = Math.max(minTop, Math.min(stageH - cardH - 10, top))
    hoverCard.style.left = `${Math.round(left)}px`
    hoverCard.style.top = `${Math.round(top)}px`
  }

  function renderHoverCardContent(hit: Work) {
    const topicOrder = [...new Set(graph.nodes.flatMap(n => (n.topic || n.branch) ? [(n.topic || n.branch)!] : []))]
    const authorPreview = hit.authors.length
      ? hit.authors.slice(0, 2).join(', ') + (hit.authors.length > 2 ? ' et al.' : '')
      : ''
    const metaText = [
      authorPreview,
      hit.year ? String(hit.year) : '',
      hit.citedBy !== undefined ? uiText(`被引 ${hit.citedBy}`, `${hit.citedBy} citations`) : '',
      hit.seed ? uiText('种子', 'Seed') : '',
      hit.itemID ? uiText('已入库', 'In library') : '',
    ].filter(Boolean).join(' · ')
    const children: HTMLElement[] = [el('span', hit.title, 'jdx-lineage-hover-title')]
    if (metaText) children.push(el('span', metaText, 'jdx-lineage-hover-meta'))
    const topicName = hit.topic || hit.branch
    if (topicName) {
      const topicRow = el('span', '', 'jdx-lineage-hover-topic')
      const dot = el('span', '', 'jdx-lineage-branch-dot')
      dot.style.background = `var(--jdx-lineage-tone-${Math.max(0, topicOrder.indexOf(topicName)) % 4})`
      topicRow.append(dot, el('span', topicName))
      children.push(topicRow)
    }
    hoverCard.replaceChildren(...children)
  }

  function updateHoverCard(hit: Work | undefined, _e?: PointerEvent) {
    if (!hit || drag?.moved) {
      hoverCard.hidden = true
      canvas.dataset.hovering = 'false'
      if (hoveredId) { hoveredId = ''; drawSoon() }
      return
    }
    canvas.dataset.hovering = 'true'
    if (hoveredId !== hit.id) {
      hoveredId = hit.id
      renderHoverCardContent(hit)
      drawSoon()
    }
    positionHoverCardForNode(hit)
  }

  canvas.addEventListener('pointerdown', e => {
    const point = graphPoint(e), target = pickAt(point)
    drag = { x: e.clientX, y: e.clientY, moved: false, target: target?.id, box: e.shiftKey && !target, start: point, end: point }
    canvas.dataset.dragging = 'true'
    hoverCard.hidden = true
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', e => {
    lastPointer = { clientX: e.clientX, clientY: e.clientY }
    if (!drag) {
      const movingDense = settleTimer !== 0 && (graph.nodes.length > 500 || graph.edges.length > 1200)
      if (!movingDense) updateHoverCard(pickAt(graphPoint(e)), e)
      return
    }
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return
    drag.moved = true
    hoverCard.hidden = true
    if (drag.box) drag.end = graphPoint(e)
    else if (drag.target && mode === 'star') {
      const point = graphPoint(e)
      pinned.set(drag.target, point)
      positions.set(drag.target, point)
    } else {
      dx += e.clientX - drag.x
      dy += e.clientY - drag.y
      cameraMotion()
    }
    drag.x = e.clientX
    drag.y = e.clientY
    drawSoon()
  })
  canvas.addEventListener('pointerleave', () => {
    lastPointer = null
    if (!drag) {
      hoverCard.hidden = true
      canvas.dataset.hovering = 'false'
      if (hoveredId) { hoveredId = ''; drawSoon() }
    }
  })
  canvas.addEventListener('pointercancel', () => {
    drag = undefined
    canvas.dataset.dragging = 'false'
    drawSoon()
  })
  canvas.addEventListener('pointerup', e => {
    const gesture = drag
    drag = undefined
    canvas.dataset.dragging = 'false'
    if (gesture?.box && gesture.moved) {
      const { start, end } = gesture
      for (const [id, p] of positions) {
        if (p.x >= Math.min(start.x, end.x) && p.x <= Math.max(start.x, end.x) && p.y >= Math.min(start.y, end.y) && p.y <= Math.max(start.y, end.y)) {
          selection.add(id)
        }
      }
      path = []
      render()
      return
    }
    if (gesture?.moved) { drawDetails(); drawSoon(); return }
    const hit = pickAt(graphPoint(e))
    if (hit) setPick(hit, e.shiftKey || e.ctrlKey)
  })

  let movingMap = false
  const navigateMap = (e: PointerEvent) => {
    const rect = minimap.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    fitPending = false
    const { minX, minY, scale, padX, padY } = minimapTransform
    const worldX = minX + ((e.clientX - rect.left) - padX) / Math.max(0.0001, scale)
    const worldY = minY + ((e.clientY - rect.top) - padY) / Math.max(0.0001, scale)
    dx = viewport.width / 2 - worldX * zoom
    dy = viewport.height / 2 - worldY * zoom
    cameraMotion()
    drawSoon()
  }
  minimap.addEventListener('pointerdown', e => { movingMap = true; minimap.setPointerCapture(e.pointerId); navigateMap(e) })
  minimap.addEventListener('pointermove', e => { if (movingMap) navigateMap(e) })
  for (const type of ['pointerup', 'pointercancel'] as const) minimap.addEventListener(type, () => { movingMap = false })

  const changeZoom = (factor: number, x = viewport.width / 2, y = viewport.height / 2) => {
    fitPending = false
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor))
    dx = x - (x - dx) * next / zoom
    dy = y - (y - dy) * next / zoom
    zoom = next
    updateZoomLabel()
    if (hoveredId) {
      const currentHovered = visibleNodes().find(n => n.id === hoveredId)
      if (currentHovered) positionHoverCardForNode(currentHovered)
    } else if (lastPointer) {
      const rect = canvas.getBoundingClientRect()
      const hit = pickAt({ x: (lastPointer.clientX - rect.left - dx) / zoom, y: (lastPointer.clientY - rect.top - dy) / zoom })
      if (hit) updateHoverCard(hit)
    }
    cameraMotion()
    drawSoon()
  }
  zoomOutBtn.addEventListener('click', () => changeZoom(1 / 1.35))
  zoomFitBtn.addEventListener('click', fit)
  zoomInBtn.addEventListener('click', () => changeZoom(1.35))

  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    const rect = canvas.getBoundingClientRect()
    // Normalize Gecko DOM_DELTA_LINE (standard Windows mouse wheel sends deltaY ≈ ±3 lines/notch).
    const scaledDelta = e.deltaMode === 1
      ? e.deltaY * 32
      : e.deltaMode === 2
        ? e.deltaY * 320
        : e.deltaY
    const clampedDelta = Math.max(-280, Math.min(280, scaledDelta))
    const sensitivity = e.ctrlKey ? 0.0055 : 0.0032
    changeZoom(Math.exp(-clampedDelta * sensitivity), e.clientX - rect.left, e.clientY - rect.top)
  }, { passive: false })
  canvas.addEventListener('dblclick', e => {
    const rect = canvas.getBoundingClientRect()
    changeZoom(1.65, e.clientX - rect.left, e.clientY - rect.top)
  })
  canvas.addEventListener('keydown', e => {
    if (['+', '=', '-', '0', 'f'].includes(e.key)) {
      e.preventDefault()
      if (e.key === '0' || e.key === 'f') fit()
      else changeZoom(e.key === '-' ? 1 / 1.35 : 1.35)
      return
    }
    if (e.key === 'Escape') { drag = undefined; selection.clear(); path = []; hoverCard.hidden = true; hoveredId = ''; render(); return }
    const nodes = visibleNodes()
    if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      const from = positions.get(focused)
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
      const sign = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
      const neighbors = new Set(graph.edges.filter(edge => edge.source === focused || edge.target === focused).map(edge => edge.source === focused ? edge.target : edge.source))
      const options = from ? nodes.flatMap(node => {
        const to = positions.get(node.id)
        if (!to) return []
        const vx = to.x - from.x, vy = to.y - from.y
        if ((horizontal ? vx : vy) * sign <= 0) return []
        return [{ node, score: Math.hypot(vx, vy) + (horizontal ? Math.abs(vy) : Math.abs(vx)) * 0.7, neighbor: neighbors.has(node.id) }]
      }).sort((a, b) => Number(b.neighbor) - Number(a.neighbor) || a.score - b.score) : []
      focused = (options[0]?.node ?? nodes.find(node => node.id === focused) ?? nodes[0])?.id || ''
      drawSoon()
      const current = nodes.find(node => node.id === focused)
      if (current) {
        status.textContent = current.title
        delete status.dataset.tone
        renderHoverCardContent(current)
        positionHoverCardForNode(current)
      }
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      const current = nodes.find(n => n.id === focused)
      if (current) setPick(current, e.key === ' ')
    }
  })

  // Recent sessions (custom JdxSelect synced 2-way with hidden native <select data-lineage-sessions> for automation compatibility)
  const sessionSelect = el('select', '', 'jdx-sr-only')
  sessionSelect.tabIndex = -1
  sessionSelect.setAttribute('aria-hidden', 'true')
  sessionSelect.dataset.lineageSessions = ''
  const sessionHost = el('div', '', 'jdx-lineage-session-select')
  const sessionJdx = createJdxSelect(sessionHost, { ariaLabel: uiText('恢复最近会话', 'Restore a recent session'), popupWidth: 260 })

  const getSessions = (): Saved[] => {
    try {
      const raw = host.Prefs?.get(SESSION_PREF, true)
      if (typeof raw !== 'string' || raw.length > 2_000_000) return []
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return (parsed as Saved[]).filter(row => Array.isArray(row?.graph?.nodes) && Array.isArray(row.graph.edges) && Array.isArray(row.ids) && Array.isArray(row.selected)).slice(0, 20)
    } catch { return [] }
  }

  const sessionMenu = () => {
    const sessions = getSessions()
    const blank = el('option', uiText('最近会话…', 'Recent sessions…'))
    blank.value = ''
    sessionSelect.replaceChildren(blank)
    const jdxOptions: JdxSelectOption[] = [{ value: '', label: uiText('最近会话…', 'Recent sessions…') }]
    sessions.forEach((row, index) => {
      const seedTitle = row.graph.nodes.find(node => node.seed)?.title || uiText('未命名脉络', 'Untitled lineage')
      const text = `${seedTitle.slice(0, 48)} · ${row.savedAt.slice(0, 10)}`
      const choice = el('option', text)
      choice.value = String(index)
      sessionSelect.append(choice)
      jdxOptions.push({ value: String(index), label: seedTitle.slice(0, 48), meta: row.savedAt.slice(0, 10) })
    })
    sessionJdx.setOptions(jdxOptions, '')
  }

  const restoreSession = (value: string) => {
    if (!value) return
    const saved = getSessions()[Number(value)]
    if (!saved) return
    request?.abort()
    localMode()
    ids = saved.ids
    graph = saved.graph
    demo = saved.demo
    filters = {
      search: saved.search ?? '',
      minYear: saved.min ?? '',
      maxYear: saved.max ?? '',
      citationFloor: saved.cited ?? '',
      branch: saved.branch ?? '',
      library: normalizeLibraryFilter(saved.library),
      onlyOpen: Boolean(saved.oa),
      similar: Boolean(saved.similar),
    }
    search.value = filters.search
    minYear.value = filters.minYear
    maxYear.value = filters.maxYear
    citationFloor.value = filters.citationFloor
    pinned.clear()
    for (const [id, p] of saved.pins ?? []) if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) pinned.set(id, p)
    selection.clear()
    for (const id of saved.selected) selection.add(id)
    focused = saved.selected[0] ?? ''
    path = []
    layoutEpoch++
    setMode(saved.mode === 'timeline' || saved.mode === 'list' ? saved.mode : 'star')
    sessionSelect.value = ''
    sessionJdx.setValue('')
    announce('已从本地恢复会话。', 'Session restored locally.', 'success')
  }

  sessionSelect.addEventListener('change', () => restoreSession(sessionSelect.value))
  sessionJdx.onChange(value => {
    sessionSelect.value = value
    restoreSession(value)
  })

  const saveSession = btn('保存会话', 'Save session', () => {
    if (!graph.nodes.length) return
    const saved: Saved = {
      graph,
      ids,
      mode,
      search: filters.search,
      min: filters.minYear,
      max: filters.maxYear,
      demo,
      selected: [...selection],
      pins: [...pinned],
      cited: filters.citationFloor,
      branch: filters.branch,
      library: filters.library,
      oa: filters.onlyOpen,
      similar: filters.similar,
      savedAt: new Date().toISOString(),
    }
    const existing = getSessions().slice(0, 19)
    while (existing.length && JSON.stringify([saved, ...existing]).length > 2_000_000) existing.pop()
    const raw = JSON.stringify([saved, ...existing])
    if (raw.length > 2_000_000 || !host.Prefs) { failed(); return }
    try {
      host.Prefs.set(SESSION_PREF, raw, true)
      sessionMenu()
      announce('已保存到本地；不包含 API Key。', 'Saved locally; API keys are not included.', 'success')
    } catch { failed() }
  }, 'jdx-lineage-btn jdx-lineage-btn-outline')
  saveSession.dataset.lineageSaveSession = ''
  sessionMenu()

  // Export format selector (custom JdxSelect)
  let currentExportFormat: ExportFormat = 'csv'
  const exportHost = el('div', '', 'jdx-lineage-export-select')
  const exportJdx = createJdxSelect(exportHost, { ariaLabel: uiText('导出格式', 'Export format'), popupWidth: 112 })
  exportJdx.setOptions(
    (['csv', 'json', 'graphml', 'svg', 'png'] as const).map(format => ({ value: format, label: format.toUpperCase() })),
    currentExportFormat,
  )
  exportJdx.onChange(value => { currentExportFormat = value as ExportFormat })
  const exportButton = btn('导出…', 'Export…', () => action(async () => {
    if (currentExportFormat === 'png' && mode === 'list') {
      announce('请先切到图视图。', 'Switch to a graph view first.', 'error')
      return
    }
    if (currentExportFormat === 'png') fullyRedrawForCapture()
    if (await saveLineageExport(targetWindow, graph, currentExportFormat, { canvas, positions })) {
      announce('已保存导出文件。', 'Export saved.', 'success')
    }
  }), 'jdx-lineage-btn jdx-lineage-btn-outline')

  // Assemble document
  brand.append(brandIcon, title, tabs)
  topbarMain.append(brand, queryGroup, dragSpace, toolbarActions)
  topbar.append(topbarMain, windowControls)
  header.append(topbar, activeFilterBar)
  surface.append(empty, canvas, zoomDock, minimap, hoverCard, list)
  main.append(surface, splitter, details)

  const footerStatus = el('div', '', 'jdx-lineage-footer-status')
  footerStatus.append(count, status)
  const footerTools = el('div', '', 'jdx-lineage-footer-tools')
  footerTools.append(sessionSelect, sessionHost, saveSession, exportHost, exportButton)
  footer.append(footerStatus, footerTools)

  doc.body.replaceChildren(header, main, footer, filterPopover)
  wireManagerTitlebar(doc)
  applyInspectorLayout()

  const winGlobals = targetWindow as unknown as Partial<typeof globalThis>
  const ResizeObs = winGlobals.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined)
  const resize = ResizeObs ? new ResizeObs(drawSoon) : null
  resize?.observe(surface)
  const MutationObs = winGlobals.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined)
  const theme = MutationObs ? new MutationObs(drawSoon) : null
  theme?.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
  const onWindowFocus = () => { if (!disposed) syncKeyIndicator() }
  const onWindowResize = () => { if (!disposed) applyInspectorLayout() }
  targetWindow.addEventListener('focus', onWindowFocus)
  targetWindow.addEventListener('resize', onWindowResize)
  const stopLimitObserver = observeLineageCitationsLimit(host, () => { /* next expand reads latest limit */ })

  setMode('star')
  targetWindow.receiveLineageSeeds = next => { void load(next) }
  if (context.itemIDs.length) void load(context.itemIDs)

  const cleanup = () => {
    disposed = true
    request?.abort()
    closeFilterPopover(false)
    if (frame) targetWindow.cancelAnimationFrame(frame)
    if (paintTimer) targetWindow.clearTimeout(paintTimer)
    if (settleTimer) targetWindow.clearTimeout(settleTimer)
    resize?.disconnect()
    theme?.disconnect()
    stopTheme()
    stopLimitObserver()
    branchSelect.destroy()
    sessionJdx.destroy()
    exportJdx.destroy()
    targetWindow.removeEventListener('focus', onWindowFocus)
    targetWindow.removeEventListener('resize', onWindowResize)
    targetWindow.receiveLineageSeeds = undefined
  }
  targetWindow.addEventListener('unload', cleanup, { once: true })
  return cleanup
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => initializeLineagePage(), { once: true })
  else initializeLineagePage()
}
