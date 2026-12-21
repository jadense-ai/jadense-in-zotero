import { describe, expect, it } from 'vitest'
import {
  buildActiveFilterChips,
  clearFilterByKey,
  computeYearPresets,
  countActivePopoverFilters,
  defaultLineageFilters,
  filterLineageWorks,
  openAlexErrorMessage,
} from './filters'
import type { Work } from './model'
import { OpenAlexError } from './openalex'

import { uiText as t } from '@/i18n/messages'

const sampleWorks: Work[] = [
  { id: 'w1', title: 'Optical Computing Foundations', authors: ['Ada Lovelace'], year: 2016, doi: '10.1000/a', citedBy: 120, topic: 'Optics', itemID: 10, oaURL: 'https://oa.example/1', seed: true },
  { id: 'w2', title: 'Laser Pulse Control', authors: ['Grace Hopper'], year: 2022, doi: '10.1000/b', citedBy: 35, topic: 'Lasers' },
  { id: 'w3', title: 'Photonic Crystals', authors: ['Marie Curie'], year: 2024, citedBy: 5, branch: 'Optics', pdfUrl: 'https://oa.example/3.pdf' },
]

describe('lineage filter helpers', () => {
  it('filters works across search, year range, citation floor, branch, library status, and open access', () => {
    const base = defaultLineageFilters()
    expect(filterLineageWorks(sampleWorks, base)).toHaveLength(3)
    expect(filterLineageWorks(sampleWorks, { ...base, search: 'hopper' }).map(w => w.id)).toEqual(['w2'])
    expect(filterLineageWorks(sampleWorks, { ...base, minYear: '2020', maxYear: '2024' }).map(w => w.id)).toEqual(['w2', 'w3'])
    expect(filterLineageWorks(sampleWorks, { ...base, citationFloor: '50' }).map(w => w.id)).toEqual(['w1'])
    expect(filterLineageWorks(sampleWorks, { ...base, branch: 'Optics' }).map(w => w.id)).toEqual(['w1', 'w3'])
    expect(filterLineageWorks(sampleWorks, { ...base, library: 'in' }).map(w => w.id)).toEqual(['w1'])
    expect(filterLineageWorks(sampleWorks, { ...base, library: 'out', onlyOpen: true }).map(w => w.id)).toEqual(['w3'])
  })

  it('tracks popover filter count separately from search and builds removable chips', () => {
    const active = {
      ...defaultLineageFilters(),
      search: 'optical',
      minYear: '2020',
      maxYear: '2024',
      citationFloor: '10',
      branch: 'Optics',
      library: 'in' as const,
      onlyOpen: true,
      similar: true,
    }
    expect(countActivePopoverFilters(active)).toBe(6)
    const chips = buildActiveFilterChips(active, t)
    expect(chips.map(c => c.key)).toEqual(['search', 'library', 'year', 'citationFloor', 'branch', 'onlyOpen', 'similar'])
    const clearedYear = clearFilterByKey(active, 'year')
    expect(clearedYear.minYear).toBe('')
    expect(clearedYear.maxYear).toBe('')
    expect(countActivePopoverFilters(clearedYear)).toBe(5)
  })

  it('anchors year presets to the latest work year in the graph', () => {
    const presets = computeYearPresets(sampleWorks, 2026)
    expect(presets).toEqual([
      { id: 'all', minYear: '', maxYear: '' },
      { id: '3y', minYear: '2022', maxYear: '2024' },
      { id: '5y', minYear: '2020', maxYear: '2024' },
      { id: '10y', minYear: '2015', maxYear: '2024' },
    ])
  })

  it('maps OpenAlex key and quota errors to distinct recovery messages', () => {
    const messages = [
      openAlexErrorMessage(new OpenAlexError('key-not-activated', 403), t),
      openAlexErrorMessage(new OpenAlexError('key-invalid', 401), t),
      openAlexErrorMessage(new OpenAlexError('daily-budget', 429), t),
    ]
    for (const message of messages) expect(message.trim().length).toBeGreaterThan(0)
    expect(new Set(messages).size).toBe(3)
  })
})
