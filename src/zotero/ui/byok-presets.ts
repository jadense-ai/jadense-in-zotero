import { defaultByokBaseUrl } from '@/chat/byok-chat'
import type { ByokProvider } from '../ai-settings'
import { uiText } from '@/i18n/messages'
import { createJdxSelect } from './select'

export type ProviderTemplate = Pick<ByokProvider, 'name' | 'baseUrl' | 'protocol'>

export function byokProviderLabel(provider: Pick<ByokProvider, 'id' | 'name'>) {
  return provider.id === 'default-provider' && provider.name === '自定义提供商' ? uiText('manager.custom-provider') : provider.name
}

const templates: readonly ProviderTemplate[] = [
  { name: 'OpenAI', protocol: 'openai-responses', baseUrl: defaultByokBaseUrl('openai-responses') },
  { name: 'Anthropic', protocol: 'anthropic-messages', baseUrl: defaultByokBaseUrl('anthropic-messages') },
  { name: 'Google Gemini', protocol: 'openai-chat-completions', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'DeepSeek', protocol: 'openai-chat-completions', baseUrl: 'https://api.deepseek.com' },
]

/** Create a separate connection. Never reuse the active provider's credential or model. */
export function newProvider(id: string, template?: ProviderTemplate): ByokProvider {
  return {
    id,
    name: template?.name ?? uiText('connection-display.new-provider'),
    protocol: template?.protocol ?? 'openai-chat-completions',
    baseUrl: template?.baseUrl ?? '',
    apiKey: '',
  }
}

export function mountProviderPresets(list: HTMLElement, add: (template: ProviderTemplate) => Promise<void>) {
  const el = list.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'div')
  el.className = 'jdx-byok-presets'
  list.before(el)
  const select = createJdxSelect(el, { ariaLabel: uiText('provider.new-connection'), portal: true })
  select.setOptions([
    { value: '', label: uiText('provider.preset') },
    ...templates.map(({ name, baseUrl }) => ({ value: name, label: name, description: baseUrl })),
  ], '')
  let active = true
  select.onChange(async name => {
    const template = templates.find(item => item.name === name)
    if (!template) return
    select.setValue('')
    select.setDisabled(true)
    try { await add(template) }
    finally { if (active) select.setDisabled(false) }
  })
  return () => { active = false; select.destroy(); el.remove() }
}
