import { describe, expect, it } from 'vitest'
import { chatMessagesCost, compactChatMessages } from './chat-context'
import { planLiteratureContext, priorLiteratureText } from './literature-context'
import { localChatMessages, type TextChatMessage } from './text-chat'
import { textTokenCost } from './token-budget'

const thread: TextChatMessage[] = [
  { role: 'user', id: 'goal', text: '我只关心实验组与安慰剂组的基线差异。' },
  { role: 'assistant', id: 'finding', text: '背景。'.repeat(2000) + '控制组有 37 人，置信区间较宽。' + '附录。'.repeat(2000) },
  { role: 'user', id: 'q2', text: '核实样本排除标准' },
  { role: 'assistant', id: 'a2', text: '表 2 排除了 "Dropout" 🧪。\n' },
  { role: 'user', id: 'q3', text: '控制组有多少人？' },
]

describe('request-only chat context compression', () => {
  it('preserves early goals, matched findings and recent turns without changing local history', () => {
    const snapshot = structuredClone(thread)
    const result = compactChatMessages(thread, 900)
    expect(result.compressed).toBe(true)
    expect(result.messages[0].text).toContain(thread[0].text)
    expect(result.messages[0].text).toContain('37 人')
    expect(result.messages.slice(-3)).toEqual(thread.slice(-3))
    expect(result.weight).toBeLessThanOrEqual(900)
    expect(result.weight).toBe(textTokenCost(JSON.stringify(localChatMessages(result.messages))))
    expect(thread).toEqual(snapshot)
  })

  it('keeps intact short histories, including escapes, and never shortens the current question', () => {
    const size = textTokenCost(JSON.stringify(localChatMessages(thread)))
    expect(chatMessagesCost(thread)).toBe(size)
    expect(compactChatMessages(thread, size)).toEqual({ compressed: false, messages: thread, weight: size })
    expect(compactChatMessages(thread, 5).messages).toEqual(thread.slice(-1))
  })

  it('maps prior citations to live physical page hints only for the same linked PDF version', () => {
    const source = { itemID: 3, libraryID: 1, itemKey: 'PRIVATE_KEY', title: 'Trial', modificationTime: 12 }
    const pdf = { ...source, id: 'file', kind: 'file' as const, contentType: 'application/pdf', text: '', citation: '' }
    const evidence = { entries: [{ id: 's1b4', sourceNumber: 1, source, pageIndex: 6, pageLabel: 'iii', rects: [], quote: 'PRIVATE_PASSAGE' }] }
    const previous = 'Effect [[evidence:s1b4]]'
    const mapped = priorLiteratureText(previous, evidence, [{ ...pdf, itemKey: 'OTHER' }, pdf])
    expect(mapped).toContain('S2')
    expect(mapped).toContain('7')
    expect(mapped).not.toMatch(/s1b4|PRIVATE_/u)
    expect(priorLiteratureText(previous, evidence, [])).toBe('Effect ')
    expect(priorLiteratureText(previous, evidence, [{ ...pdf, modificationTime: 13 }])).toBe('Effect ')
  })

  it('lets older history yield to evidence and only rejects a known overflow of the current input', () => {
    const plan = planLiteratureContext(thread, thread.at(-1)!.text, { input: 8000, maximum: 10000 }, false)
    expect(plan.compressed).toBe(true)
    expect(plan.evidenceLimit).toBeGreaterThan(4096)
    expect(plan.messages.at(-1)).toEqual(thread.at(-1))
    const oversized = [{ ...thread[0], text: '超长新问题'.repeat(5000) }]
    expect(() => planLiteratureContext(oversized, '', { input: 8000, maximum: 10000 }, false))
      .toThrow(expect.objectContaining({ code: 'AI_INPUT_CONTEXT_LIMIT' }))
    expect(planLiteratureContext(oversized, '', { input: 8000 }, false).messages).toEqual(oversized)
  })
})
