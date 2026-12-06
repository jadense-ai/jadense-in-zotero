import { publicationYear } from './matching'
import { refKey, type ItemSnapshot } from './model'

export const CITATION_KEY_RULE = 'citation-key-v1'
export type CitationKeyProposal = {
  snapshot: ItemSnapshot
  key: string
}

const asciiWord = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().match(/[a-z]+/u)?.[0] ?? ''
export const citationKeyIdentity = (value: string) => value.toLowerCase()

/** Version 1 uses ASCII author, year and the first title word. A stable key supplies missing parts. */
export function proposeCitationKeys(snapshots: readonly ItemSnapshot[], occupied: ReadonlyMap<number, ReadonlySet<string>>): CitationKeyProposal[] {
  const reserved = new Map([...occupied].map(([id, keys]) => [id, new Set([...keys].map(citationKeyIdentity))]))
  const eligible = snapshots.filter(item => item.editable && item.citationKey === '')
  const proposals = new Map<string, CitationKeyProposal>()
  for (const snapshot of [...eligible].sort((a, b) => refKey(a) < refKey(b) ? -1 : refKey(a) > refKey(b) ? 1 : 0)) {
    const taken = reserved.get(snapshot.libraryID) ?? new Set<string>()
    reserved.set(snapshot.libraryID, taken)
    const author = asciiWord(snapshot.firstAuthor).slice(0, 24) || 'ref'
    const year = publicationYear(snapshot.year) || 'nd'
    const title = asciiWord(snapshot.title).slice(0, 24) || snapshot.itemKey.toLowerCase()
    const base = `${author}${year}${title}`
    let key = base
    for (let suffix = 2; taken.has(key); suffix++) key = `${base}-${suffix}`
    taken.add(key)
    proposals.set(refKey(snapshot), { snapshot, key })
  }
  return eligible.flatMap(item => {
    const proposal = proposals.get(refKey(item))
    return proposal ? [proposal] : []
  })
}
