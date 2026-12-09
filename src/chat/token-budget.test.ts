/** 可选材料按问题选择当前请求片段，完整正文仍由上游存储保留。 */
import { describe, expect, it } from 'vitest'
import { fitTextContext, jsonStringTokenCost, textTokenCost } from './token-budget'

describe('optional text context', () => {
  it('estimates English, Chinese, digits, JSON and surrogate pairs accurately with exact additivity', () => {
    const english = 'We propose a unified transformer architecture for scientific document parsing.'
    const chinese = '我们提出了一种面向科研文献解析的统一模型架构，显著降低了长文解析开销。'
    const mixed = JSON.stringify({ id: 'p1-c0', text: `${english} ${chinese} 2026 😀`, pageIndex: 0, pageLabel: '1' })

    // 英文约 4 字符/token（含空格权重后约 0.22~0.26/字符），远低于旧版 1/3 高估
    expect(textTokenCost(english)).toBeGreaterThan(14)
    expect(textTokenCost(english)).toBeLessThan(22)
    // 中文按 0.875/字 + 0.75/全角标点，显著低于旧版 1.5/字高估
    expect(textTokenCost(chinese)).toBeGreaterThan(25)
    expect(textTokenCost(chinese)).toBeLessThan(35)
    // 严格可加性：按任意位置拆分求和与整串相等（无浮点误差）
    for (const splitAt of [1, 7, 32, mixed.length - 5]) {
      expect(textTokenCost(mixed.slice(0, splitAt)) + textTokenCost(mixed.slice(splitAt))).toBe(textTokenCost(mixed))
    }
    // 逐码点求和与整串严格相等（包含 Emoji 代理对）
    const perCodePoint = [...mixed].reduce((sum, ch) => sum + textTokenCost(ch), 0)
    expect(perCodePoint).toBe(textTokenCost(mixed))
  })

  it('keeps complete material when it fits', () => {
    expect(fitTextContext('Complete source 原文。', 900)).toEqual({ text: 'Complete source 原文。', limited: false })
  })

  it('matches serialized JSON costs for every BMP code unit, escaped controls and surrogate pairs', () => {
    for (let code = 0; code <= 0xffff; code++) {
      const text = `prefix${String.fromCharCode(code)}suffix`
      const expected = textTokenCost(JSON.stringify(text))
      if (jsonStringTokenCost(text) !== expected) throw new Error(`Incorrect JSON weight for U+${code.toString(16)}`)
    }
    for (const text of ['', '"\\\b\t\n\f\r\0', '科学 😀 𠀀', '\ud800\ud800\udc00\udc00', '\u2028\u2029']) {
      expect(jsonStringTokenCost(text)).toBe(textTokenCost(JSON.stringify(text)))
    }
  })

  it('keeps JSON escaping and Unicode intact under small serialized budgets', () => {
    const text = 'Quoted "evidence"\\\n科学 😀 \ud800 lone \udc00 \0 '.repeat(900)
    for (const budget of [0, 63, 64, 128, 512]) {
      const result = fitTextContext(text, budget, '科学 evidence')
      expect(result.limited).toBe(true)
      if (result.text) expect(textTokenCost(JSON.stringify(result.text))).toBeLessThanOrEqual(budget)
      expect(result.text).not.toMatch(/\ud83d(?!\ude00)|(?<!\ud83d)\ude00/u)
    }
  })

  it.each([
    { question: 'MITOCHONDRIA observations', target: 'Mitochondria observations: a specific decline in respiration. '.repeat(4), marker: 'specific decline' },
    { question: '线粒体呼吸链发生了哪些异常变化', target: '线粒体呼吸链异常下降，观察到特异性变化。'.repeat(4), marker: '呼吸链异常下降' },
  ])('retrieves relevant middle evidence within the serialized budget: $question', ({ question, target, marker }) => {
    const text = 'Background material. '.repeat(1500) + target + 'Other background material. '.repeat(1500)
    const fitted = fitTextContext(text, 900, question)
    expect(fitted.limited).toBe(true)
    expect(fitted.text).toContain(marker)
    expect(textTokenCost(JSON.stringify(fitted.text))).toBeLessThanOrEqual(900)
    expect(text).toContain(target)
  })
})
