/** 雷达预评阅读组件：固定语义栏目，安全 Markdown，更新不替换已完成正文和选区。 */
import { updateChatMarkdown } from '@/chat/markdown'
import { uiText as t } from '@/zotero/ui-preferences'
import { element as el } from './dialog'
import { normalizeReviewData, parseReview } from './evaluation'
import type { Candidate, Run } from './model'

export function createReviewView(doc: Document) {
  const root = el(doc, 'div', 'lt-review-content')
  let previous = ''
  const markdown = (content: string, className = '') => {
    const node = el(doc, 'div', `lt-review-prose ${className}`.trim())
    updateChatMarkdown(node, content)
    return node
  }
  const section = (label: string) => {
    const node = el(doc, 'section', 'lt-review-section')
    node.append(el(doc, 'h4', 'lt-review-label', label))
    root.append(node)
    return node
  }
  return {
    root,
    update(row: Candidate, run: Run) {
      const key = JSON.stringify([row.reviewData, row.text, row.review, run.status, run.profile.keywords, t('研究概述', 'Overview')])
      if (key === previous) return
      previous = key
      const parsed = parseReview(row.text ?? '')
      const data = normalizeReviewData(row.reviewData) ?? parsed.reviewData
      root.replaceChildren()
      if (data) {
        if (data.overview) section(t('研究概述', 'Overview')).append(markdown(data.overview, 'lt-review-overview'))
        if (data.relevance.length) {
          const related = section(t('兴趣关联', 'Research relevance'))
          for (const item of data.relevance) {
            const line = el(doc, 'div', 'lt-review-relevance')
            const interest = run.profile.keywords[item.interestIndex]
            if (interest) line.append(el(doc, 'span', 'lt-review-interest', interest))
            line.append(markdown(item.reason)); related.append(line)
          }
        }
        if (data.highlights.length) {
          const list = el(doc, 'ul', 'lt-review-highlights')
          for (const item of data.highlights) {
            const entry = el(doc, 'li')
            if (item.title) entry.append(markdown(item.title, 'lt-review-highlight-title'))
            entry.append(markdown(item.detail)); list.append(entry)
          }
          section(t('阅读亮点', 'Reading highlights')).append(list)
        }
      } else if (parsed.text) root.append(markdown(parsed.text, 'lt-review-legacy'))
      else {
        const message = row.review === 'unavailable' ? t('来源未提供摘要，已跳过摘要预评。', 'No abstract supplied; abstract review skipped.')
          : row.review === 'failed' || row.review === 'complete' ? t('AI 预评未完成，入选结果已保留。', 'AI review incomplete; paper remains selected.')
          : run.status === 'running' ? t('正在生成预评…', 'Preparing review…') : t('预评未完成', 'Review incomplete')
        const status = el(doc, 'p', 'lt-muted lt-review-status', message)
        status.setAttribute('role', 'status'); root.append(status)
      }
    },
  }
}
