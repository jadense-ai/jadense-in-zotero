import { z } from 'zod'
import type { ZoteroLike } from '@/zotero/runtime'

export type Ref = { libraryID: number; key: string }
export type SourceVersion = { ref:Ref;attachmentKey:string;version:string }
export const refSchema = z.strictObject({ libraryID: z.number().int().positive(), key: z.string().regex(/^[A-Z0-9]{8}$/) })

export interface Store {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  deletePrefix?(prefix: string): Promise<void>
  sizes?(prefix:string):Promise<Map<string,number>>
  keys(prefix: string): Promise<string[]>
}
export interface Context {
  zotero: ZoteroLike
  connectionID: string
  /** Unique to this connection AND authorization revision. */
  scope: string
  libraries: readonly number[]
  personal: number
  signal: AbortSignal
  store: Store
  policy?: import('./services/access').Policy
  /** Throws on cancellation, permission change or denied library. */
  check(libraryID?: number): void
  call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>
  progress(done: number, total: number): void
  observe?(source:SourceVersion):Promise<void>
  track?(work: Promise<unknown>): void
  validate?(name: string, args: Record<string, unknown>): void
  fork(control: AbortController, progress: Context['progress'], name: string, args: Record<string, unknown>, observe?:Context['observe']): Promise<Record<string, unknown>>
  id(): string
}
export class McpError extends Error {
  constructor(public code: string, public hint?: string) { super(code) }
}
export interface Tool {
  name: string
  description: string
  permission: 'read' | 'write' | 'service' | 'navigate'
  schema: z.ZodObject
  run(ctx: Context, input: unknown): Promise<Record<string, unknown>>
}
export function tool<S extends z.ZodObject>(
  name: string, description: string, schema: S,
  run: (ctx: Context, input: z.output<S>) => Promise<Record<string, unknown>>,
  permission: Tool['permission'] = 'read',
): Tool {
  return { name, description, schema, permission, async run(ctx, input) {
    const parsed = schema.safeParse(input)
    if (!parsed.success) throw new McpError('INVALID_ARGUMENTS', parsed.error.issues.slice(0, 4).map(issue => issue.path.join('.') + ' ' + issue.code).join(', '))
    ctx.check()
    return run(ctx, parsed.data)
  } }
}
