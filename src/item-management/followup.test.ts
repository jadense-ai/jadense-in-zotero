import { describe, expect, it, vi } from 'vitest'
import { chineseMatchKey } from './chinese'
import { proposeCitationKeys } from './citation-keys'
import { matchCandidates } from './matching'
import type { ItemSnapshot } from './model'
import { ItemMetadataProvider, describeLookup } from './providers'
import { readDOAJArticles } from './providers/doaj'
import { normalizeRuleSettings } from './rule-settings'
import { inspectItem } from './rules'

const item = (patch: Partial<ItemSnapshot> = {}): ItemSnapshot => ({
  libraryID: 1, itemKey: 'ITEMKEY1', itemType: 'journalArticle', editable: true, title: '圖神經網路：第 2.0 版',
  firstAuthor: '王', firstAuthorName: '王麗', year: '2025', extra: '', supportedFields: ['DOI', 'language', 'date'],
  fields: { DOI: '', language: '', date: '' }, citationKey: '', ...patch,
})
const record = (patch: Record<string, unknown> = {}, id = 'a'.repeat(32)) => ({
  id,
  bibjson: {
    title: '图神经网路 第2.0版', author: [{ name: '王丽' }], year: '2025', month: '2',
    journal: { title: '合成学报', language: ['ZH'], volume: '17', number: '2' },
    start_page: '5', end_page: '10', identifier: [{ type: 'doi', id: '10.1234/synthetic' }], ...patch,
  },
})

describe('item management follow-up rules and Chinese metadata', () => {
  it('keeps per-type required and format settings independent of invalid input and type capabilities', () => {
    const fields = { DOI: 'doi:10.1234/fixture', language: 'en_us', date: '' }
    const rules = normalizeRuleSettings({ journalArticle: { required: ['DOI', 'pages', 'invalid'], doi: false, language: false }, bad: {} })
    expect(rules.journalArticle?.required).toEqual(['DOI', 'pages'])
    expect(inspectItem(item({ fields }), rules.journalArticle)).toEqual([])
    expect(inspectItem(item({ fields })).map(finding => finding.id)).toEqual(expect.arrayContaining(['doi-format', 'language-format']))
  })

  it('sends the original title and no author, year, credentials or private identifiers to the opt-in DOAJ source', async () => {
    const fetcher = vi.fn<typeof fetch>(async input => new URL(String(input)).host === 'doaj.org'
      ? Response.json({ results: [record()] }) : Response.json({ message: { items: [] } }))
    const snapshot = item({ title: '圖神經網路（第二版）', extra: 'sensitive extra' })
    expect(describeLookup(snapshot)?.providers).toEqual(['crossref'])
    const result = await new ItemMetadataProvider(fetcher).lookup(snapshot, undefined, { chineseSource: true })
    expect(result.statuses.map(value => [value.provider, value.status])).toEqual([['crossref', 'not-found'], ['doaj', 'found']])
    const [input, init] = fetcher.mock.calls.find(([input]) => new URL(String(input)).hostname === 'doaj.org')!
    expect(decodeURIComponent(new URL(String(input)).pathname)).toContain(snapshot.title)
    expect(decodeURIComponent(String(input))).not.toMatch(/王|2025|sensitive/u)
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(result.candidates[0]).toMatchObject({ provider: 'doaj', datePrecision: 'month',
      fields: { pages: '5-10', language: 'zh', date: '2025-02', DOI: '10.1234/synthetic' } })
  })

  it('requires complete Chinese identity and preserves numbers, subtitles, years and distinct authors', () => {
    const source = readDOAJArticles({ results: [record()] }, 42, 200).candidates!
    expect(chineseMatchKey('圖神經網路：第 2.0 版')).toBe(chineseMatchKey('图神经网路 第2.0版'))
    expect(matchCandidates(item(), source)[0]).toMatchObject({ confidence: 'high', hits: ['title', 'author', 'year', 'type'] })
    for (const input of [
      { title: '圖神經網路：第20版' }, { title: '圖神經網路：理論篇' }, { firstAuthorName: '王梅' }, { year: '2024' },
      { firstAuthorName: undefined },
    ]) expect(matchCandidates(item(input), source)[0].confidence).toBe('review')
    const variants = readDOAJArticles({ results: [record(), record({ year: '2024' }, 'b'.repeat(32))] }, 42, 200).candidates!
    expect(matchCandidates(item(), variants).every(match => match.confidence === 'review')).toBe(true)
  })

  it('keeps DOAJ candidates without DOI and suppresses unsafe author and journal-level language inference', () => {
    const candidate = readDOAJArticles({ results: [record({ author: [{ name: '王某1、李某2' }], identifier: [],
      journal: { language: ['ZH', 'EN'] } })] }, 4, 200).candidates?.[0]
    expect(candidate).toMatchObject({ doi: undefined, firstAuthor: '', fields: { language: undefined } })
    expect(readDOAJArticles({ results: 'invalid' }, 42, 200).status).toBe('invalid-response')
  })
})

describe('citation-key reservations', () => {
  it('generates reproducibly, with case-insensitive same-library reservations and empty keys only', () => {
    const fixture = [item({ itemKey: 'B', title: 'New paper', firstAuthor: 'Müller' }), item({ itemKey: 'A', title: 'New study', firstAuthor: 'Müller' }),
      item({ libraryID: 2, itemKey: 'A', title: 'New paper', firstAuthor: 'Müller' }), item({ libraryID: 2, itemKey: 'B', citationKey: 'keep' }),
      item({ libraryID: 2, itemKey: 'C', editable: false }), item({ libraryID: 3, itemKey: 'OTHER001' })]
    const reserved = new Map([[1, new Set(['MuLler2025New'])]])
    const project = (items: ItemSnapshot[]) => proposeCitationKeys(items, reserved).map(({ snapshot, key }) => [snapshot.libraryID, snapshot.itemKey, key])
    expect(project(fixture)).toEqual([
      [1, 'B', 'muller2025new-3'], [1, 'A', 'muller2025new-2'], [2, 'A', 'muller2025new'], [3, 'OTHER001', 'ref2025other001'],
    ])
    expect(project([...fixture].reverse()).reverse()).toEqual(project(fixture))
  })
})
