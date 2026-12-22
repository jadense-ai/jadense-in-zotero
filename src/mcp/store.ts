import type { HistoryConnection } from '@/chat/chat-history-database'
import type { ZoteroLike } from '@/zotero/runtime'
import { geckoModules } from '@/zotero/account-credential'
import type { Store } from './types'

export async function openStore(host: ZoteroLike): Promise<Store & { close(): Promise<void> }> {
  type Paths = {PathUtils?: {profileDir: string; join(...parts: string[]): string}}
  const paths = (globalThis as Paths).PathUtils ?? (host.getMainWindow?.() as Paths)?.PathUtils
  const sqlite = geckoModules(host)?.importESModule('resource://gre/modules/Sqlite.sys.mjs').Sqlite as {
    openConnection(options: {path: string}): Promise<HistoryConnection>
  }
  if (!paths || !sqlite) throw new Error('MCP_STORAGE')
  const db = await sqlite.openConnection({path: paths.join(paths.profileDir, 'jadense-mcp.sqlite')})
  try {
    await db.execute('PRAGMA synchronous=FULL')
    await db.execute('CREATE TABLE IF NOT EXISTS mcp_records (id TEXT PRIMARY KEY, data TEXT NOT NULL)')
    return {
      async get<T>(id: string) {
        const [row] = await db.execute('SELECT data FROM mcp_records WHERE id=:id', {id})
        return row ? JSON.parse(String(row.getResultByName('data'))) as T : undefined
      },
      async set(id, value) {
        await db.execute('INSERT OR REPLACE INTO mcp_records(id,data) VALUES(:id,:data)', {id, data: JSON.stringify(value)})
      },
      async delete(id) { await db.execute('DELETE FROM mcp_records WHERE id=:id', {id}) },
      async deletePrefix(prefix) {
        if (!prefix) throw new Error('MCP_PREFIX_REQUIRED')
        await db.execute('DELETE FROM mcp_records WHERE substr(id,1,length(:prefix))=:prefix', {prefix})
      },
      async sizes(prefix) {
        const rows = await db.execute(
          'SELECT id,length(CAST(data AS BLOB)) AS bytes FROM mcp_records WHERE substr(id,1,length(:prefix))=:prefix',
          {prefix},
        )
        return new Map(rows.map(row => [String(row.getResultByName('id')), Number(row.getResultByName('bytes'))]))
      },
      async keys(prefix) {
        const rows = await db.execute('SELECT id FROM mcp_records WHERE substr(id,1,length(:prefix))=:prefix', {prefix})
        return rows.map(row => String(row.getResultByName('id')))
      },
      close: () => db.close(),
    }
  } catch (e) { await db.close(); throw e }
}

export function randomID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,'0')).join('')
}
