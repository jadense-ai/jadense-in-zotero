/** Offline examples based on the arXiv abstracts in demo-sources.json. */
import en from '../../locale/en-US/demo-reviews.json'
import zh from '../../locale/zh-CN/demo-reviews.json'
import tw from '../../locale/zh-TW/demo-reviews.json'
import ja from '../../locale/ja-JP/demo-reviews.json'
import ko from '../../locale/ko-KR/demo-reviews.json'
import { getUiLocale } from '@/i18n/locale'
import type { PaperReview, ReviewData } from './model'
import { reviewText } from './evaluation'

const reviews = { 'zh-CN': zh, 'en-US': en, 'zh-TW': tw, 'ja-JP': ja, 'ko-KR': ko }

/** The module loads before Zotero supplies its locale. Resolve only on playback. */
export function hasDemoReview(id: string): id is keyof typeof en {
  return Object.hasOwn(en, id)
}

export function demoReview(id: string): PaperReview | undefined {
  if (!hasDemoReview(id)) return
  const { score, overview, relevance, highlights } = reviews[getUiLocale()][id]
  const reviewData: ReviewData = { version: 1, overview, relevance: [{ interestIndex: 0, reason: relevance }], highlights }
  return { score: { value: score, source: 'precomputed-ai' }, reviewData, text: reviewText(reviewData) }
}
