import { describe, expect, it } from 'vitest'
import { capacitySlices, chunkTranslationDocument, tokenCost } from './translation-chunks'
import type { PdfTextDocument } from './pdf-document'

describe('capacity slicing and source mapping', () => {
  it('preserves Unicode, formula atoms and exact source offsets while preferring late whitespace', () => {
    expect(capacitySlices('abcd efgh ijkl mnop', 10, text => text.length).map(row => row.text)).toEqual(['abcd efgh ', 'ijkl mnop'])
    const text = '科学😀 e\u0301! ⟦F123⟧ next. '.repeat(24)
    const slices = capacitySlices(text, 12, tokenCost)
    expect(slices.map(row => row.text).join('')).toBe(text)
    for (const slice of slices) {
      expect(slice.text).toBe(text.slice(slice.start, slice.end))
      expect(tokenCost(slice.text)).toBeLessThanOrEqual(12)
      expect(slice.text).not.toMatch(/\ud83d(?!\ude00)|(?<!\ud83d)\ude00/u)
      expect(slice.text.replace(/⟦F123⟧/gu, '')).not.toMatch(/[⟦⟧]/u)
    }
  })

  it('keeps an oversized local image intact and rejects capacities that cannot hold a formula', () => {
    const image = '![synthetic image](jdx-asset:image-123)'
    expect(capacitySlices(`a${image}b`, 1, text => text.length).map(row => row.text)).toEqual(['a', image, 'b'])
    expect(() => capacitySlices('⟦F123⟧', 1, text => text.length)).toThrow('cannot fit one source unit')
    expect(() => capacitySlices('text', NaN, tokenCost)).toThrow('cannot fit one source unit')
    expect(capacitySlices('', 0, tokenCost)).toEqual([])
  })

  it('maps overlapping and cross-page paragraphs to each slice without changing source geometry', () => {
    const document: PdfTextDocument = { source: { itemID: 1, libraryID: 1, itemKey: 'SYNTHETIC', title: 'Synthetic' },
      pages: ['abcdefghij', 'klmnop', 'qrstuvwxyz'].map((text, pageIndex) => ({ pageIndex, pageLabel: String(pageIndex + 1), lines: [],
        paragraphs: [{ id: `p${pageIndex}`, pageIndex, pageLabel: String(pageIndex + 1), text, lineIDs: [], rects: [[1, 2, 3, 4]],
          ...(pageIndex === 0 ? { formulas: { '⟦F0⟧': 'x^2' }, locations: [
            { pageIndex: 0, pageLabel: '1', rects: [[1, 2, 3, 4]] },
            { pageIndex: 1, pageLabel: '2', rects: [[5, 6, 7, 8]] },
          ] } : {}) }],
      })) }
    const original = structuredClone(document)
    const pages = chunkTranslationDocument(document, 8, text => text.length)
    const chunks = pages.flatMap(page => page.paragraphs)
    expect(chunks.map(row => row.text)).toEqual(['abcdefgh', 'ij\n\nklmn', 'op\n\nqrst', 'uvwxyz'])
    expect(chunks.map(row => row.lineIDs)).toEqual([['p0'], ['p0', 'p1'], ['p1', 'p2'], ['p2']])
    expect(chunks.map(row => row.pageIndex)).toEqual([0, 0, 1, 2])
    expect(chunks[1].locations).toEqual([
      { pageIndex: 0, pageLabel: '1', rects: [[1, 2, 3, 4]] },
      { pageIndex: 1, pageLabel: '2', rects: [[5, 6, 7, 8], [1, 2, 3, 4]] },
    ])
    expect(chunks[1].formulas).toEqual({ '⟦F0⟧': 'x^2' })
    expect(document).toEqual(original)
  })
})
