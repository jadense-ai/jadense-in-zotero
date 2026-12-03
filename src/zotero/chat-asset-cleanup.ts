/** 删除已确认的会话后，按删除事务给出的候选与剩余引用回收插件专用文件。 */
import type { ChatSource } from '@/chat/research-context'
import type { LocalChatImage } from '@/chat/image-input'
import type { LocalChatFile } from '@/chat/file-input'
import { removeChatImage } from './chat-images'
import { removeChatFile } from './chat-files'
import { chatDocuments } from './chat-documents'
import type { ZoteroLike } from './runtime'

type References = { images: LocalChatImage[]; files: LocalChatFile[]; sources: ChatSource[] }

/** 磁盘维护失败可留下可重用缓存；不会回滚已提交的删除或触碰其他会话。 */
export async function pruneDeletedChatAssets(deleted: References, retained: References, host: ZoteroLike) {
  const unused = (candidates: readonly { id: string }[], remaining: readonly { id: string }[]) => {
    const ids = new Set(candidates.map((row) => row.id))
    for (const row of remaining) ids.delete(row.id)
    return [...ids]
  }
  const documents = (sources: ChatSource[]) => sources.flatMap((row) => (row.document ? [row.document] : []))
  await Promise.allSettled([
    ...unused(deleted.images, retained.images).map(removeChatImage),
    ...unused(deleted.files, retained.files).map(removeChatFile),
    ...unused(documents(deleted.sources), documents(retained.sources)).map((id) =>
      chatDocuments(host).removeUnused(id),
    ),
  ])
}
