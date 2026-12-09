import { settingsPrefs } from "./settings-store"
/** 本地功能成功计数与 GitHub Star 邀请；不读取身份、凭证或访问服务端。 */
import type { ZoteroLike } from './runtime'
import { shouldShowManagerQuickStart } from './manager-quick-start'
import { openHelpLink, REPOSITORY_URL } from './manager-help'
import { observeTheme, uiText } from './ui-preferences'

export const STAR_INVITATION_PREF = 'extensions.jadenseInZotero.starInvitation'
const DAY = 24 * 60 * 60 * 1000
type State = { uses: number; lastPrompt: number; outcome: 'unknown' | 'later' | 'likely' | 'confirmed' }

/** 仅选取本模块字段；偏好损坏或不可用时不打扰用户。 */
export function readStarInvitation(host: ZoteroLike): State | null {
  try {
    if (!settingsPrefs(host)) return null
    const raw = settingsPrefs(host)?.get(STAR_INVITATION_PREF, true)
    const value = raw ? JSON.parse(String(raw)) : {}
    return {
      uses: Number.isSafeInteger(value.uses) && value.uses >= 0 ? value.uses : 0,
      lastPrompt: Number.isFinite(value.lastPrompt) && value.lastPrompt >= 0 ? value.lastPrompt : 0,
      outcome: ['later', 'likely', 'confirmed'].includes(value.outcome) ? value.outcome : 'unknown',
    }
  } catch { return null }
}

/** 至少五次成功；再次邀请需同时满 24 小时并跨本地日历日，时钟回拨不会提前。 */
export function starInvitationDue(state: State | null, now = Date.now()) {
  return !!state && state.uses >= 5 && !['likely', 'confirmed'].includes(state.outcome)
    && (!state.lastPrompt || (now - state.lastPrompt >= DAY && new Date(now).toDateString() !== new Date(state.lastPrompt).toDateString()))
}

function save(host: ZoteroLike, state: State) {
  try {
    if (!settingsPrefs(host)) return false
    void Promise.resolve(settingsPrefs(host)?.set(STAR_INVITATION_PREF, JSON.stringify(state), true)).catch(() => {})
    return true
  } catch { return false }
}

/** 教学完成页与成功用量邀请共用冷却时间。 */
export function noteOnboardingStarInvitation(host: ZoteroLike) {
  const state = readStarInvitation(host)
  if (!state || state.outcome === 'likely' || state.outcome === 'confirmed') return
  const now = Date.now()
  if (now > state.lastPrompt) save(host, { ...state, lastPrompt: now })
}

/** 仅记录用户打开了 GitHub 页面，保留已明确标记的 Star。 */
export function openStarRepository(host: ZoteroLike) {
  openHelpLink(host as ZoteroLike & { launchURL?: (url: string) => void }, REPOSITORY_URL)
  const state = readStarInvitation(host)
  if (state && state.outcome !== 'confirmed') save(host, { ...state, outcome: 'likely' })
}

/** 成功调用点每次只计一次；计数与展示的任何异常均不改变业务结果。 */
export function recordStarInvitationUse(host: ZoteroLike) {
  try {
    const state = readStarInvitation(host)
    if (!state || ['likely', 'confirmed'].includes(state.outcome)) return
    if (!save(host, { ...state, uses: Math.min(state.uses + 1, Number.MAX_SAFE_INTEGER) })) return
    const win = host.getMainWindow?.()
    win?.setTimeout(() => showStarInvitation(win.document, host), 0)
  } catch { /* 可选邀请不影响功能。 */ }
}

