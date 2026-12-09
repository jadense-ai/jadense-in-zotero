/** Local Zotero actions. Requesting a graph never calls these mutating operations. */
import { importPaper, type ImportHost } from '@/literature-tracking/import'
import type { Paper, Receipt } from '@/literature-tracking/model'
import { normalizeDOI, publicURL } from '@/literature-tracking/papers'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

type Work = {
  id: string; title: string; authors?: readonly string[]; year?: number; doi?: string
  openAlexId?: string; openalex?: string; url?: string; oaURL?: string; pdfUrl?: string
  itemID?: number; abstract?: string; venue?: string; topic?: string; citedBy?: number; seed?: boolean
}
type Edge = { source: string; target: string; kind: string; weight?: number }
type Graph = { nodes: readonly Work[]; edges: readonly Edge[] }
type ImportOptions = { collectionID?: number; libraryID?: number; downloadPDF?: boolean }
type Format = 'csv' | 'json' | 'graphml' | 'svg' | 'png'
type Point = { x: number; y: number }
type ExportOptions = { canvas?: HTMLCanvasElement; positions?: ReadonlyMap<string, Point> }
type Item = {
  id: number; libraryID: number; deleted?: boolean; isEditable?: () => boolean; isRegularItem?: () => boolean
  addRelatedItem(item: Item): boolean | void; addToCollection(id: number): void; getCollections(): number[]
  save(): Promise<unknown>; saveTx(): Promise<unknown>; parentID?: number; setNote(note: string): void
}
type WriteHost = Omit<ImportHost, 'Items' | 'Item' | 'Attachments'> & {
  Attachments?: ImportHost['Attachments'] & { importEmbeddedImage?(input: { blob: Blob; parentItemID: number }): Promise<{ key: string }> }
  Items: { get(id: number): Item | undefined | Promise<Item | undefined> }
  Item: new (type: string) => Item
  DB?: { executeTransaction<T>(work: () => Promise<T>): Promise<T> }
}

const pendingPref = 'extensions.jadenseInZotero.lineagePendingImports'
const queues = new WeakMap<object, Promise<unknown>>()
const isID = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
// eslint-disable-next-line no-control-regex -- Strip invalid XML control characters from exported and imported text.
const boundedText = (s: string, max: number) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max)
const xml = (s: unknown) => boundedText(String(s ?? ''), 100_000).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const hostView = (host: ZoteroLike) => host as unknown as WriteHost

