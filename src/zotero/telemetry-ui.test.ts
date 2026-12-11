import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { TELEMETRY_SAMPLE_INSTALL_ID, TELEMETRY_SCHEMA_VERSION } from '@/telemetry/schema'
import { wireManagerQuickStart, type ManagerQuickStartActions } from './manager-quick-start'
import { wireTelemetrySettings } from './telemetry-settings-ui'
import {
  readTelemetryEnabled,
  readTelemetryInstallId,
  TELEMETRY_INSTALL_ID_PREF,
  type TelemetryStateHost,
} from './telemetry-state'

function createHost(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial))
  const observers = new Map<symbol, { key: string; handler: () => void }>()
  const host: TelemetryStateHost = {
    version: '10.0.8',
    locale: 'zh-CN',
    Prefs: {
      get: (key: string) => store.get(key),
      set: (key: string, value: unknown) => {
        store.set(key, value)
        for (const entry of observers.values()) {
          if (entry.key === key) entry.handler()
        }
      },
      clear: (key: string) => {
        store.delete(key)
        for (const entry of observers.values()) {
          if (entry.key === key) entry.handler()
        }
      },
      registerObserver: (key: string, handler: () => void) => {
        const id = Symbol(key)
        observers.set(id, { key, handler })
        return id
      },
      unregisterObserver: (id: unknown) => {
        if (typeof id === 'symbol') observers.delete(id)
      },
    },
  }
  return { host, store }
}

function stubDialog(dialog: HTMLDialogElement) {
  let open = false
  Object.defineProperty(dialog, 'open', { configurable: true, get: () => open })
  dialog.showModal = () => { open = true }
  dialog.close = () => { open = false }
}

