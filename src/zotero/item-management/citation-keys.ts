import { citationKeyIdentity, proposeCitationKeys, type CitationKeyProposal } from '@/item-management/citation-keys'
import type { ItemRef, ItemSnapshot } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'

type Addons = { getAddonByID(id: string): Promise<{ isActive?: boolean; userDisabled?: boolean; appDisabled?: boolean } | null> }
type Platform = { ChromeUtils?: { importESModule(uri: string): { AddonManager?: Addons } } }
type CitationHost = ZoteroLike & {
  BetterBibTeX?: unknown
  ItemFields?: { getID(name: string): number | false }
  DB?: {
    columnQueryAsync(sql: string, params: number[]): Promise<unknown[]>
    valueQueryAsync(sql: string, params: (number | string)[]): Promise<unknown>
  }
}
export type CitationKeyStatus = 'available' | 'better-bibtex' | 'unavailable'

const BBT = 'better-bibtex@iris-advies.com'
const keyRows = `FROM items i JOIN itemData d ON d.itemID=i.itemID
  JOIN itemDataValues v ON v.valueID=d.valueID WHERE i.libraryID=? AND d.fieldID=?
  AND NOT EXISTS (SELECT 1 FROM deletedItems x WHERE x.itemID=i.itemID)`

function addonManager(): Addons | undefined {
  try { return (globalThis as Platform).ChromeUtils?.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager }
  catch { return undefined }
}

export class CitationKeyAccess {
  private readonly host: CitationHost
  constructor(host: ZoteroLike, private readonly addons: () => Addons | undefined = addonManager) { this.host = host }

  async status(): Promise<CitationKeyStatus> {
    if (this.host.BetterBibTeX) return 'better-bibtex'
    try {
      const manager = this.addons()
      if (!manager || !this.fieldID() || !this.host.DB?.columnQueryAsync || !this.host.DB.valueQueryAsync) return 'unavailable'
      const installed = await manager.getAddonByID(BBT)
      if (installed && (installed.isActive || (!installed.userDisabled && !installed.appDisabled))) return 'better-bibtex'
      return 'available'
    } catch { return 'unavailable' }
  }

  async preview(items: readonly ItemSnapshot[], signal?: AbortSignal): Promise<{ status: CitationKeyStatus; proposals: CitationKeyProposal[] }> {
    const status = await this.status()
    if (status !== 'available') return { status, proposals: [] }
    const ids = new Set(items.filter(item => item.editable && item.citationKey === '').map(item => item.libraryID))
    const occupied = new Map<number, Set<string>>()
    for (const id of ids) {
      signal?.throwIfAborted()
      const keys = await this.host.DB!.columnQueryAsync('SELECT v.value ' + keyRows, [id, this.fieldID()!])
      occupied.set(id, new Set(keys.filter((key): key is string => typeof key === 'string')))
    }
    return { status, proposals: proposeCitationKeys(items, occupied) }
  }

  /** The writer calls this again from within the committing Zotero transaction. */
  async validate(ref: ItemRef, key: string) {
    if (await this.status() !== 'available') return 'citation-key-owner'
    if (key && await this.host.DB!.valueQueryAsync('SELECT 1 ' + keyRows + ' AND LOWER(v.value)=? LIMIT 1',
      [ref.libraryID, this.fieldID()!, citationKeyIdentity(key)])) return 'citation-key-used'
  }

  private fieldID() { return this.host.ItemFields?.getID('citationKey') || undefined }
}
