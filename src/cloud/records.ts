import { z } from 'zod'
import { requireCloud, uuid } from './vault'
import type { ChatQuickCommand } from '@/zotero/chat-quick-commands'

const token = z.string().regex(/^[a-f0-9]{32}$/)
const key = z.string().regex(/^[A-Z0-9]{8}$/)
const date = z.string().max(40).refine(value => Number.isFinite(Date.parse(value)))
const id = z.string().min(1).max(180).regex(/^[a-zA-Z0-9._:-]+$/)
const page = z.number().int().min(0).max(1_000_000)
const reference = z.strictObject({
  key, parent: key.optional(), kind: z.enum(['item', 'file', 'quote']), page: page.optional(),
})
const message = z.strictObject({
  id, role: z.enum(['user', 'assistant']), text: z.string(), at: date,
  attachment: z.enum(['image', 'file']).optional(),
  citations: z.array(z.strictObject({ key, page, label: z.string().max(80), marker: id })).max(256).optional(),
})
export const chat = z.strictObject({
  kind: z.literal('chat'), title: z.string().max(80), created: date, pin: date.nullable(), archive: date.nullable(),
  refs: z.array(reference).max(24), messages: z.array(message),
})
const commands = z.strictObject({
  kind: z.literal('commands'),
  items: z.array(z.strictObject({ id, name: z.string().min(1).max(60), content: z.string().min(1).max(4000),
    createdAt: date, updatedAt: date })).max(50),
})
const revision = z.strictObject({
  entity: token, rev: token, parents: z.array(token).max(128),
  skip: z.number().int().nonnegative(), value: z.discriminatedUnion('kind', [chat, commands]).nullable(),
})
export const batch = z.strictObject({
  v: z.literal(1), previous: token.nullable(), edits: z.array(revision).min(1).max(128),
})
export type Revision = z.infer<typeof revision>
export type Chat = z.infer<typeof chat>
export type Value = Revision['value']
export type Ref = z.infer<typeof reference>
export type PortableMessage = z.infer<typeof message>
export type Category = 'chat' | 'commands'
export type State = { heads: string[]; value: Value }
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function commonLength(a: PortableMessage[], b: PortableMessage[]) {
  let i = 0
  while (i < a.length && i < b.length && same(a[i], b[i])) i++
  return i
}

/** The first parent supplies the unchanged prefix. Never trust a transmitted SQLite sequence. */
export function delta(entity: string, parents: string[], value: Value, first?: Value): Revision {
  const skip = first?.kind === 'chat' && value?.kind === 'chat' ? commonLength(first.messages, value.messages) : 0
  const parsed = revision.safeParse({ entity, rev: uuid(), parents, skip, value: value?.kind === 'chat'
    ? { ...value, messages: value.messages.slice(skip) } : value })
  requireCloud(parsed.success, 'limit')
  return parsed.data
}

function commandMerge(base: ChatQuickCommand[], a: ChatQuickCommand[], b: ChatQuickCommand[], suffix: string) {
  const before = new Map(base.map(x => [x.id, x]))
  const left = new Map(a.map(x => [x.id, x]))
  const right = new Map(b.map(x => [x.id, x]))
  const order = (list: ChatQuickCommand[]) => list.map(x => x.id)
  const keys = new Set(same(order(a), order(base)) ? [...order(b), ...order(a)] : [...order(a), ...order(b)])
  const result: ChatQuickCommand[] = []
  for (const key of keys) {
    const prev = before.get(key), x = left.get(key), y = right.get(key)
    if (same(x, y) || same(prev, y)) { if (x) result.push(x) }
    else if (same(prev, x)) { if (y) result.push(y) }
    else {
      if (x) result.push(x)
      if (y) result.push(x ? { ...y, id: key.slice(0, 80) + '-' + suffix } : y)
    }
  }
  return result
}

export type Projection = State & { copies: Array<{ rev: string; chat: Chat }> }

/** Revision order is causal. The random ID only breaks ties between concurrent heads. */
export class Versions {
  private byID = new Map<string, Revision>()
  private tips = new Set<string>()
  constructor(edits: Revision[]) {
    for (const entry of edits) {
      requireCloud(!this.byID.has(entry.rev))
      this.byID.set(entry.rev, entry)
      this.tips.add(entry.rev)
    }
    for (const entry of edits) for (const parent of entry.parents) {
      requireCloud(this.byID.has(parent), 'missing')
      this.tips.delete(parent)
    }
  }
  read(rev: string): Value {
    const record = this.byID.get(rev)
    requireCloud(record, 'missing')
    if (record.value?.kind !== 'chat') return record.value
    const parts = [record.value.messages]
    let n = record.skip, current = record
    while (n) {
      const prev = this.byID.get(current.parents[0])
      requireCloud(prev?.value?.kind === 'chat' && n <= prev.skip + prev.value.messages.length
        && parts.length <= this.byID.size)
      parts.push(prev.value.messages.slice(0, Math.max(0, n - prev.skip)))
      n = Math.min(n, prev.skip)
      current = prev
    }
    const messages = parts.reverse().flat()
    requireCloud(new Set(messages.map(m => m.id)).size === messages.length)
    return { ...record.value, messages }
  }
  private ancestors(rev: string) {
    const result = new Set<string>()
    const queue = [rev]
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]
      if (result.has(id)) continue
      result.add(id)
      queue.push(...this.byID.get(id)!.parents)
    }
    return result
  }
  project(): Projection {
    const heads = [...this.tips].sort()
    const copies: Projection['copies'] = []
    requireCloud(heads.length > 0 && heads.length <= 128)
    let value = this.read(heads[0])
    if (heads.length === 1) return { heads, value, copies }
    if (heads.some(id => this.byID.get(id)!.value === null)) return { heads, value: null, copies }
    const first = this.ancestors(heads[0])
    for (const other of heads.slice(1)) {
      const right = this.read(other)
      requireCloud(value && right && value.kind === right.kind)
      const common = [...this.ancestors(other)].find(p => first.has(p))
      const base = common ? this.read(common) : null
      if (value.kind === 'commands' && right.kind === 'commands') {
        value = { kind: 'commands', items: commandMerge(base?.kind === 'commands' ? base.items : [], value.items, right.items, other) }
        continue
      }
      requireCloud(value.kind === 'chat' && right.kind === 'chat')
      const prior = base?.kind === 'chat' ? base : null
      const commonMessages = commonLength(value.messages, right.messages)
      const diverged = commonMessages < Math.min(value.messages.length, right.messages.length)
      const different = (k: 'title' | 'refs') => !same(value?.kind === 'chat' && value[k], right[k])
        && !same(prior?.[k], right[k]) && !same(prior?.[k], value?.kind === 'chat' && value[k])
      if (diverged || different('title') || different('refs')) {
        copies.push({ rev: other, chat: right })
        continue
      }
      if (right.messages.length > value.messages.length) value = { ...value, messages: right.messages }
      for (const field of ['title', 'pin', 'archive', 'refs'] as const) {
        if (same(prior?.[field], value[field])) value = { ...value, [field]: right[field] }
      }
      if (value.archive) value = { ...value, pin: null }
    }
    return { heads, value, copies }
  }
}
