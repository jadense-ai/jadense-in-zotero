/** 官方 arXiv 元数据与逐篇预生成评价的离线回放；只有入选后才展示评价，不调用网络或模型。 */
import { defaultProfile, type Paper, type Run } from './model'
import { delay } from './arxiv'
import { uiText as t } from '@/zotero/ui-preferences'
import sources from './demo-sources.json'
import { demoReviews } from './demo-reviews'

// 交错展示目标研究与邻近方向，既保留来源顺序也避免只在结尾出现未入选项。
const relevant = sources.papers.filter(paper => demoReviews[paper.id])
const adjacent = sources.papers.filter(paper => !demoReviews[paper.id])
export const demoPapers: Paper[] = relevant.flatMap((paper, index) => [paper, adjacent[index]]).concat(adjacent.slice(relevant.length))

export function makeDemo(): Run {
  const dates = demoPapers.map(paper => paper.published).sort()
  return { id: 'demo', mode: 'jadense', source: 'demo', account: '', started: new Date().toISOString(), status: 'running', stage: t('准备检索词', 'Preparing keywords'), profile: { ...defaultProfile(), keywords: ['检索增强生成','面向生成式问答的检索与评估'], review: true }, from: dates[0], to: dates.at(-1)!, keywords: ['retrieval augmented generation','retrieval and evaluation for generative question answering'], total: demoPapers.length, candidates: [], warnings: [] }
}

/** 约 30 秒：发现 36 篇 → 逐篇 Jev 判断回放 → 入选条目的 AI 预评回放；取消后不再推进。 */
export async function playDemo(run: Run, signal: AbortSignal, update: () => void) {
  try {
    signal.throwIfAborted(); update(); await delay(600, signal)
    run.stage = t('检索 arXiv', 'Searching arXiv'); update()
    for (const paper of demoPapers) {
      await delay(100, signal)
      run.candidates.push({ paper, decision: 'pending', review: 'off', imports: [] }); update()
    }
    for (const row of run.candidates) {
      signal.throwIfAborted()
      run.current = row.paper.id; run.stage = t('Jev 相关性审查', 'Jev relevance screening'); update(); await delay(450, signal)
      const prepared = demoReviews[row.paper.id]
      row.decision = prepared ? 'accepted' : 'rejected'
      if (prepared && run.profile.review) row.review = 'pending'
      update()
      if (!prepared || !run.profile.review) continue
      run.stage = t('AI 摘要预评', 'AI abstract review'); update(); await delay(600, signal)
      row.text = prepared.text; row.reviewData = prepared.reviewData; row.score = prepared.score ? { ...prepared.score } : undefined; row.review = 'complete'; update()
    }
    run.status = 'complete'
  } catch { run.status = 'stopped' } finally { delete run.current; run.stage = ''; update() }
}
