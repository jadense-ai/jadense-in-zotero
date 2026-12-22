import { parseDOI } from '@/item-management/identifiers'
import { publicationYear } from '@/item-management/matching'
import { refKey, type ItemRef, type ItemSnapshot } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import type { ItemManagementWindow } from './host'

export type DuplicateEvidence = 'doi' | 'isbn' | 'bibliographic' | 'title-author' | 'title-year'
export type DuplicateCaution = 'preprint-version' | 'different-edition' | 'different-type' | 'conflicting-identifiers' | 'weak-evidence'
export type DuplicateCandidate = {
  ref: ItemRef
  title: string
  firstAuthor: string
  itemType: string
  year: string
  edition?: string
  evidence: DuplicateEvidence[]
  cautions: DuplicateCaution[]
}

type NativeCreator = { creatorType?: string; creatorTypeID?: number; lastName?: string; name?: string }
type NativeItem = {
  id: number
  libraryID: number
  key: string
  itemTypeID: number
  deleted?: boolean
  isFeedItem?: boolean
  isRegularItem(): boolean
  getCreators(): NativeCreator[]
  getField(field: string, unformatted?: boolean, includeBaseMapped?: boolean): unknown
}
type DuplicateHost = ZoteroLike & {
  Items?: ZoteroLike['Items'] & { loadDataTypes?(items: NativeItem[], types: string[]): Promise<void> }
  ItemTypes?: { getName(itemTypeID: number): string | false }
  CreatorTypes?: { getName(creatorTypeID: number): string | false }
}
type DuplicatePane = {
  waitForLibraryView?(tabID: string): Promise<{ collectionsView?: { toggleVirtualCollection: DuplicatePane['setVirtual'] } } | null>
  setVirtual(libraryID: number, type: 'duplicates', visible: true, selected: true): Promise<unknown> | unknown
}
type DuplicateWindow = Window & {
  ZoteroPane_Local?: DuplicatePane
  ZoteroPane?: DuplicatePane
  Zotero_Tabs?: { select(id: string): unknown; selectLibraryTab?(): void; selectedID?: string }
  windowState?: number
  STATE_MINIMIZED?: number
  restore?(): void
}

const text = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
const normalized = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
const titleKey = (value: string) => normalized(value).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/[‐‑]/gu, '-')

function isbn13CheckDigit(prefix: string) {
  const sum = Array.from(prefix).reduce((total, digit, offset) => total + Number(digit) * (offset % 2 === 0 ? 1 : 3), 0)
  return String((10 - sum % 10) % 10)
}

/** Compare every valid ISBN in the native field with one representation for ISBN-10 and ISBN-13. */
export function isbnKeys(value: string): string[] {
  const output = new Set<string>()
  const input = value.normalize('NFKC').replace(/[‐‑–]/gu, '-').toUpperCase()
  for (const [match] of input.matchAll(/(?<![\p{L}\p{N}])(?:97[89][ -]?(?:\d[ -]?){9}\d|(?:\d[ -]?){9}[\dX])(?![\p{L}\p{N}])/gu)) {
    const isbn = match.replace(/[ -]/g, '')
    if (isbn.length === 13) {
      if (isbn13CheckDigit(isbn.slice(0, -1)) === isbn.at(-1)) output.add(isbn)
    } else {
      const sum = Array.from(isbn).reduce((total, digit, offset) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - offset), 0)
      if (sum % 11 === 0) {
        const prefix = `978${isbn.slice(0, -1)}`
        output.add(prefix + isbn13CheckDigit(prefix))
      }
    }
  }
  return [...output]
}

type DuplicateIdentity = Omit<DuplicateCandidate, 'evidence' | 'cautions'> & {
  doi?: string
  isbns: string[]
  titleKey: string
  authorKey: string
}

