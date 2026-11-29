// @vitest-environment jsdom
/** 角色场景使用真实计数，隐藏内部模型名与题录，未知检索总量不伪造百分比。 */
import { expect, it, vi } from 'vitest'
vi.mock('@/zotero/ui-preferences',()=>({uiText:(text:string)=>text}))
import { createProgress } from './progress'
import { makeDemo, demoPapers } from './demo'
it('switches between indeterminate discovery and confirmed screening progress',()=>{
  const progress=createProgress(document),run=makeDemo()
  run.stage='检索文献源';progress.update(run)
  const bar=progress.root.querySelector('[role=progressbar]')!
  expect(bar.hasAttribute('aria-valuenow')).toBe(false)
  run.stage='Jev 相关性审查';run.candidates=[{paper:demoPapers[0],decision:'pending',review:'off',imports:[]}];progress.update(run)
  expect(bar.getAttribute('aria-valuenow')).toBe(String(run.candidates.filter(row=>row.decision!=='pending').length))
  expect(progress.root.textContent).not.toContain('Jev')
  expect(progress.root.textContent).not.toContain(run.candidates[0].paper.title)
  expect(progress.orb.querySelectorAll('.discovery-welcome-paper')).toHaveLength(2)
  expect(progress.orb.querySelector('.discovery-welcome-companion')).toBeTruthy()
})
