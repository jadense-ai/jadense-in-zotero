/**
 * 纯文本容量估算与可选材料选择；完整正文独立保存，仅当前请求使用检索片段。
 * 权重采用二进制精确分数（1/8 的整数倍），保证逐字符与整段估算严格可加（无浮点漂移），
 * 以零分配单遍扫描替代字符数组拆分，并贴近主流 BPE 分词器（GPT-4o / Gemini / Qwen / DeepSeek / Claude）。
 */
function codePointTokenWeight(code: number): number {
  if (code < 0x80) {
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return 0.25
    if (code === 0x20) return 0.125
    if (code >= 0x30 && code <= 0x39) return 0.5
    if (code === 0x0a || code === 0x0d || code === 0x09) return 0.5
    return 0.375
  }
  if (code <= 0x024f) return 0.5
  if (
    (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0xf900 && code <= 0xfaff)
  ) return 0.875
  if ((code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) return 0.75
  if (code > 0xffff) return 1.75
  return 1
}

/** 零分配、严格可加的轻量 Token 估算器。 */
export function textTokenCost(text: string): number {
  let sum = 0
  for (let i = 0; i < text.length; i++) {
    const first = text.charCodeAt(i)
    if (first >= 0xd800 && first <= 0xdbff && i + 1 < text.length) {
      const second = text.charCodeAt(i + 1)
      if (second >= 0xdc00 && second <= 0xdfff) {
        sum += codePointTokenWeight(((first - 0xd800) << 10) + (second - 0xdc00) + 0x10000)
        i++
        continue
      }
    }
    sum += codePointTokenWeight(first)
  }
  return sum
}

const JSON_QUOTE_COST = textTokenCost('""')

/** 完整正文保持在上游存储；超容量时优先问题相关片段并显式报告不完整覆盖。 */
export function fitTextContext(text: string, budget: number, question = ''): { text: string; limited: boolean } {
  const cost = (value: string) => textTokenCost(JSON.stringify(value))
  const unitCost = (value: string) => Math.max(0, textTokenCost(JSON.stringify(value)) - JSON_QUOTE_COST)
  if (cost(text) <= budget) return { text, limited: false }
  if (budget < 64) return { text: '', limited: true }
  const words = question.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? []
  const terms = [...new Set(words.flatMap(word => /^\p{Script=Han}+$/u.test(word) ? Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2)) : [word]))]
  const chunks: string[] = [], size = Math.max(64, Math.min(4000, Math.floor(budget / 4)))
  let chunk = '', used = 0
  for (const char of text) {
    const n = unitCost(char)
    if (chunk && used + n > size) { chunks.push(chunk); chunk = ''; used = 0 }
    chunk += char; used += n
  }
  if (chunk) chunks.push(chunk)
  const ranked = chunks.map((value, index) => ({ value, index, score: terms.reduce((n, term) => n + Number(value.toLowerCase().includes(term)), 0) }))
    .sort((a, b) => b.score - a.score || Number(b.index === chunks.length - 1) - Number(a.index === chunks.length - 1) || a.index - b.index)
  const selected: typeof ranked = []
  const build = () => selected.sort((a, b) => a.index - b.index).map(row => row.value).join('\n[…]\n')
  let selectedCost = 0
  for (const row of ranked) {
    const added = cost(row.value) + 8
    if (selectedCost + added <= budget - 32) { selected.push(row); selectedCost += added }
  }
  return { text: build(), limited: true }
}
