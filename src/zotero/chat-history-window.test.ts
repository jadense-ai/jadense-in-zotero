/** 工作台和多个 Reader 复用唯一原生窗体；重新唤起后，只有最后一个调用方接收选择。 */
import { expect, it, vi } from 'vitest'
import { closeChatHistoryWindow, openChatHistoryWindow, type ChatHistoryContext } from './chat-history-window'
vi.mock('@/chat/local-chat-store', () => ({ chatHistory: () => ({}) }))
vi.mock('./chat-runtime', () => ({ chatRuntime: () => ({ busy: false }) }))

it('reuses the native window across callers and returns to the latest owner', async () => {
  const popup = {
    closed: false, focus: vi.fn(), close: vi.fn(), addEventListener: vi.fn(), receiveChatHistory: vi.fn(),
    JadenseChatHistory: undefined as ChatHistoryContext | undefined,
  }
  const first = { openDialog: vi.fn(() => popup), focus: vi.fn(), closed: false } as unknown as Window
  const second = { focus: vi.fn(), closed: false } as unknown as Window
  const firstOpen = vi.fn(), secondOpen = vi.fn(), host = {}
  expect(openChatHistoryWindow(host, first, firstOpen)).toBe(true)
  expect(openChatHistoryWindow(host, second, secondOpen, { query: 'cell' })).toBe(true)
  const context = popup.JadenseChatHistory!
  expect(context.options.query).toBe('cell')
  expect(popup.receiveChatHistory).toHaveBeenCalledWith(context)
  await context.onOpen('paper', 'message')
  expect(secondOpen).toHaveBeenCalledWith('paper', 'message')
  expect(firstOpen).not.toHaveBeenCalled()
  expect(second.focus).toHaveBeenCalled()
  closeChatHistoryWindow(host)
  expect(popup.close).toHaveBeenCalledTimes(1)
})