export function workToLineagePaper(work: Work): Paper {
  const doi = normalizeDOI(work.doi ?? (work.id.startsWith('doi:') ? work.id : ''))
  // eslint-disable-next-line no-control-regex -- A DOI must not contain request separators or control characters.
  const validDoi = /^10\.\d{4,9}\/[^\s?#\u0000-\u001f]+$/.test(doi) ? doi : ''
  const alex = (work.openAlexId ?? work.openalex ?? work.id).match(/^(?:https:\/\/openalex\.org\/|openalex:)?(W[1-9]\d{0,19})$/i)?.[1].toUpperCase() ?? ''
  const title = boundedText(work.title, 5000)
  if (!title || !(validDoi || alex)) throw new Error(uiText('缺少可核对的 DOI 或 OpenAlex ID，无法安全去重导入。', 'A verified DOI or OpenAlex ID is needed for duplicate-safe import.'))
  const doiURL = validDoi ? 'https://doi.org/' + validDoi.split('/').map(encodeURIComponent).join('/') : ''
  const alexURL = alex ? 'https://openalex.org/' + alex : ''
  const published = Number.isInteger(work.year) && work.year! >= 1000 && work.year! <= 9999 ? String(work.year) : ''
  const url = publicURL(work.url) || doiURL || alexURL
  const pdf = publicURL(work.pdfUrl)
  const origins: NonNullable<Paper['origins']> = []
  if (alex) origins.push({ source: 'openalex', id: alex, url: alexURL })
  if (validDoi) origins.push({ source: 'crossref', id: validDoi, url: doiURL })
  return {
    id: alex || validDoi, version: '1', title, authors: (work.authors ?? []).slice(0, 100).map(a => boundedText(a, 350)).filter(Boolean),
    published, updated: '', datePrecision: 'year', itemType: 'journalArticle', dateKind: 'published',
    abstract: boundedText(work.abstract ?? '', 20_000), journal: boundedText(work.venue ?? '', 1000), doi: validDoi,
    url, pdf, origins, fullTexts: pdf && alex ? [{ source: 'openalex', kind: 'pdf', url: pdf }] : [], oa: pdf || publicURL(work.oaURL) ? 'open' : 'unknown',
  }
}

function readPending(host: ZoteroLike): string[] {
  const raw = host.Prefs?.get(pendingPref, true)
  if (raw === undefined || raw === null || raw === '') return []
  const values: unknown = typeof raw === 'string' && raw.length < 200_000 ? JSON.parse(raw) : null
  if (!Array.isArray(values) || !values.every(v => typeof v === 'string' && v.length < 3000)) throw new Error(uiText('导入记录不可读，未写入文库。', 'Import journal is unreadable; library unchanged.'))
  return values
}

async function writeImport(host: ZoteroLike, work: Work, options: ImportOptions): Promise<Receipt> {
  const native = hostView(host)
  const collection = options.collectionID === undefined ? undefined : native.Collections?.get(options.collectionID)
  if (options.collectionID !== undefined && !collection) throw new Error(uiText('找不到目标分类。', 'Destination collection is unavailable.'))
  const libraryID = options.libraryID ?? collection?.libraryID ?? native.Libraries?.userLibraryID
  if (!isID(libraryID) || !native.Libraries?.get(libraryID)?.editable || collection && collection.libraryID !== libraryID)
    throw new Error(uiText('目标文库或分类不可写。', 'The destination library or collection is not writable.'))
  const sameItem = isID(work.itemID) ? await native.Items?.get(work.itemID) : undefined
  if (sameItem && sameItem.libraryID === libraryID && !sameItem.deleted && !options.downloadPDF) {
    if (options.collectionID !== undefined) await addLineageItemsToCollection(host, [sameItem.id], options.collectionID)
    return { libraryID, itemID: sameItem.id }
  }
  const paper = workToLineagePaper(work)
  const key = String(libraryID) + '/' + (paper.doi || 'openalex:' + paper.id)
  const pending = new Set(readPending(host))
  const receipt: Receipt = { libraryID, uncertain: pending.has(key), ...(sameItem?.libraryID === libraryID ? { itemID: sameItem.id } : {}) }
  await importPaper(host, paper, receipt, options.collectionID, async () => {
    try {
      if (receipt.uncertain) { if (pending.size >= 100 && !pending.has(key)) return false; pending.add(key) }
      else pending.delete(key)
      if (!host.Prefs) return false
      const value = JSON.stringify([...pending])
      host.Prefs.set(pendingPref, value, true)
      return host.Prefs.get(pendingPref, true) === value
    } catch { return false }
  }, options.downloadPDF === true && paper.fullTexts?.some(item => item.kind === 'pdf') === true)
  return receipt
}

export async function importLineageWork(host: ZoteroLike, work: Work, options: ImportOptions = {}): Promise<Receipt> {
  const previous = queues.get(host) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(() => writeImport(host, work, options))
  queues.set(host, next)
  try { return await next } finally { if (queues.get(host) === next) queues.delete(host) }
}

async function writableItems(host: WriteHost, ids: readonly number[]) {
  const unique = [...new Set(ids)]
  if (!unique.length || unique.length > 100 || !unique.every(isID)) throw new Error(uiText('请选择 1 到 100 篇文献。', 'Select between 1 and 100 papers.'))
  const items = await Promise.all(unique.map(id => host.Items.get(id)))
  const libraryID = items[0]?.libraryID
  if (!isID(libraryID) || !host.Libraries.get(libraryID)?.editable ||
      !items.every(item => item && !item.deleted && item.libraryID === libraryID && item.isEditable?.() === true && item.isRegularItem?.() === true))
    throw new Error(uiText('只能操作同一可写文库中的常规条目。', 'Choose regular items from the same writable library.'))
  return { libraryID, items: items as Item[] }
}

export async function associateLineageItems(zotero: ZoteroLike, ids: readonly number[]) {
  const host = hostView(zotero)
  if (!host.DB) throw new Error(uiText('无法安全地保存关联。', 'Cannot safely save related items.'))
  return host.DB.executeTransaction(async () => {
    const { items } = await writableItems(host, ids)
    if (items.length < 2 || items.length > 20) throw new Error(uiText('每次可互设关联 2 到 20 篇。', 'Select 2–20 papers to relate at a time.'))
    let changed = 0
    for (const item of items) {
      let dirty = false
      for (const other of items) if (other !== item && item.addRelatedItem(other) !== false) dirty = true
      if (dirty) { await item.save(); changed++ }
    }
    return changed
  })
}

export async function addLineageItemsToCollection(zotero: ZoteroLike, ids: readonly number[], collectionID: number) {
  const host = hostView(zotero)
  if (!isID(collectionID) || !host.DB) throw new Error(uiText('无法安全地添加到分类。', 'Cannot safely add items to a collection.'))
  return host.DB.executeTransaction(async () => {
    const { libraryID, items } = await writableItems(host, ids)
    if (host.Collections.get(collectionID)?.libraryID !== libraryID)
      throw new Error(uiText('目标分类不属于同一文库。', 'The target collection belongs to a different library.'))
    let count = 0
    for (const item of items) if (!item.getCollections().includes(collectionID)) {
      item.addToCollection(collectionID); await item.save(); count++
    }
    return count
  })
}

function csv(value: unknown) {
  let s = String(value ?? '')
  if (/^[\s\uFEFF]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s
  return '"' + s.replace(/"/g, '""') + '"'
}

function projected(graph: Graph) {
  return {
    version: 1,
    nodes: graph.nodes.map(({ id, title, authors, year, doi, citedBy, seed, topic, itemID }) => ({ id, title, authors, year, doi, citedBy, seed, topic, inLibrary: isID(itemID) })),
    edges: graph.edges.map(({ source, target, kind, weight }) => ({ source, target, kind, weight })),
  }
}

export function exportLineageGraph(graph: Graph, format: Exclude<Format, 'png'>, positions?: ReadonlyMap<string, Point>): string {
  const { nodes, edges } = projected(graph)
  const keys = new Map(nodes.map((n, i) => [n.id, i]))
  if (format === 'json') return JSON.stringify({ version: 1, nodes, edges }, null, 2)
  if (format === 'csv') return '\uFEFFid,title,authors,year,doi,citedBy,topic,inLibrary\r\n' +
    nodes.map(n => [n.id, n.title, n.authors?.join('; '), n.year, n.doi, n.citedBy, n.topic, n.inLibrary].map(csv).join(',')).join('\r\n')
  if (format === 'graphml') {
    return '<?xml version="1.0" encoding="UTF-8"?><graphml xmlns="http://graphml.graphdrawing.org/xmlns">' +
      '<key id="title" for="node" attr.name="title" attr.type="string"/><key id="doi" for="node" attr.name="doi" attr.type="string"/>' +
      '<key id="kind" for="edge" attr.name="kind" attr.type="string"/><graph id="lineage" edgedefault="directed">' +
      nodes.map((n, i) => '<node id="n' + i + '"><data key="title">' + xml(n.title) + '</data><data key="doi">' + xml(n.doi) + '</data></node>').join('') +
      edges.filter(e => keys.has(e.source) && keys.has(e.target)).map((e, i) => '<edge id="e' + i + '" source="n' + keys.get(e.source) +
        '" target="n' + keys.get(e.target) + '"' + (e.kind === 'cites' ? '' : ' directed="false"') + '><data key="kind">' + xml(e.kind) + '</data></edge>').join('') + '</graph></graphml>'
  }
  const width = 1000, height = 760
  const points = nodes.map((node, i) => {
    const p = positions?.get(node.id)
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: Math.max(-100_000, Math.min(100_000, p.x)), y: Math.max(-100_000, Math.min(100_000, p.y)) }
    const a = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(i / Math.max(1, nodes.length)) * 320
    return { x: Math.cos(a) * r, y: Math.sin(a) * r }
  })
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const minX = Math.min(0, ...xs), minY = Math.min(0, ...ys)
  const spanX = Math.max(1, Math.max(0, ...xs) - minX), spanY = Math.max(1, Math.max(0, ...ys) - minY)
  const scale = Math.min((width - 210) / spanX, (height - 60) / spanY, 6)
  const pos = (i: number) => ({ x: ((points[i].x - minX) * scale + 30).toFixed(2), y: ((points[i].y - minY) * scale + 30).toFixed(2) })
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '"><rect width="100%" height="100%" fill="#ffffff"/>' +
    '<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#7b808c"/></marker></defs>' +
    edges.filter(e => keys.has(e.source) && keys.has(e.target)).map(e => {
      const a = pos(keys.get(e.source)!), b = pos(keys.get(e.target)!)
      return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="#7b808c" stroke-opacity=".65"' +
        (e.kind === 'cites' ? ' marker-end="url(#arrow)"' : ' stroke-dasharray="3 3"') + '/>'
    }).join('') + nodes.map((n, i) => {
      const p = pos(i)
      return '<g><title>' + xml(n.title) + '</title><circle cx="' + p.x + '" cy="' + p.y + '" r="' + (n.seed ? 8 : 5) + '" fill="' +
        (n.seed || n.inLibrary ? '#0e7a55' : '#ffffff') + '" stroke="#0e7a55"/>' +
        (n.seed || nodes.length < 80 ? '<text x="' + (Number(p.x) + 10) + '" y="' + (Number(p.y) + 4) +
          '" font-size="11" fill="#18181b">' + xml(n.title.slice(0, 34)) + '</text>' : '') + '</g>'
    }).join('') + '</svg>'
}

type Picker = { init(win: Window, title: string, mode: number): void; modeSave: number; returnCancel: number; defaultString: string; defaultExtension: string; file: string; appendFilter(title: string, filter: string): void; show(): Promise<number> }
type ExportPlatform = { ChromeUtils: { importESModule(url: string): { FilePicker: new () => Picker } }; IOUtils: {
  writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown>
  write(path: string, data: Uint8Array, options: { tmpPath: string }): Promise<unknown>
} }

export async function saveLineageExport(win: Window, graph: Graph, format: Format, options: ExportOptions = {}, platform = win as unknown as ExportPlatform) {
  const { FilePicker } = platform.ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
  const picker = new FilePicker()
  picker.init(win, uiText('导出引用脉络', 'Export citation lineage'), picker.modeSave)
  picker.defaultString = 'jadense-lineage.' + format
  picker.defaultExtension = format; picker.appendFilter(format.toUpperCase(), '*.' + format)
  if (await picker.show() === picker.returnCancel) return false
  const tmpPath = picker.file + '.tmp'
  if (format !== 'png') await platform.IOUtils.writeUTF8(picker.file, exportLineageGraph(graph, format, options.positions), { tmpPath })
  else {
    if (!options.canvas) throw new Error(uiText('请先切换到图形视图。', 'Switch to a graph view before exporting PNG.'))
    const canvas = options.canvas
    const output = win.document.createElement('canvas')
    const factor = Math.min(2, 4096 / Math.max(canvas.width, canvas.height))
    output.width = Math.max(1, Math.round(canvas.width * factor)); output.height = Math.max(1, Math.round(canvas.height * factor))
    output.getContext('2d')!.drawImage(canvas, 0, 0, output.width, output.height)
    const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png'))
    await platform.IOUtils.write(picker.file, new Uint8Array(await blob.arrayBuffer()), { tmpPath })
  }
  return true
}

/** Zotero stores a note image as a child attachment, not a remote URL or uncapped data URI. */
async function snapshotThumbnail(canvas: HTMLCanvasElement) {
  if (!canvas.width || !canvas.height) throw new Error('No graph image available')
  const image = canvas.ownerDocument.createElement('canvas')
  const scale = Math.min(1, 840 / canvas.width, 560 / canvas.height)
  image.width = Math.max(1, Math.floor(canvas.width * scale))
  image.height = Math.max(1, Math.floor(canvas.height * scale))
  image.getContext('2d')!.drawImage(canvas, 0, 0, image.width, image.height)
  return new Promise<Blob>((resolve, reject) => image.toBlob(value => value ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png'))
}

export async function saveLineageSnapshot(zotero: ZoteroLike, seedItemID: number, graph: Graph, canvas?: HTMLCanvasElement) {
  const host = hostView(zotero), { libraryID } = await writableItems(host, [seedItemID])
  const note = new host.Item('note'); note.libraryID = libraryID; note.parentID = seedItemID
  const seeds = graph.nodes.filter(n => n.seed)
  const seedIDs = new Set(seeds.map(n => n.id))
  const citations = new Map<string, number>(), citers = new Map<string, number>()
  for (const edge of graph.edges) if (edge.kind === 'cites') {
    if (seedIDs.has(edge.source)) citations.set(edge.target, (citations.get(edge.target) ?? 0) + 1)
    if (seedIDs.has(edge.target)) citers.set(edge.source, (citers.get(edge.source) ?? 0) + 1)
  }
  const entries = (ns: readonly Work[]) => ns.map(n => '<li>' + xml(n.title) + (n.year ? ' (' + xml(n.year) + ')' : '') + '</li>').join('')
  const ranked = (map: ReadonlyMap<string, number>) => graph.nodes.filter(n => !n.seed && map.has(n.id))
    .sort((a, b) => map.get(b.id)! - map.get(a.id)! || (b.citedBy ?? 0) - (a.citedBy ?? 0)).slice(0, 5)
  const section = (label: string, works: readonly Work[]) => works.length ? '<h3>' + label + '</h3><ul>' + entries(works) + '</ul>' : ''
  const html = '<h2>' + uiText('沿波讨源：脉络快照', 'Citation Lineage snapshot') + '</h2><p>' +
    uiText('文献 / 关系：', 'Papers / links: ') + graph.nodes.length + ' / ' + graph.edges.length + '</p>' +
    section(uiText('种子文献', 'Seed papers'), seeds) +
    section(uiText('奠基文献', 'Foundational works'), ranked(citations)) +
    section(uiText('前沿后继', 'Subsequent research'), ranked(citers))
  note.setNote(html)
  await note.saveTx()
  if (canvas && host.Libraries.get(libraryID)?.filesEditable !== false && host.Attachments?.importEmbeddedImage) {
    try {
      const blob = await snapshotThumbnail(canvas)
      const attachment = await host.Attachments.importEmbeddedImage({ blob, parentItemID: note.id })
      if (/^[A-Z0-9]{8}$/.test(attachment.key)) {
        note.setNote(html + '<p><img data-attachment-key="' + attachment.key + '" alt="' +
          uiText('引用脉络图', 'Citation lineage graph') + '"></p>')
        await note.saveTx()
      }
    } catch { /* Text notes still work in libraries or installations that cannot store an image. */ }
  }
  return note.id
}
