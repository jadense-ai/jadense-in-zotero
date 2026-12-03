/** 工作台与 Reader 在不同 JS 环境中运行；窗体登记在 Zotero 单例，选择结果交还最后打开它的视图。 */
import { chromeContentUrl } from './chrome-registration'
import { chatRuntime } from './chat-runtime'
import { chatHistory } from '@/chat/local-chat-store'
import type { ZoteroLike } from './runtime'
import type { ZoteroManagerWindow } from './manager-window'

export type ChatHistoryScope = 'all' | 'pinned' | 'archived'
export type ChatHistoryOptions = { query?: string; scope?: ChatHistoryScope | 'active' }
export type ChatHistoryContext = {
  host: HostWithWindow
  history: ReturnType<typeof chatHistory>
  generatingSession: () => string
  onOpen: (sessionID: string, messageID?: string) => void | Promise<void>
  options: ChatHistoryOptions
}
export type ChatHistoryWindow = Window & {
  arguments?: [ChatHistoryContext]
  JadenseChatHistory?: ChatHistoryContext
  receiveChatHistory?: (context: ChatHistoryContext) => void
}
type HostWithWindow = ZoteroLike & { __jadenseChatHistoryWindow?: ChatHistoryWindow }

export function openChatHistoryWindow(host: HostWithWindow, owner: Window, onOpen: ChatHistoryContext['onOpen'], options: ChatHistoryOptions = {}) {
  const context: ChatHistoryContext = {
    host, history: chatHistory(host), options,
    generatingSession() { const runtime = chatRuntime(host); return runtime.busy ? runtime.activeSessionID : '' },
    async onOpen(id, messageID) {
      if (owner.closed) throw new Error('Conversation view closed')
      await onOpen(id, messageID)
      owner.focus()
    },
  }
  const existing = host.__jadenseChatHistoryWindow
  if (existing && !existing.closed) {
    existing.JadenseChatHistory = context
    existing.receiveChatHistory?.(context)
    existing.focus()
    return true
  }
  const caller = owner as ZoteroManagerWindow
  const main = caller.openDialog ? caller : host.getMainWindow?.() as ZoteroManagerWindow | null
  if (!main?.openDialog) return false
  const width = Math.max(1, Math.min(860, (main.screen?.availWidth || 1280) - 32))
  const height = Math.max(1, Math.min(680, (main.screen?.availHeight || 900) - 60))
  const opened = main.openDialog(chromeContentUrl('chat-history.xhtml'), 'jadense-in-zotero-chat-history',
    `chrome,dialog=no,titlebar,centerscreen,resizable,width=${width},height=${height}`, context) as ChatHistoryWindow | null
  if (!opened) return false
  opened.JadenseChatHistory = context
  host.__jadenseChatHistoryWindow = opened
  opened.focus()
  return true
}

export function closeChatHistoryWindow(host: HostWithWindow) {
  host.__jadenseChatHistoryWindow?.close()
  delete host.__jadenseChatHistoryWindow
}
