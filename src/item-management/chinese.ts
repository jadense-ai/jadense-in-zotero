import { Converter } from 'opencc-js/t2cn'

export const hasHan = (value: string) => /\p{Script=Han}/u.test(value)
let simplify: ReturnType<typeof Converter> | undefined

export function chineseMatchKey(value: string): string {
  const normalized = value.normalize('NFKC').trim().toLowerCase()
  if (!hasHan(normalized)) return normalized.replace(/\s+/gu, ' ')
  simplify ??= Converter({ from: 't', to: 'cn' })
  // Keep numeric boundaries (2.0 vs 20) and every subtitle word.
  return simplify(normalized).replace(/(?<!\d)\p{P}|\p{P}(?!\d)/gu, ' ')
    .replace(/(?<=\p{Script=Han})\s+(?=[\p{Script=Han}\d])|(?<=\d)\s+(?=\p{Script=Han})/gu, '')
    .replace(/\s+/gu, ' ').trim()
}
