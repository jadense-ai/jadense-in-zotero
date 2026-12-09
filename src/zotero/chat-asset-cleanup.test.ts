/** 回收只处理已删除会话真实引用的 UUID。归档、其他会话、草稿与在途上传分别有独立生命周期。 */
import { expect, it, vi } from 'vitest'
import { pruneDeletedChatAssets } from './chat-asset-cleanup'
import { chatDocuments } from './chat-documents'
import type { ChatSource } from '@/chat/research-context'
import type { ZoteroLike } from './runtime'

it('only removes unreferenced assets from deleted sessions and retains draft documents', async () => {
  const ids = Array.from({ length: 5 }, (_, i) => '11111111-1111-4111-a111-' + String(i).padStart(12, '0'))
  const image = (id: string) => ({ id, name: 'image.png', origin: 'upload' as const })
  const file = (id: string) => ({ id, name: 'paper.txt', mimeType: 'text/plain', size: 4 })
  const source = (id: string) => ({ document: { id } } as ChatSource)
  const remove = vi.fn(async () => {})
  const host = {} as ZoteroLike
  vi.stubGlobal('IOUtils', { remove })
  vi.stubGlobal('PathUtils', { profileDir: '/isolated', join: (...parts: string[]) => parts.join('/') })
  const cache = chatDocuments(host)
  const dispose = cache.watchDraftSources(() => [source(ids[1])])
  const documents = vi.spyOn(cache.store, 'delete').mockResolvedValue()
  try {
    await pruneDeletedChatAssets({
      images: [image(ids[0]), image(ids[1]), image('../invalid')],
      files: [file(ids[2]), file(ids[3])],
      sources: [source(ids[0]), source(ids[1]), source(ids[2])],
    }, { images: [image(ids[1])], files: [file(ids[3])], sources: [source(ids[0])] }, host)
    expect(remove.mock.calls).toEqual([
      ['/isolated/jadense-chat-images/' + ids[0] + '.txt'],
      ['/isolated/jadense-chat-files/' + ids[2] + '.json'],
      ['/isolated/jadense-chat-files/' + ids[2] + '.bin'],
    ])
    expect(documents.mock.calls).toEqual([[ids[2]]])
    // 新上传的文件仍未进入历史，目录中其他文件始终不进入候选。
    expect(remove).not.toHaveBeenCalledWith(expect.stringContaining(ids[4]))
  } finally {
    dispose()
    vi.unstubAllGlobals()
  }
})