function readIdentity(host: DuplicateHost, item: NativeItem): DuplicateIdentity {
  const author = item.getCreators().find(creator => creator.creatorType === 'author' ||
    (typeof creator.creatorTypeID === 'number' && host.CreatorTypes?.getName(creator.creatorTypeID) === 'author'))
  const title = text(item.getField('title', false, true))
  const firstAuthor = author?.name || author?.lastName || ''
  const year = publicationYear(text(item.getField('year')))
  const doi = parseDOI(text(item.getField('DOI')))
  return {
    ref: { libraryID: item.libraryID, itemKey: item.key, itemID: item.id }, title, firstAuthor, year,
    itemType: host.ItemTypes?.getName(item.itemTypeID) || '', edition: text(item.getField('edition')) || undefined,
    doi: doi.kind === 'long' || doi.kind === 'short' ? doi.canonical : undefined,
    isbns: isbnKeys(text(item.getField('ISBN'))), titleKey: titleKey(title), authorKey: normalized(firstAuthor),
  }
}

function isEligible(item: unknown, libraryID: number): item is NativeItem {
  const value = item as NativeItem | undefined
  return Boolean(value && typeof value.isRegularItem === 'function' && value.isRegularItem() &&
    !value.deleted && !value.isFeedItem && value.libraryID === libraryID &&
    Number.isSafeInteger(value.id) && value.id > 0 && typeof value.key === 'string' && value.key)
}

function indexKeys(item: DuplicateIdentity): string[] {
  const keys = item.isbns.map(value => 'isbn:' + value)
  if (item.doi) keys.push('doi:' + item.doi)
  if (item.titleKey && item.authorKey) keys.push(JSON.stringify(['title-author', item.titleKey, item.authorKey]))
  if (item.titleKey && item.year) keys.push(JSON.stringify(['title-year', item.titleKey, item.year]))
  return keys
}

function different(left: string | undefined, right: string | undefined) {
  return Boolean(left && right && left !== right)
}

function compareDuplicate(left: DuplicateIdentity, right: DuplicateIdentity): DuplicateCandidate | undefined {
  const evidence: DuplicateEvidence[] = []
  const sameDOI = Boolean(left.doi && left.doi === right.doi)
  const sameISBN = left.isbns.some(value => right.isbns.includes(value))
  const sameTitle = Boolean(left.titleKey && left.titleKey === right.titleKey)
  const sameAuthor = Boolean(left.authorKey && left.authorKey === right.authorKey)
  const sameYear = Boolean(left.year && left.year === right.year)
  const weakBibliographic = sameTitle && sameYear && (!left.authorKey || !right.authorKey)

  if (sameDOI) evidence.push('doi')
  if (sameISBN) evidence.push('isbn')
  if (sameTitle && sameAuthor) evidence.push(sameYear ? 'bibliographic' : 'title-author')
  else if (weakBibliographic) evidence.push('title-year')
  if (!evidence.length) return

  const cautions: DuplicateCaution[] = []
  if ((left.itemType === 'preprint') !== (right.itemType === 'preprint')) cautions.push('preprint-version')
  else if (different(left.itemType, right.itemType)) cautions.push('different-type')
  if (different(normalized(left.edition ?? ''), normalized(right.edition ?? ''))) cautions.push('different-edition')
  if (different(left.doi, right.doi) || left.isbns.length && right.isbns.length && !sameISBN) cautions.push('conflicting-identifiers')
  if ((!sameDOI && !sameISBN && !(sameAuthor && sameYear)) ||
      different(left.titleKey, right.titleKey) || different(left.authorKey, right.authorKey) || different(left.year, right.year)) cautions.push('weak-evidence')
  const { ref, title, firstAuthor, itemType, year, edition } = right
  return { ref, title, firstAuthor, itemType, year, edition, evidence, cautions }
}

const delay = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const evidenceRank = (candidate: DuplicateCandidate) => candidate.evidence.reduce((rank, type) =>
  rank + ({ doi: 8, isbn: 4, bibliographic: 2, 'title-author': 1, 'title-year': 1 })[type], 0)

