/** 预评真实输出回归：模型结构、旧 JSON 外壳和 Markdown 都经过同一读取边界。 */
import { describe, expect, it } from 'vitest'
import { parseReview, reviewInstructions, reviewResponseFormat } from './evaluation'

const structured = { overview: '通过 $E=mc^2$ 研究能量转换。', relevance: [{ interestIndex: 0, reason: '为目标方法提供实验设计参考。' }], highlights: [{ title: '测量方法', detail: '结合宽带信号和时域门控。' }], score: 8 }
describe('radar review output', () => {
  it('recovers the screenshot JSON fence followed by a technical explanation', () => {
    const text = '【基于标题与摘要的学术预评】\n\n**研究概述**\n样例研究。'
    const result = parseReview('```json\n' + JSON.stringify({ text, score: null }) + '\n```\n说明：needScore 为 false。')
    expect(result.text).toBe(text)
    expect(result.text).not.toContain('needScore')
  })
  it('reads canonical sections and drops only malformed optional entries', () => {
    const result = parseReview(JSON.stringify({ ...structured, extra: true, score: 99, relevance: [...structured.relevance, null, { interestIndex: -1, reason: 'bad' }], highlights: [...structured.highlights, {}] }))
    expect(result.reviewData).toEqual({ version: 1, overview: structured.overview, relevance: structured.relevance, highlights: structured.highlights })
    expect(result.text).toContain('测量方法')
    expect(result.score).toBeUndefined()
  })
  it('keeps readable subsets and does not count an empty object or a score as a review', () => {
    expect(parseReview(JSON.stringify({ highlights: structured.highlights })).reviewData?.highlights).toHaveLength(1)
    expect(parseReview('{"score":8}').text).toBe('')
    expect(parseReview('{}').text).toBe('')
    expect(parseReview('```json\n{"overview": "unfinished').text).toBe('')
  })
  it('accepts prefixes, braces inside strings and a JSON-encoded legacy string', () => {
    expect(parseReview('结果：' + JSON.stringify({ ...structured, overview: '研究 {x} 与 "y"。' }) + '\n完成').reviewData?.overview).toBe('研究 {x} 与 "y"。')
    expect(parseReview(JSON.stringify('旧正文\n下一行')).text).toBe('旧正文\n下一行')
    expect(parseReview('**研究概述**\n正文和 $x_i$')).toEqual({ text: '**研究概述**\n正文和 $x_i$' })
  })
  it('preserves scientific text, long content and unsafe markup as data for the safe renderer', () => {
    const overview = '<script>alert(1)</script> ' + '$\\alpha$ '.repeat(1000)
    expect(parseReview(JSON.stringify({ ...structured, overview })).reviewData?.overview).toBe(overview.trim())
  })
  it('owns a complete portable schema and a concrete, positive writing contract', () => {
    expect(reviewResponseFormat.schema.required).toEqual(['overview', 'relevance', 'highlights', 'score'])
    expect(reviewResponseFormat.fallback).toBe('text')
    expect(reviewInstructions).toContain('interestIndex')
    expect(reviewInstructions).toContain('250–450')
    expect(reviewInstructions).not.toContain('按研究概述、兴趣相关性、关注点、局限')
  })
})
