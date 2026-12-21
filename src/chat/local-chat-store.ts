/** Manager、Reader 和引导入口共用的同步编辑接口；持久化、迁移和分页由宿主仓储负责。 */
import { uiText } from '@/zotero/ui-preferences'
import { normalizeChatSources, type ChatSource } from './research-context'
import { historyForPreferences } from './chat-history-repository'
import {
  normalizeMessage,
  nonEmptyText,
  type LocalChatPreferenceStore,
  type LocalChatSession,
  type LocalChatMessage,
  type NewMessageInput,
  type NewSessionInput,
} from './chat-history-model'
export * from './chat-history-model'
export { ChatHistory, chatHistory } from './chat-history-repository'

export function readLocalChatState(preferences: LocalChatPreferenceStore) {
  return historyForPreferences(preferences).snapshot()
}
export function createLocalChatSession(
  preferences: LocalChatPreferenceStore,
  input: NewSessionInput = {},
): LocalChatSession {
  const now = input.now ?? new Date().toISOString()
  const id =
    input.id ??
    'chat-' +
      (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(16).slice(2))
  return historyForPreferences(preferences).create(
    {
      id,
      title: nonEmptyText(input.title, 80) || uiText('local-chat-store.new-conversation'),
      createdAt: now,
      updatedAt: now,
      pinnedAt: null,
      archivedAt: null,
      messages: [],
      sources: [],
    },
    input.activate !== false,
  )
}
export function selectLocalChatSession(prefs: LocalChatPreferenceStore, id: string) {
  const repo = historyForPreferences(prefs)
  repo.select(id)
  return repo.snapshot()
}
export function deleteLocalChatSession(prefs: LocalChatPreferenceStore, id: string) {
  const repo = historyForPreferences(prefs)
  repo.deleteNow([id])
  return repo.snapshot()
}
export function renameLocalChatSession(prefs: LocalChatPreferenceStore, id: string, title: string) {
  const repo = historyForPreferences(prefs)
  repo.renameNow(id, title)
  return repo.snapshot()
}
export function appendLocalChatMessage(prefs: LocalChatPreferenceStore, id: string, input: NewMessageInput) {
  const repo = historyForPreferences(prefs),
    message = normalizeMessage(input)
  if (message) repo.append(id, message)
  return repo.snapshot()
}
export function updateLocalChatMessage(
  prefs: LocalChatPreferenceStore,
  id: string,
  messageId: string,
  patch: Pick<Partial<LocalChatMessage>, 'text' | 'status' | 'interrupted' | 'research' | 'reading' | 'literatureCoverage' | 'toolCalls' | 'parts' | 'evidence'>,
) {
  const repo = historyForPreferences(prefs),
    previous = repo.cached(id)?.messages.find((m) => m.id === messageId)
  if (previous) {
    const next = normalizeMessage({
      ...previous,
      ...patch,
      ...(patch.text !== undefined ? { textRef: undefined } : {}),
    })
    if (next) repo.update(id, next)
  }
  return repo.snapshot()
}
export function refreshLocalChatSource(prefs: LocalChatPreferenceStore, id: string, source: ChatSource) {
  const repo = historyForPreferences(prefs),
    s = repo.cached(id)
  if (s)
    repo.updateSources(
      id,
      normalizeChatSources(s.sources.map((row) => (row.id === source.id ? source : row))),
      false,
    )
}
export function addLocalChatSources(prefs: LocalChatPreferenceStore, id: string, sources: readonly ChatSource[]) {
  const repo = historyForPreferences(prefs),
    s = repo.cached(id),
    additions = normalizeChatSources(sources)
  if (s && additions.length) {
    const ids = new Set(additions.map((item) => item.id))
    repo.updateSources(
      id,
      normalizeChatSources([...additions, ...s.sources.filter((item) => !ids.has(item.id))]),
      true,
    )
  }
  return repo.snapshot()
}
export function removeLocalChatSource(prefs: LocalChatPreferenceStore, id: string, sourceId: string) {
  const repo = historyForPreferences(prefs),
    s = repo.cached(id)
  if (s?.sources.some((source) => source.id === sourceId))
    repo.updateSources(
      id,
      s.sources.filter((source) => source.id !== sourceId),
      true,
    )
  return repo.snapshot()
}
