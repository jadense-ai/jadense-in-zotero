import { describe, expect, it } from 'vitest'
import { matchCandidates, mergeCandidates } from './matching'
import { managedFields, type ItemSnapshot, type MetadataCandidate } from './model'

function candidate(id: string, overrides: Partial<MetadataCandidate> = {}): MetadataCandidate {
  return { id, provider: 'crossref', recordID: id, doi: '10.1234/synthetic', title: 'Synthetic scientific evidence',
    firstAuthor: 'Example Author', year: '2026', itemType: 'journalArticle', fields: { date: '2026' },
    origins: [{ provider: 'crossref', recordID: id }], retrievedAt: 1, ...overrides }
}
const snapshot: ItemSnapshot = { libraryID: 1, itemKey: 'SYNTHETIC', itemType: 'journalArticle', editable: true,
  supportedFields: managedFields, fields: {}, title: 'Synthetic scientific evidence', firstAuthor: 'Example Author', year: '2026', extra: '' }

describe('indexed metadata matching', () => {
  it('merges canonical DOI variants into the first compatible record without mutating inputs', () => {
    const records = [candidate('first'), candidate('variant', { title: 'Another edition' }),
      candidate('enrichment', { doi: 'https://doi.org/10.1234/SYNTHETIC', fields: { date: '2026-03-07', volume: '5' }, datePrecision: 'day' }),
      candidate('variant-extra', { title: 'Another edition', fields: { issue: '2' } })]
    const original = structuredClone(records)
    const merged = mergeCandidates(records)
    expect(merged.map(row => row.id)).toEqual(['first:0', 'variant:1'])
    expect(merged[0]).toMatchObject({ fields: { date: '2026-03-07', volume: '5' }, datePrecision: 'day' })
    expect(merged[0].origins.map(row => row.recordID)).toEqual(['first', 'enrichment'])
    expect(merged[1].origins.map(row => row.recordID)).toEqual(['variant', 'variant-extra'])
    expect(records).toEqual(original)
    expect(matchCandidates(snapshot, records).every(row => row.conflicts.includes('source-disagreement'))).toBe(true)
  })

  it('keeps absent or invalid DOI records separate and retains ambiguity without a DOI match', () => {
    const records = [candidate('missing', { doi: undefined }), candidate('invalid', { doi: 'not-a-doi' }), candidate('valid')]
    expect(mergeCandidates(records)).toHaveLength(3)
    const matches = matchCandidates(snapshot, records)
    expect(matches.every(row => row.confidence === 'review' && row.conflicts.includes('multiple-candidates'))).toBe(true)
    const explicit = matchCandidates({ ...snapshot, fields: { DOI: '10.1234/SYNTHETIC' } }, records)
    expect(explicit[0]).toMatchObject({ confidence: 'high', candidate: { id: 'valid:2' } })
    expect(explicit[0].conflicts).toEqual([])
  })

  it('compares later records against enriched identities and rebuilds indexes on each call', () => {
    const records = [candidate('empty', { firstAuthor: '', year: '' }), candidate('filled'), candidate('different-year', { year: '2025' })]
    expect(mergeCandidates(records).map(row => row.origins.length)).toEqual([2, 1])
    expect(matchCandidates({ ...snapshot, fields: { DOI: '10.1234/synthetic' } }, records).every(row => row.confidence === 'review')).toBe(true)
    records.pop()
    expect(matchCandidates(snapshot, records)[0].confidence).toBe('high')
    records[1].title = 'Changed evidence'
    expect(mergeCandidates(records)).toHaveLength(2)
  })
})
