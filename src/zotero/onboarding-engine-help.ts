/** 入门引导与引擎设置共用离线安装帮助；仅呈现已确认的公开渠道，不启动下载或安装。 */
import type { ZoteroLike } from './runtime'
import { documentationURL, RELEASES_URL } from './manager-help'
import { uiText } from './ui-preferences'

/** GitHub 沿用工作台常量；网盘值来自公开分发配置及 2026-10-21 用户提供的百度新目录分享。 */
export const ONBOARDING_ENGINE_DOWNLOADS = [
  { id: 'github', url: RELEASES_URL, code: '' },
  { id: 'quark', url: 'https://pan.quark.cn/s/15513357f57d?pwd=H2RJ', code: 'H2RJ' },
  { id: 'baidu', url: 'https://pan.baidu.com/s/1YXrqXBao6uEA2BZKz1WlTw?pwd=4sci', code: '4sci' },
] as const

export type OnboardingEngineHelpOptions = {
  title?: string
  introduction?: string
}

/** 可嵌入引导或设置页；调用方控制显示时机和销毁，外部链接始终交给系统浏览器。 */
export function appendOnboardingEngineHelp(doc: Document, host: ZoteroLike, root: HTMLElement, options: OnboardingEngineHelpOptions = {}) {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.textContent = text
    return node
  }
  const element = make('section'); element.dataset.onboardingEngineHelp = ''
  element.className = 'jdx-settings-controls jdx-manager-settings-note jdx-pref-card-note'
  const title = make('h4', options.title ?? uiText('onboarding-engine-help.download-and-import-offline-engines'))
  const introduction = make('p', options.introduction ?? uiText('onboarding-engine-help.if-online-setup-has-network-or-download'))
  const channels = make('ul')
  const status = make('p'); status.setAttribute('role', 'status'); status.style.overflowWrap = 'anywhere'
  let disposed = false
  const link = (label: string, url: string) => {
    const anchor = make('a', label); anchor.href = url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'
    anchor.addEventListener('click', event => {
      event.preventDefault()
      if (disposed) return
      try {
        const open = (host as ZoteroLike & { launchURL?: (url: string) => void }).launchURL
        if (!open) throw new Error('System browser unavailable')
        open.call(host, url)
        status.textContent = ''
      } catch {
        status.textContent = uiText('onboarding-engine-help.could-not-open-the-browser-copy-this') + url
      }
    })
    return anchor
  }
  for (const channel of ONBOARDING_ENGINE_DOWNLOADS) {
    const item = make('li'); item.dataset.engineDownloadChannel = channel.id
    const label = channel.id === 'github' ? 'GitHub Releases' : channel.id === 'quark' ? uiText('onboarding-engine-help.quark-drive') : uiText('onboarding-engine-help.baidu-netdisk')
    if (channel.url) {
      item.append(link(label, channel.url))
      if (channel.code) item.append(make('span', uiText('onboarding-engine-help.access-code', { code: channel.code })))
      const address = make('span', channel.url); address.style.display = 'block'; address.style.overflowWrap = 'anywhere'; address.style.userSelect = 'text'
      item.append(address)
    } else {
      item.textContent = label + uiText('onboarding-engine-help.the-download-link-is-being-updated-use')
    }
    channels.append(item)
  }
  const steps = make('ol')
  for (const text of [
    uiText('onboarding-engine-help.download-a-matching-engine-package-if-you'),
    uiText('onboarding-engine-help.open-external-dependencies-in-settings-choose-ocr'),
    uiText('onboarding-engine-help.wait-for-import-and-automatic-checks-to'),
  ]) steps.append(make('li', text))
  const platform = make('p', uiText('onboarding-engine-help.complete-offline-packages-currently-support-windows-x64'))
  const guides = make('div'); guides.className = 'jdx-manager-actions'
  guides.append(
    link(uiText('onboarding-engine-help.ocr-installation-guide'), documentationURL('local-ocr')),
    link(uiText('onboarding-engine-help.pdf-layout-engine-installation-guide'), documentationURL('pdf-engine')),
  )
  element.append(title, introduction, channels, steps, platform, guides, status)
  root.append(element)
  return { element, dispose: () => { disposed = true; element.remove() } }
}
