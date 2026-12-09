import { describe, expect, it } from 'vitest'
import { normalizeMessage } from './chat-history-model'
import {
  TimelineAccumulator,
  groupTimelineSegments,
  normalizeMessageParts,
  visibleMessageText,
} from './chat-timeline'

describe('chat timeline', () => {
  it('keeps reasoning, transition, parallel tools and final text in event order', () => {
    let now = 1_000
    const timeline = new TimelineAccumulator(() => now)
    timeline.apply({ type: 'start-step', stepIndex: 0 })
    timeline.apply({ type: 'reasoning-start', id: 'reason' })
    now += 2_000
    timeline.apply({ type: 'reasoning-delta', id: 'reason', delta: 'Check both sources.' })
    timeline.apply({ type: 'reasoning-end', id: 'reason' })
    timeline.apply({ type: 'text-start', id: 'preamble' })
    timeline.apply({ type: 'text-delta', id: 'preamble', delta: 'I will inspect both files.' })
    timeline.apply({ type: 'text-end', id: 'preamble' })
    timeline.apply({ type: 'tool-input-start', id: 'a', toolName: 'inspect_source' })
    timeline.apply({ type: 'tool-input-start', id: 'b', toolName: 'search_source' })
    timeline.apply({ type: 'tool-call', toolCallId: 'a', toolName: 'inspect_source', input: { source_id: 'S1' } })
    timeline.apply({ type: 'tool-call', toolCallId: 'b', toolName: 'search_source', input: { source_id: 'S2', query: 'method' } })
    now += 500
    timeline.apply({ type: 'tool-result', toolCallId: 'b', summary: 'No hits', detail: { hitCount: 0 } })
    now += 500
    timeline.apply({ type: 'tool-result', toolCallId: 'a', summary: '12 pages', detail: { pageCount: 12 } })
    timeline.apply({ type: 'start-step', stepIndex: 1 })
    timeline.apply({ type: 'text-start', id: 'answer' })
    timeline.apply({ type: 'text-delta', id: 'answer', delta: 'The answer [[evidence:s1b1]].' })
    const parts = timeline.finalize()
    expect(parts.map(part => part.type)).toEqual(['reasoning', 'text', 'tool', 'tool', 'text'])
    expect(parts[0]).toMatchObject({ id: 'reason', durationMs: 2_000, status: 'complete' })
    expect(parts[2]).toMatchObject({ id: 'a', status: 'complete', durationMs: 1_000 })
    expect(parts[3]).toMatchObject({ id: 'b', detail: { hitCount: 0 }, durationMs: 500 })
    expect(visibleMessageText(parts)).toBe('I will inspect both files.\n\nThe answer [[evidence:s1b1]].')
    const groups = groupTimelineSegments(parts)
    expect(groups.map(group => group.type)).toEqual(['process', 'text', 'process', 'text'])
    expect(groups[0]).toMatchObject({ reasoningMs: 2_000, toolCount: 0, errorCount: 0, running: false })
    expect(groups[2]).toMatchObject({ reasoningMs: 0, toolCount: 2, errorCount: 0, running: false })
    expect(parts).not.toBe(timeline.snapshot())
  })

  it('keeps repeated provider IDs distinct and closes interruptions without empty tails', () => {
    let now = 0
    const timeline = new TimelineAccumulator(() => now)
    for (let index = 0; index < 2; index += 1) {
      timeline.apply({ type: 'start-step', stepIndex: index })
      timeline.apply({ type: 'reasoning-start', id: 'reasoning-0' })
      now += 1_000
      if (index === 0) timeline.apply({ type: 'reasoning-end', id: 'reasoning-0' })
      timeline.apply({ type: 'text-delta', id: 'answer', delta: index ? 'Second' : 'First' })
      timeline.apply({ type: 'text-end', id: 'answer' })
    }
    timeline.apply({ type: 'tool-input-start', id: 'tool', toolName: 'read_source' })
    timeline.apply({ type: 'text-start', id: 'empty' })
    timeline.apply({ type: 'text-end', id: 'empty' })
    const parts = timeline.finalize('interrupted')
    expect(new Set(parts.map(part => part.id)).size).toBe(parts.length)
    expect(parts.filter(part => part.type === 'text').map(part => part.text)).toEqual(['First', 'Second'])
    expect(parts.find(part => part.id === 'reasoning-0')).toMatchObject({ status: 'complete' })
    expect(parts.find(part => part.id === 'reasoning-0-1')).toMatchObject({ status: 'interrupted', durationMs: 1_000 })
    expect(parts.at(-1)).toMatchObject({ id: 'tool', status: 'interrupted' })
  })

  it('bounds deserialized parts and restores legacy message text without adding a timeline', () => {
    const parts = normalizeMessageParts(Array.from({ length: 700 }, (_value, index) => ({
      type: 'text', id: `text-${index}`, text: 'x'.repeat(1_000),
    })))
    expect(parts).toHaveLength(400)
    expect(parts!.reduce((total, part) => total + (part.type === 'text' ? part.text.length : 0), 0)).toBeLessThanOrEqual(400_000)
    const restored = normalizeMessage({
      id: 'm', role: 'assistant', text: 'Legacy answer', createdAt: '2026-12-09T00:00:00Z', status: 'complete',
      parts: [
        { type: 'reasoning', id: 'r', text: 'Hidden', status: 'streaming' },
        { type: 'tool', id: 't', toolName: 'read_source', status: 'running', label: 'Reading', detail: { pages: ['1'] } },
      ],
    })
    expect(restored?.parts).toEqual([
      expect.objectContaining({ id: 'r', status: 'interrupted' }),
      expect.objectContaining({ id: 't', status: 'interrupted', detail: { pages: ['1'] } }),
    ])
    expect(restored?.text).toBe('Legacy answer')
    const legacy = normalizeMessage({ id: 'old', role: 'assistant', text: 'Old answer', createdAt: '2026-12-09T00:00:00Z', status: 'complete' })
    expect(legacy?.text).toBe('Old answer')
    expect(legacy?.parts).toBeUndefined()
  })
})
