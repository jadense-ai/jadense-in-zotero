import type { ZoteroLike } from '@/zotero/runtime'
import type { Store, Tool } from '../types'
import { McpError } from '../types'
import { SemanticIndex, blank, type Control, type Options } from './service'
import { searchTools } from './search'

let service: SemanticIndex | undefined

export async function startSemantic(zotero: ZoteroLike, store: Store, libraries: () => number[]) {
  stopSemantic()
  const current = service = new SemanticIndex(zotero, store, libraries)
  await current.start()
}

export function refreshSemantic() { service?.refresh() }
export function stopSemantic() {
  service?.stop()
  service = undefined
}
export function semanticStatus() { return service?.status() ?? blank() }
export async function controlSemantic(action: Control, options: Options = {}) {
  if (!service) throw new McpError('MCP_DISABLED')
  await service.control(action, options)
}
export const semanticTools: Tool[] = searchTools(ctx =>
  service?.zotero === ctx.zotero && service.store === ctx.store && service.current() ? service : undefined)
