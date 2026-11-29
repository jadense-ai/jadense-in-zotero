/** 本地运行的用户进度投影：不展示模型名、请求细节或正在判断的单篇题录。 */
import { uiText as t } from '@/zotero/ui-preferences'
import type { Run } from './model'
import { element as el } from './dialog'
import { createWelcome } from './visuals'

export function createProgress(doc: Document) {
  const root = el(doc, 'section', 'lt-grid lt-discovery-progress')
  root.setAttribute('aria-label', t('发现进度', 'Discovery progress'))
  const orb = createWelcome(doc)
  orb.setAttribute('class', 'lt-progress-orb')
  const caption = el(doc, 'div', 'lt-progress-caption'), label = el(doc, 'h2'), description = el(doc, 'p')
  caption.setAttribute('role', 'status'); caption.setAttribute('aria-live', 'polite'); caption.setAttribute('aria-atomic', 'true')
  caption.append(label, description)
  const track = el(doc, 'div', 'lt-progress-track'), fill = el(doc, 'span')
  track.setAttribute('role', 'progressbar'); track.setAttribute('aria-valuemin', '0'); track.append(fill)
  const art=el(doc,'div','discovery-welcome-art');art.append(orb)
  root.append(art, caption, track)
  return { root, orb, update(run?: Run) {
    const rows = run?.candidates ?? [], searching = /检索文献|Searching literature/i.test(run?.stage ?? '')
    const done = rows.filter(row => row.decision !== 'pending').length
    const accepted = rows.filter(row => row.decision === 'accepted'), reviewing = done === rows.length && accepted.some(row => row.review === 'pending')
    const total = !searching && rows.length ? (reviewing ? accepted.length : rows.length) : undefined
    const completed = reviewing ? accepted.filter(row => row.review !== 'pending').length : done
    label.textContent = searching ? t('正在寻找近期文献', 'Finding recent papers') : !rows.length ? t('正在准备这次发现', 'Preparing your discovery') : reviewing ? t('正在整理阅读提示', 'Preparing reading notes') : t('正在筛选与你相关的研究', 'Finding research relevant to you')
    description.textContent = total ? t(`本阶段已完成 ${completed} / ${total} 篇`, `${completed} / ${total} papers in this stage`) : t('小玉正在为你寻找值得读的新研究', 'Xiaoyu is looking for research worth reading')
    track.setAttribute('aria-label', label.textContent); track.dataset.indeterminate = String(!total)
    if (total) { track.setAttribute('aria-valuemax', String(total)); track.setAttribute('aria-valuenow', String(completed)) }
    else { track.removeAttribute('aria-valuemax'); track.removeAttribute('aria-valuenow') }
    fill.style.width = total ? `${completed / total * 100}%` : '32%'
  } }
}

export const progressStyles = `
.lt-discovery-progress{min-height:calc(100vh - 180px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:40px 20px 64px;text-align:center}
.lt-progress-orb{width:400px;max-width:100%;height:auto;aspect-ratio:1.6;overflow:visible;flex-shrink:0}
.lt-progress-caption h2{font-family:inherit;font-size:calc(20px * var(--jdx-font-scale,1));font-weight:500;margin:0 0 10px}.lt-progress-caption p{color:var(--jdx-muted);font-size:calc(13px * var(--jdx-font-scale,1));margin:0;font-variant-numeric:tabular-nums}
.lt-progress-track{width:280px;max-width:90%;height:5px;border-radius:99px;background:var(--jdx-line);overflow:hidden}
.lt-progress-track span{display:block;height:100%;border-radius:inherit;background:var(--jdx-green);transition:width .5s ease}
.lt-progress-track[data-indeterminate=true] span{animation:lt-progress-travel 1800ms ease-in-out infinite alternate paused}
.lt-discovery-progress:has(.lt-progress-orb[data-motion-visible=true]) .lt-progress-track span{animation-play-state:running}
@keyframes lt-progress-travel{from{transform:translateX(0)}to{transform:translateX(215%)}}
@media(prefers-reduced-motion:reduce){.lt-discovery-progress *{animation:none!important;transition:none!important}}
`
