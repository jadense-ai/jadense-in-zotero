/** 攻玉 API 客户端与当前 OCR 配置快照。 */
import { JadenseApiClient } from '@/jadense/api'
import { readConnection, type ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
type OcrCapability = { enabled: boolean; authorized: boolean; available: boolean; revision: number; modelId: string | null; displayName: string | null; reason: string | null }
export type AiCapabilities = { userId: string; ocr: OcrCapability }
export type JadenseOcrResult = { text: string; markdown: string; blocks: { text: string; kind?: string; box?: { coordinates: [number, number, number, number]; system: string } }[]; warnings: string[]; modelId: string; revision: number; operationId: string; billingStatus: string }
export function jadenseAiClient(host: ZoteroLike) {
  const connection = readConnection(host)
  if (!connection.token) throw new Error(uiText('jadense-ai.connect-your-jadense-account-in-connect-jadense'))
  const win = host.getMainWindow?.()
  return new JadenseApiClient({ ...connection, fetchImpl: win?.fetch.bind(win) })
}
export async function snapshotJadenseOcr(host: ZoteroLike, signal?: AbortSignal) {
  const endpoint = readConnection(host).baseUrl, client = jadenseAiClient(host), catalog = await client.getZoteroAiCapabilities(signal)
  const config = catalog.ocr
  if (!config?.authorized) throw new Error(uiText('jadense-ai.your-connection-lacks-access-to-jadense-ocr'))
  if (!config.available || !config.modelId) throw new Error(uiText('jadense-ai.jadense-ocr-is-unavailable-check-your-subscription'))
  return { client, config, userId: catalog.userId, endpoint, model: `${config.modelId}@${config.revision}` }
}
