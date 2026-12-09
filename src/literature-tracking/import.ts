/** 原生导入独立于 AI：精确去重、权限复核与写入回执；PDF 失败不撤销条目。 */
import type { ZoteroLike } from '@/zotero/runtime'
import type { Paper, Receipt } from './model'
import { identities, origins, normalizeDOI, sourceLabel } from './papers'
import { downloadPaperPDF } from './download'
import { uiText as t } from '@/zotero/ui-preferences'
import { assertZoteroField, assertZoteroCreators } from '@/zotero/sync-limits'
type Item = { id: number; key: string; libraryID: number; deleted?: boolean; getField(name: string): unknown; setField(name: string, value: string): void; setCreators(value: unknown[]): void; setCollections(ids: number[]): void; getCollections(): number[]; addToCollection(id: number): void; getAttachments(): number[]; attachmentContentType?: string; saveTx(): Promise<unknown> }
export type ImportHost = {
  Libraries: { userLibraryID: number; get(id: number): { editable: boolean; filesEditable?: boolean } | undefined; getAll(): { libraryID: number; name: string; editable: boolean }[] }
  Collections: { get(id: number): { libraryID: number } | undefined; getByLibrary(id: number, recursive?: boolean): { id: number; name: string; libraryID: number; parentID?: number | false }[] }
  Items: { get(id: number): Item | undefined | Promise<Item | undefined> }
  Search: new () => { libraryID: number; addCondition(field: string, operator: string, value: string): void; search(): Promise<number[]> }
  Item: new (type: string) => Item
  Attachments: { importFromFile(input: { file: string; parentItemID: number; title: string; contentType: string }): Promise<unknown> }
  launchURL?(url: string): void
}
const queues = new WeakMap<object, Promise<unknown>>()
/** 每个宿主串行执行，防止不同窗口同时创建同一篇文献。 */
export async function importPaper(host: ZoteroLike, paper: Paper, receipt: Receipt, collectionID: number | undefined, persist: () => Promise<boolean>, downloadPDF = true) {
  const previous = queues.get(host) ?? Promise.resolve()
  const operation = previous.catch(() => {}).then(() => writePaper(host as unknown as ImportHost, paper, receipt, collectionID, persist, downloadPDF))
  queues.set(host, operation)
  try { await operation } finally { if (queues.get(host) === operation) queues.delete(host) }
}
async function writePaper(host: ImportHost, paper: Paper, receipt: Receipt, collectionID: number | undefined, persist: () => Promise<boolean>, downloadPDF: boolean) {
  const allowed = () => {
    if (!host.Libraries?.get(receipt.libraryID)?.editable) throw new Error(t('目标文库不可写', 'Library is read-only'))
    if (collectionID !== undefined && host.Collections?.get(collectionID)?.libraryID !== receipt.libraryID) throw new Error(t('分类不属于目标文库', 'Collection belongs to another library'))
  }
  allowed(); delete receipt.error
  const search = new host.Search(); search.libraryID = receipt.libraryID
  search.addCondition('joinMode', 'any', '')
  const keys=identities(paper),arxiv=origins(paper).find(o=>o.source==='arxiv')?.id.replace(/v\d+$/,'')
  for(const key of keys) search.addCondition('extra','contains',`Jadense source: ${key}`)
  if(arxiv){search.addCondition('extra','contains',`arXiv: ${arxiv}`);search.addCondition('url','contains',`arxiv.org/abs/${arxiv}`)}
  if(paper.url)search.addCondition('url','is',paper.url)
  if(paper.doi)search.addCondition('DOI','is',normalizeDOI(paper.doi))
  let item: Item | undefined
  const candidates = new Set([...(receipt.itemID ? [receipt.itemID] : []), ...await search.search()])
  for (const id of candidates) {
    const existing = await host.Items.get(id)
    if (!existing || existing.deleted || existing.libraryID !== receipt.libraryID) continue
    const existingArxiv = String(existing.getField('url') || '').match(/arxiv\.org\/(?:abs|pdf)\/(.+?)(?:v\d+)?(?:\.pdf)?$/)?.[1]
    const extra=String(existing.getField('extra')||'').split(/\r?\n/).map(s=>s.trim())
    if(arxiv&&(existingArxiv===arxiv||extra.includes(`arXiv: ${arxiv}`))||keys.some(k=>extra.includes(`Jadense source: ${k}`))||paper.doi&&normalizeDOI(String(existing.getField('DOI')||''))===normalizeDOI(paper.doi)||paper.url&&existing.getField('url')===paper.url){item=existing;break}
  }
  if (!item) {
    if (receipt.uncertain) throw new Error(t('上次写入未确认，请先检查 Zotero 文库', 'Previous write unconfirmed; check Zotero'))
    item = new host.Item(paper.itemType??'preprint'); item.libraryID = receipt.libraryID
    const set = (field: string, value: string) => { assertZoteroField(field, value); item!.setField(field, value) }
    set('title',paper.title);set('abstractNote',paper.abstract);set('url',paper.url);set('date',paper.published.slice(0,10))
    const kind=paper.itemType??'preprint'
    if(kind==='preprint'){set('repository',sourceLabel(paper));set('archiveID',origins(paper)[0].id)}
    if(kind==='journalArticle'&&paper.journal)set('publicationTitle',paper.journal)
    if(kind==='conferencePaper'&&paper.journal)set('proceedingsTitle',paper.journal)
    set('extra',[...(arxiv?[`arXiv: ${arxiv}`]:[]),...keys.map(k=>`Jadense source: ${k}`),...(paper.journal&&kind!=='journalArticle'&&kind!=='conferencePaper'?[`Journal reference: ${paper.journal}`]:[])].join('\n'))
    if (paper.doi) { if(['journalArticle','conferencePaper','preprint','report'].includes(kind))set('DOI',paper.doi);else set('extra',`${item.getField('extra')}\nDOI: ${paper.doi}`) }
    const creators = paper.authors.map(name => ({ creatorType: 'author', lastName: name, fieldMode: 1 }))
    assertZoteroCreators(creators)
    item.setCreators(creators)
    if (collectionID !== undefined) item.setCollections([collectionID])
    receipt.uncertain = true
    if (!await persist()) { receipt.uncertain = false; throw new Error(t('无法记录导入操作，未写入文库', 'Cannot record import; library unchanged')) }
    allowed(); await item.saveTx()
  } else if (collectionID !== undefined && !item.getCollections().includes(collectionID)) {
    // 复用条目只追加目标分类，不覆盖已有分类、元数据或附件。
    allowed(); item.addToCollection(collectionID); await item.saveTx()
  }
  receipt.itemID = item.id; receipt.itemKey = item.key; receipt.uncertain = false; await persist()
  if (!downloadPDF) return
  const attachments = await Promise.all(item.getAttachments().map(id => host.Items.get(id)))
  if (attachments.some(attachment => attachment?.attachmentContentType === 'application/pdf' && !attachment.deleted)) { receipt.pdf = true; await persist(); return }
  try {
    allowed()
    if (host.Libraries.get(receipt.libraryID)?.filesEditable === false) throw new Error('文件不可写')
    receipt.pdf = await downloadPaperPDF(host as unknown as ZoteroLike,paper,item.id,()=>{allowed();if(host.Libraries.get(receipt.libraryID)?.filesEditable===false)throw new Error('文件不可写')})
    if(!receipt.pdf)receipt.error=t('文献已收藏，未找到可下载 PDF', 'Paper saved; no downloadable PDF found')
  } catch { receipt.pdf = false; receipt.error = t('文献已导入，PDF 下载未完成，可重试', 'Paper imported; PDF download incomplete, retry available') }
  await persist()
}