describe('telemetry settings UI and onboarding synchronization', () => {
  it('defaults to off, persists toggle state, syncs across views, and clears install ID on opt-out', async () => {
    const { host, store } = createHost({
      'extensions.jadenseInZotero.byokConfig': JSON.stringify({
        version: 2,
        providers: [{ id: 'p1', name: 'Private Corp', protocol: 'openai-chat-completions', baseUrl: 'https://secret.corp/v1', apiKey: 'sk-secret-key' }],
        models: [{ id: 'm1', providerId: 'p1', name: 'Secret Model', model: 'corp-internal-model' }],
      }),
    })
    const dom = new JSDOM('<!doctype html><html><body><div id="a"><div class="jdx-manager-settings-card"><div id="jadense-general-status" role="status"></div></div></div><div id="b"><section data-settings-section="general"><div id="jadense-in-zotero-general-status" role="status"></div></section></div></body></html>')
    const stopA = wireTelemetrySettings(host, dom.window.document.getElementById('a')!)
    const stopB = wireTelemetrySettings(host, dom.window.document.getElementById('b')!)

    const toggleA = dom.window.document.querySelector<HTMLButtonElement>('#a [data-telemetry-toggle]')!
    const toggleB = dom.window.document.querySelector<HTMLButtonElement>('#b [data-telemetry-toggle]')!
    expect(toggleA.getAttribute('aria-checked')).toBe('false')
    expect(toggleB.getAttribute('aria-checked')).toBe('false')
    expect(readTelemetryEnabled(host)).toBe(false)

    // Preview expands and renders strictly sanitized JSON without leaking secrets or mutating prefs
    const previewBtn = dom.window.document.querySelector<HTMLButtonElement>('#a [data-telemetry-preview-toggle]')!
    const previewPanel = dom.window.document.querySelector<HTMLElement>('#a [data-telemetry-preview-panel]')!
    const previewCode = dom.window.document.querySelector<HTMLElement>('#a [data-telemetry-preview]')!
    expect(previewBtn.getAttribute('aria-expanded')).toBe('false')
    expect(previewPanel.hidden).toBe(true)

    previewBtn.click()
    expect(previewBtn.getAttribute('aria-expanded')).toBe('true')
    expect(previewPanel.hidden).toBe(false)
    const sampleText = previewCode.textContent ?? ''
    const parsed = JSON.parse(sampleText)
    expect(parsed.schemaVersion).toBe(TELEMETRY_SCHEMA_VERSION)
    expect(parsed.installId).toBe(TELEMETRY_SAMPLE_INSTALL_ID)
    expect(parsed.environment.connections.hasByok).toBe(true)
    expect(sampleText).not.toContain('sk-secret-key')
    expect(sampleText).not.toContain('secret.corp')
    expect(sampleText).not.toContain('corp-internal-model')
    expect(readTelemetryInstallId(host)).toBe('')

    // Toggling on in view A immediately syncs view B
    toggleA.click()
    await vi.waitFor(() => expect(readTelemetryEnabled(host)).toBe(true))
    expect(toggleA.getAttribute('aria-checked')).toBe('true')
    expect(toggleB.getAttribute('aria-checked')).toBe('true')

    // Simulate an assigned telemetry install ID and verify opting out from view B clears it
    store.set(TELEMETRY_INSTALL_ID_PREF, '11111111-1111-4111-8111-111111111111')
    toggleB.click()
    await vi.waitFor(() => expect(readTelemetryEnabled(host)).toBe(false))
    expect(toggleA.getAttribute('aria-checked')).toBe('false')
    expect(toggleB.getAttribute('aria-checked')).toBe('false')
    expect(readTelemetryInstallId(host)).toBe('')

    stopA()
    stopB()
  })

  it('exposes the opt-in telemetry toggle on the onboarding completion screen and stays in sync with settings', async () => {
    const { host } = createHost({
      'extensions.jadenseInZotero.onboardingProgress': JSON.stringify({ version: 2, stage: 'community-completed', features: [] }),
    })
    const dom = new JSDOM('<!doctype html><html><body><div class="jdx-manager-content"></div><div id="settings"><div class="jdx-manager-settings-card"></div></div><dialog id="jadense-quick-start-dialog"></dialog></body></html>')
    const dialog = dom.window.document.getElementById('jadense-quick-start-dialog') as HTMLDialogElement
    stubDialog(dialog)

    const actions: ManagerQuickStartActions = {
      openSettings: vi.fn(),
      getModels: () => [],
      getTranslation: () => 'machine',
      useKeylessTranslation: () => true,
      getEngine: () => ({ ready: true }),
      checkEngine: async () => ({ ready: true }),
      getConnection: () => ({ ready: false }),
      getRadarModel: () => ({ ready: false }),
      openStar: vi.fn(),
      noteCommunitySeen: vi.fn(),
    }

    const stopSettings = wireTelemetrySettings(host, dom.window.document.getElementById('settings')!)
    const onboarding = wireManagerQuickStart(dom.window.document, host, actions)

    const onboardingToggle = dialog.querySelector<HTMLButtonElement>('[data-onboarding-action="toggle-telemetry"]')!
    const settingsToggle = dom.window.document.querySelector<HTMLButtonElement>('#settings [data-telemetry-toggle]')!
    expect(onboardingToggle).not.toBeNull()
    expect(onboardingToggle.getAttribute('aria-checked')).toBe('false')
    expect(settingsToggle.getAttribute('aria-checked')).toBe('false')

    onboardingToggle.click()
    await vi.waitFor(() => expect(readTelemetryEnabled(host)).toBe(true))
    expect(onboardingToggle.getAttribute('aria-checked')).toBe('true')
    expect(settingsToggle.getAttribute('aria-checked')).toBe('true')

    settingsToggle.click()
    await vi.waitFor(() => expect(readTelemetryEnabled(host)).toBe(false))
    expect(onboardingToggle.getAttribute('aria-checked')).toBe('false')
    expect(settingsToggle.getAttribute('aria-checked')).toBe('false')

    onboarding.dispose()
    stopSettings()
  })
})
