/** 翻译高级设置与只读监控；两个设置宿主共用，不因浏览发送请求。 */
import { DEFAULT_TRANSLATION_SPEED, saveTranslationSpeed, translationScheduler, translationServiceKey, translationSpeed, type TranslationSnapshot } from '@/chat/translation-queue'
import { modelServiceAddress } from './ai-client'
import { featureModelState } from './ai-settings'
import { readConnection, type ZoteroLike } from './runtime'
import { readTranslationInterface } from './translation-interface'
import { isMachineAddress } from '@/chat/machine-services'
import { uiText } from './ui-preferences'

export function translationSpeedText(value: TranslationSnapshot) {
  return uiText('translation-speed-settings.active-http-min-queued', { active: value.active, concurrency: value.concurrency, httpMinute: value.httpMinute, rpm: value.rpm, queued: value.queued })
    + (value.waitMs > 0 && value.queued ? uiText('translation-speed-settings.wait-s', { value: Math.ceil(value.waitMs / 1000) }) : '')
}
export function wireTranslationSpeedSettings(host: ZoteroLike, root: HTMLElement) {
  const doc = root.ownerDocument, make = <K extends keyof HTMLElementTagNameMap>(tag: K) => doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
  const details = make('details'), summary = make('summary'), container = make('div')
  details.dataset.translationSpeed = ''; summary.textContent = uiText('translation-speed-settings.requests-and-speed-advanced'); details.append(summary, container); root.append(details)
  let key = ''
  const refresh = () => {
    if (!details.open) return
    const services = [...new Set((['selection', 'document'] as const).map(scope => {
      const selected = readTranslationInterface(host, scope)
      if (selected.kind === 'machine') return translationServiceKey(selected.service)
      const model = featureModelState(host, scope === 'document' ? 'fullTranslation' : 'translation')
      let address = ''
      try { address = modelServiceAddress(host, model) } catch { address = `${readConnection(host).baseUrl.trim().replace(/\/+$/g, '')}/v1` }
      return translationServiceKey(address)
    }).filter(Boolean))]
    if (key !== JSON.stringify(services)) {
      key = JSON.stringify(services); container.replaceChildren()
      for (const address of services) {
        const row = make('div'), description = make('div'), controls = make('div'), title = make('h3'), note = make('p'), status = make('p')
        row.className = 'jdx-feature-model-row'; row.dataset.speedAddress = address; controls.className = 'jdx-settings-controls'; title.textContent = address
        note.className = 'jdx-manager-settings-note jdx-pref-card-note'; note.textContent = uiText('translation-speed-settings.shared-by-all-translation-tools-rpm-includes')
        const machine = isMachineAddress(address)
        if (machine) note.textContent = uiText('translation-speed-settings.all-translation-tools-share-this-limit-web')
        const fields = [['concurrency', uiText('translation-speed-settings.concurrency-1-8')], ['rpm', uiText('translation-speed-settings.http-requests-minute')]] as const
        const inputs = fields.map(([field, label]) => {
          const wrapper = make('label'), caption = make('span'), input = make('input'); caption.textContent = label
          wrapper.className = 'jdx-manager-field jdx-pref-field'; wrapper.hidden = machine && field !== 'rpm'
          input.type = 'number'; input.min = '1'; input.step = '1'; if (field === 'concurrency') input.max = '8'
          input.value = String(translationSpeed(host, address)[field]); input.dataset.savedSpeed = input.value; input.dataset.speedField = field; wrapper.append(caption, input); controls.append(wrapper)
          return input
        })
        const actions = make('div'), save = make('button'), reset = make('button'), feedback = make('p')
        actions.className = 'jdx-manager-actions'; save.type = reset.type = 'button'; save.textContent = uiText('chat-history-ui.save'); reset.textContent = uiText('translation-speed-settings.restore-defaults'); feedback.setAttribute('role', 'status')
        const apply = async (defaults: boolean) => {
          const [concurrency, rpm] = inputs.map(input => Number(input.value))
          if (!defaults && (![concurrency, rpm].every(value => Number.isSafeInteger(value) && value > 0) || concurrency > 8)) { feedback.textContent = uiText('translation-speed-settings.enter-positive-integers-concurrency-must-be-1'); return }
          try { await saveTranslationSpeed(host, address, defaults ? { ...DEFAULT_TRANSLATION_SPEED } : { ...translationSpeed(host, address), concurrency, rpm }); inputs.forEach((input, index) => { input.value = String(translationSpeed(host, address)[fields[index][0]]); input.dataset.savedSpeed = input.value }); feedback.textContent = uiText('literature-workspace.saved') }
          catch { feedback.textContent = uiText('translation-speed-settings.could-not-save-previous-settings-retained') }
        }
        save.addEventListener('click', () => apply(false)); reset.addEventListener('click', () => apply(true))
        status.dataset.speedService = address; status.setAttribute('role', 'status'); description.append(title, note, status); actions.append(save, reset); controls.append(actions, feedback); row.append(description, controls); container.append(row)
      }
    }
    container.querySelectorAll<HTMLElement>('[data-speed-service]').forEach(node => { node.textContent = translationSpeedText(translationScheduler(host).snapshot(node.dataset.speedService!)) })
    container.querySelectorAll<HTMLInputElement>('[data-speed-field]').forEach(input => {
      if (doc.activeElement === input || input.value !== input.dataset.savedSpeed) return
      const address = input.closest<HTMLElement>('[data-speed-address]')!.dataset.speedAddress!
      input.value = String(translationSpeed(host, address)[input.dataset.speedField as keyof typeof DEFAULT_TRANSLATION_SPEED]); input.dataset.savedSpeed = input.value
    })
  }
  details.addEventListener('toggle', refresh)
  const timer = setInterval(refresh, 1000)
  return () => { clearInterval(timer); details.remove() }
}