/** HTML dialog 同时用于原生主窗口和 Manager；保留原生焦点管理及 Escape。 */
export function showStarInvitation(document: Document, host: ZoteroLike) {
  let dialog: HTMLDialogElement | undefined
  let stopTheme: (() => void) | undefined
  try {
    const state = readStarInvitation(host)
    if (!starInvitationDue(state) || (document.getElementById('jadense-quick-start-dialog') && shouldShowManagerQuickStart(host)) || !document.hasFocus()
      || document.querySelector('dialog[open], [role="dialog"]:not([hidden])')) return
    const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
      const node = document.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
      node.textContent = text
      return node
    }
    dialog = element('dialog')
    dialog.id = 'jadense-star-invitation'
    dialog.setAttribute('aria-labelledby', 'jadense-star-title')
    dialog.setAttribute('aria-describedby', 'jadense-star-description')
    const style = element('style', `
      #jadense-star-invitation { color-scheme: light dark; color: light-dark(#18181b,#eceef1); background: light-dark(#ffffff,#23252a); border: 1px solid light-dark(#e4e4e2,#2c2f36); border-radius: 12px; padding: 24px; width: min(440px,calc(100vw - 64px)); max-height: calc(100vh - 64px); overflow: auto; font: 14px/1.7 system-ui; box-shadow: light-dark(0 12px 32px rgb(18 18 22 / 0.14), 0 14px 36px rgb(0 0 0 / 0.56)); }
      #jadense-star-invitation::backdrop { background: light-dark(rgb(18 18 22 / 0.36), rgb(0 0 0 / 0.62)); }
      #jadense-star-invitation h2 { font-size: 20px; margin: 0 0 12px; }
      #jadense-star-invitation footer { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
      /* 重置宿主按钮的固定高度，避免行高与内边距将文字挤出按钮。 */
      #jadense-star-invitation button { appearance: none; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; height: auto; min-height: 36px; margin: 0; font: inherit; line-height: 1.4; padding: 7px 12px; color: inherit; background: light-dark(#f0f0ee,#25272c); border: 1px solid light-dark(#cececa,#3b3f49); border-radius: 6px; cursor: pointer; }
      #jadense-star-invitation button:focus-visible { outline: 2px solid light-dark(#0e7a55,#2fd198); outline-offset: 2px; }
      #jadense-star-invitation button:first-child { background: light-dark(#0e7a55,#2fd198); border-color: transparent; color: light-dark(#ffffff,#062318); font-weight: 500; }
    `)
    const title = element('h2', uiText('喜欢攻玉的话，送我们一颗 Star 吧', 'Enjoying Jadense? Give us a Star'))
    title.id = 'jadense-star-title'
    const description = element('p', uiText('攻玉已经陪你完成了几次工作，希望帮你省下了一些时间。如果用着顺手，愿意去 GitHub 点一颗 Star 吗？这份小小的支持，会给我们继续打磨插件很大的动力。谢谢你！', 'We hope Jadense has saved you some time. If it has been helpful, would you give us a Star on GitHub? Your support means a lot and encourages us to keep improving. Thank you!'))
    description.id = 'jadense-star-description'
    const status = element('p')
    status.setAttribute('role', 'status')
    const actions = element('footer')
    const finish = (outcome: State['outcome']) => {
      const current = readStarInvitation(host)
      if (current) save(host, { ...current, outcome })
      dialog?.close()
    }
    const visit = element('button', uiText('去 GitHub 点 Star', 'Star on GitHub'))
    visit.addEventListener('click', () => {
      try {
        openStarRepository(host)
        dialog?.close()
      } catch { status.textContent = uiText('暂时无法打开浏览器，请稍后再试。', 'Could not open your browser. Please try again later.') }
    })
    const confirmed = element('button', uiText('已经 Star 啦', 'Already starred'))
    confirmed.addEventListener('click', () => finish('confirmed'))
    const later = element('button', uiText('稍后再说', 'Maybe later'))
    later.autofocus = true
    later.addEventListener('click', () => finish('later'))
    actions.append(visit, confirmed, later)
    dialog.append(style, title, description, status, actions)
    dialog.addEventListener('close', () => { stopTheme?.(); dialog?.remove() }, { once: true })
    document.documentElement.append(dialog)
    // 先保存展示时间以跨窗口去重；存储失败只跳过邀请。
    if (!save(host, { ...state!, lastPrompt: Date.now(), outcome: 'later' })) { dialog.remove(); return }
    stopTheme = observeTheme(host, dialog)
    dialog.showModal()
  } catch { stopTheme?.(); dialog?.remove() }
}

/** Manager 活跃时接收成功计数；切回窗口可展示积累的邀请，不启动轮询。 */
export function wireStarInvitation(document: Document, host: ZoteroLike | null) {
  if (!host) return
  const win = document.defaultView
  const check = () => { win?.setTimeout(() => showStarInvitation(document, host), 0) }
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(STAR_INVITATION_PREF, check, true) } catch { /* 仍可在聚焦时检查。 */ }
  win?.addEventListener('focus', check)
  win?.addEventListener('unload', () => {
    win.removeEventListener('focus', check)
    try { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer) } catch { /* 关闭无需阻塞。 */ }
  }, { once: true })
  check()
}
