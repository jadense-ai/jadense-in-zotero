// @vitest-environment jsdom
import { expect, it } from 'vitest'
import type { LocalChatMessage } from '@/chat/local-chat-store'
import { renderMessage } from './chat-message-ui'

function fixture(role: LocalChatMessage['role']) {
  const elements = { messageList: document.createElement('div'), chatStatus: document.createElement('span'), chatLatest: document.createElement('button') }
  const row: LocalChatMessage = { id: 'one', role, status: 'streaming', text: '', createdAt: '' }
  const update = (change: Partial<LocalChatMessage>, old?: HTMLElement) => renderMessage(elements, {}, { ...row, ...change }, old)
  return { update }
}

it('keeps the author, body and controls stable while a reply streams and completes', () => {
  const { update } = fixture('assistant')
  const node = update({})
  const body = node.querySelector<HTMLElement>('.jdx-chat-message-body')!
  const activity = node.querySelector<HTMLElement>('.jdx-chat-turn-activity')!
  const copy = node.querySelector<HTMLButtonElement>('[data-copy-message]')!
  expect(node.getAttribute('aria-label')).toBe('Jadense')
  expect([body.hidden, activity.hidden, copy.disabled]).toEqual([true, false, true])
  update({ text: 'First' }, node)
  expect([body.hidden, activity.hidden, copy.disabled]).toEqual([false, false, false])
  update({ text: 'First and last', status: 'complete' }, node)
  expect(node.querySelector('.jdx-chat-message-body')).toBe(body)
  expect(node.querySelector('[data-copy-message]')).toBe(copy)
  expect(body.textContent?.trim()).toBe('First and last')
  expect(activity.hidden).toBe(true)
})

it('distinguishes prompts from replies and keeps partial text on interruption', () => {
  const prompt = fixture('user').update({ text: 'Question', status: 'complete' })
  expect(prompt.getAttribute('aria-label')).toMatch(/你|You/)
  expect(prompt.querySelector('.jdx-chat-turn-activity')).toBeNull()
  const reply = fixture('assistant').update({ text: 'Partial', status: 'failed', interrupted: true })
  expect(reply.querySelector('.jdx-chat-message-body')?.textContent?.trim()).toBe('Partial')
  expect(reply.querySelector('.jdx-chat-message-outcome')?.textContent).toBeTruthy()
  expect(reply.querySelector<HTMLElement>('.jdx-chat-turn-activity')?.hidden).toBe(true)
})
