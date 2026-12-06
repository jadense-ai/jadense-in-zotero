import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef } from 'pdf-lib'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { inspectPDFBookmarks, writePDFBookmarks } from './pdf-bookmarks-model'

const name = PDFName.of

async function syntheticPDF() {
  const document = await PDFDocument.create()
  const firstPage = document.addPage(), secondPage = document.addPage()
  document.setTitle('Synthetic original PDF')
  const context = document.context
  const root = context.obj({ Type: 'Outlines' }), rootRef = context.register(root)
  const first = context.obj({ Title: PDFHexString.fromText('初始章节'), Parent: rootRef, C: [1, 0, 0], F: 2, Dest: [firstPage.ref, 'XYZ', 0, 50, null] })
  const second = context.obj({ Title: PDFHexString.fromText('Named page'), Parent: rootRef, Dest: 'fixture' })
  const child = context.obj({ Title: PDFHexString.fromText('External link'), A: { S: 'URI', URI: PDFHexString.fromText('https://example.invalid/') } })
  const firstRef = context.register(first), secondRef = context.register(second), childRef = context.register(child)
  root.set(name('First'), firstRef); root.set(name('Last'), secondRef); root.set(name('Count'), PDFNumber.of(2))
  first.set(name('Next'), secondRef); second.set(name('Prev'), firstRef)
  first.set(name('First'), childRef); first.set(name('Last'), childRef); first.set(name('Count'), PDFNumber.of(-1))
  child.set(name('Parent'), firstRef)
  document.catalog.set(name('Outlines'), rootRef)
  document.catalog.set(name('Dests'), context.obj({ fixture: [secondPage.ref, 'Fit'] }))
  return { document, first, firstRef }
}

describe('PDF bookmark file structure', () => {
  it('reads typed arrays returned from a different realm', async () => {
    const { document } = await syntheticPDF()
    const source = await document.save()
    const foreign = runInNewContext('new Uint8Array(source)', { source }) as Uint8Array
    expect(foreign instanceof Uint8Array).toBe(false)
    expect((await inspectPDFBookmarks(foreign)).rows[0].title).toBe('初始章节')
  })

  it('preserves glyphs, metadata and opaque navigation while relinking changed headings and destinations', async () => {
    const { document, firstRef } = await syntheticPDF()
    const source = await document.save()
    const inspected = await inspectPDFBookmarks(source)
    expect(inspected.pageCount).toBe(2)
    expect(inspected.rows.map(row => [row.title, row.originalPage])).toEqual([['初始章节', 1], ['Named page', 2]])
    expect(inspected.rows[0].children[0].originalPage).toBeUndefined()
    const [left, right] = inspected.rows
    left.title = '修改后的标题'
    right.destination = 1
    left.children.push({ id: 'new-1', title: 'New local destination', destination: 2, children: [] })
    const result = await writePDFBookmarks(source, [right, left])
    expect((await inspectPDFBookmarks(source)).rows[0].title).toBe('初始章节')
    const read = await inspectPDFBookmarks(result)
    expect(read.rows.map(row => [row.title, row.originalPage])).toEqual([['Named page', 1], ['修改后的标题', 1]])
    expect(read.rows[1].children.map(row => [row.title, row.originalPage])).toEqual([['External link', undefined], ['New local destination', 2]])

    const saved = await PDFDocument.load(result)
    expect(saved.getTitle()).toBe('Synthetic original PDF')
    expect(saved.getPageCount()).toBe(2)
    const preserved = saved.context.lookup(firstRef, PDFDict)
    const dest = preserved.lookup(name('Dest'), PDFArray)
    expect(dest.get(1).toString()).toBe('/XYZ')
    expect(preserved.lookup(name('Count'), PDFNumber).asNumber()).toBe(-2)
    expect(preserved.lookup(name('F'), PDFNumber).asNumber()).toBe(2)
    expect(preserved.lookup(name('Prev'), PDFDict).lookup(name('Title'), PDFHexString).decodeText()).toBe('Named page')
    expect(preserved.lookup(name('First'), PDFDict).lookup(name('A'), PDFDict).lookup(name('S')).toString()).toBe('/URI')
    expect(preserved.get(name('Parent'))).toBeInstanceOf(PDFRef)
    expect((await inspectPDFBookmarks(await writePDFBookmarks(result, []))).rows).toEqual([])
  })

  it('blocks signed, encrypted, cyclic outlines and invalid page numbers', async () => {
    const prepared = await syntheticPDF()
    const source = await prepared.document.save()
    const { rows } = await inspectPDFBookmarks(source)
    await expect(writePDFBookmarks(source, [{ ...rows[0], destination: 3 }])).rejects.toMatchObject({ code: 'draft-invalid' })
    await expect(writePDFBookmarks(source, [rows[0], rows[0]])).rejects.toMatchObject({ code: 'draft-invalid' })
    const signed = await PDFDocument.load(source)
    signed.context.register(signed.context.obj({ Type: 'Sig', ByteRange: [0, 8, 12, 3], Contents: PDFHexString.of('AABB') }))
    const signedBytes = await signed.save()
    expect((await inspectPDFBookmarks(signedBytes)).signed).toBe(true)
    await expect(writePDFBookmarks(signedBytes, rows)).rejects.toMatchObject({ code: 'signed' })
    const cycle = await syntheticPDF()
    cycle.first.set(name('Next'), cycle.firstRef)
    await expect(inspectPDFBookmarks(await cycle.document.save())).rejects.toMatchObject({ code: 'outline-invalid' })
    const encrypted = await PDFDocument.load(source)
    encrypted.context.trailerInfo.Encrypt = encrypted.context.register(encrypted.context.obj({ Filter: 'Standard' }))
    await expect(inspectPDFBookmarks(await encrypted.save())).rejects.toMatchObject({ code: 'encrypted' })
  })
})