/** Index local bibliography once per selected library, including items outside the visible collection. */
export async function findLibraryDuplicates(
  zotero: ZoteroLike,
  snapshots: readonly ItemSnapshot[],
  signal?: AbortSignal,
): Promise<Map<string, DuplicateCandidate[]>> {
  const host = zotero as DuplicateHost
  const results = new Map<string, DuplicateCandidate[]>()
  const targets = new Map<number, Set<string>>()
  for (const snapshot of snapshots) {
    const keys = targets.get(snapshot.libraryID) ?? new Set<string>()
    keys.add(snapshot.itemKey)
    targets.set(snapshot.libraryID, keys)
  }
  for (const [libraryID, keys] of targets) {
    signal?.throwIfAborted()
    const library = host.Libraries?.get?.(libraryID) as { libraryType?: string } | undefined
    if (library?.libraryType === 'feed') continue
    if (!host.Items?.getAll) throw new Error('item-management-library-unavailable')
    const raw = await host.Items.getAll(libraryID, true, false)
    signal?.throwIfAborted()
    const items = raw.filter(item => isEligible(item, libraryID))
    const index = new Map<string, DuplicateIdentity[]>(), identities = new Map<string, DuplicateIdentity>()
    for (let offset = 0; offset < items.length; offset += 200) {
      signal?.throwIfAborted()
      const batch = items.slice(offset, offset + 200)
      await host.Items.loadDataTypes?.(batch, ['itemData', 'creators'])
      signal?.throwIfAborted()
      for (const item of batch) {
        if (!isEligible(item, libraryID)) continue
        const identity = readIdentity(host, item)
        identities.set(item.key, identity)
        for (const key of indexKeys(identity)) {
          const matches = index.get(key) ?? []
          matches.push(identity)
          index.set(key, matches)
        }
      }
      if (offset + 200 < items.length) await delay()
    }
    let scanned = 0
    for (const key of keys) {
      signal?.throwIfAborted()
      const identity = identities.get(key)
      if (!identity) continue
      const matches = new Map<string, DuplicateCandidate>()
      for (const token of indexKeys(identity)) {
        for (const other of index.get(token) ?? []) {
          const otherKey = other.ref.itemKey
          if (otherKey === key || matches.has(otherKey)) continue
          const match = compareDuplicate(identity, other)
          if (match) matches.set(otherKey, match)
        }
      }
      if (matches.size) results.set(refKey(identity.ref), [...matches.values()].sort((a, b) =>
        evidenceRank(b) - evidenceRank(a) || a.cautions.length - b.cautions.length || a.title.localeCompare(b.title)))
      if (++scanned % 20 === 0 && scanned < keys.size) await delay()
    }
  }
  return results
}

/** Zotero owns the duplicate view and its merge behavior. Stay in the window that launched the action. */
export async function openNativeDuplicates(win: ItemManagementWindow | null | undefined, libraryID: number): Promise<void> {
  const window = win as DuplicateWindow | null | undefined
  const pane = window?.ZoteroPane_Local ?? window?.ZoteroPane
  if (!window || window.closed || !pane?.setVirtual || !Number.isSafeInteger(libraryID) || libraryID <= 0) {
    throw new Error('item-management-duplicates-view-unavailable')
  }
  if (typeof window.STATE_MINIMIZED === 'number' && window.windowState === window.STATE_MINIMIZED) window.restore?.()
  const tabs = window.Zotero_Tabs
  if (tabs?.selectLibraryTab) tabs.selectLibraryTab()
  else await tabs?.select('zotero-pane')
  if (pane.waitForLibraryView && tabs?.selectedID) {
    const view = await pane.waitForLibraryView(tabs.selectedID)
    if (!view?.collectionsView || window.closed) throw new Error('item-management-duplicates-view-unavailable')
    await view.collectionsView.toggleVirtualCollection(libraryID, 'duplicates', true, true)
  } else {
    await pane.setVirtual(libraryID, 'duplicates', true, true)
  }
  if (!window.closed) window.focus()
}
