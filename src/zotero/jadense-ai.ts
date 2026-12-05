/** 攻玉 API 客户端与当前 OCR 配置快照。 */
import { JadenseApiClient } from '@/jadense/api'
import { readConnection, type ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
type OcrCapability = { enabled: boolean; authorized: boolean; available: boolean; revision: number; modelId: string | null; displayName: string | null; reason: string | null }
export type AiCapabilities = { userId: string; ocr: OcrCapability }
export type JadenseOcrResult = { text: string; markdown: string; blocks: { text: string; kind?: string; box?: { coordinates: [number, number, number, number]; system: string } }[]; warnings: string[]; modelId: string; revision: number; operationId: string; billingStatus: string }
export function jadenseAiClient(host: ZoteroLike) {
  const connection = readConnection(host)
  if (!connection.token) throw new Error(uiText('请在「连接攻玉」中连接攻玉账号。', 'Connect your Jadense account in Connect Jadense.'))
  const win = host.getMainWindow?.()
  return new JadenseApiClient({ ...connection, fetchImpl: win?.fetch.bind(win) })
}
export async function snapshotJadenseOcr(host: ZoteroLike, signal?: AbortSignal) {
  const endpoint = readConnection(host).baseUrl, client = jadenseAiClient(host), catalog = await client.getZoteroAiCapabilities(signal)
  const config = catalog.ocr
  if (!config?.authorized) throw new Error(uiText('当前账号连接未获使用攻玉 OCR 的授权，请在「连接攻玉」中重新授权。', 'Your connection lacks access to Jadense OCR. Reauthorize it in Connect Jadense.'))
  if (!config.available || !config.modelId) throw new Error(uiText('攻玉 OCR 当前不可用，请检查订阅或联系管理员配置模型。', 'Jadense OCR is unavailable. Check your subscription or ask an administrator to configure it.'))
  return { client, config, userId: catalog.userId, endpoint, model: `${config.modelId}@${config.revision}` }
}
