import { beforeEach, describe, expect, it, vi } from 'vitest'
import { browserAccount } from '../../test/browser-account'
import { saveAutoFollowChatModel, saveFeatureModelSelection } from './ai-settings'
import { saveCloudOCRConfig } from './cloud-ocr-config'
import { MODE_PREF, OCR_ENGINE_PREF } from './jadense-mode-state'
import { createOnboardingSetupActions } from './manager-onboarding-actions'
import { rememberModelCatalog } from './model-catalog'
import { readTranslationInterface, saveTranslationInterface } from './translation-interface'
import type { ZoteroLike } from './runtime'

const fakes = vi.hoisted(() => ({ ocr: vi.fn(), cachedOCR: vi.fn(), cloud: vi.fn(), exists: vi.fn(), layout: vi.fn() }))
vi.mock('./local-ocr', () => ({ cachedOCR: fakes.cachedOCR, checkLocalOCR: fakes.ocr }))
vi.mock('./jadense-ocr', () => ({ jadenseOCRSnapshot: fakes.cloud }))
vi.mock('./pdf-translation-runtime', () => ({ PDF_ENGINE: 'engine', pdfRuntimeRoot: () => 'runtime', pdfPlatform: () => ({ IOUtils: { exists: fakes.exists }, PathUtils: { join: (...parts: string[]) => parts.join('/') } }) }))
vi.mock('./pdf-translation-jobs', () => ({ pdfTranslationJobs: () => ({ checkEngine: fakes.layout }) }))

function fixture(invalidToken: string | null = null) {
  const data = new Map<string, unknown>()
  const host = { Prefs: { get: (key: string) => data.get(key), set: (key: string, value: unknown) => { data.set(key, value) }, clear: (key: string) => { data.delete(key) } } } satisfies ZoteroLike
  return { host, actions: createOnboardingSetupActions(host, () => invalidToken) }
}

beforeEach(() => {
  vi.resetAllMocks()
  fakes.ocr.mockResolvedValue({ ready: true, modelsReady: true })
  fakes.exists.mockResolvedValue(true)
  fakes.layout.mockResolvedValue(undefined)
})

describe('onboarding setup reads', () => {
  it('uses a verified local OCR snapshot without probing an engine', () => {
    const { host, actions } = fixture()
    fakes.cachedOCR.mockReturnValue({ ready: true, modelsReady: true })
    expect(actions.getEngine('ocr')).toEqual({ ready: true })
    expect(actions.getEngine('layout')).toEqual({ ready: false, pending: true })
    host.Prefs.set(OCR_ENGINE_PREF, 'mineru')
    expect(actions.getEngine('ocr')).toEqual({ ready: false, pending: true })
    expect(fakes.ocr).not.toHaveBeenCalled()
    expect(fakes.layout).not.toHaveBeenCalled()
  })

  it('deduplicates analysis following Chat and keeps translation separate', () => {
    const { host, actions } = fixture()
    expect(actions.getModels(['chat', 'analysis', 'translation'], false).map(row => row.id)).toEqual(['chat', 'translation'])
    saveAutoFollowChatModel(host, false)
    expect(actions.getModels(['analysis'], false).map(row => row.id)).toEqual(['analysis'])
  })

  it('checks cached picture support and availability for the actual Chat model', () => {
    const { host, actions } = fixture()
    host.Prefs.set('extensions.jadenseInZotero.token', browserAccount('fixture-access-token'))
    const id = 'fixture-model'
    saveFeatureModelSelection(host, 'chat', { route: 'jadense', selection: { kind: 'model', modelId: id } })
    const cache = (capabilities: string[], locked = false) => rememberModelCatalog(host, {
      defaultSelection: { kind: 'model', modelId: id },
      options: [{ kind: 'model', modelId: id, displayName: 'Fixture', description: '', capabilities, locked }],
    })
    expect(actions.getModels(['chat'], true)).toEqual([{ id: 'chat', status: { ready: true, issue: expect.any(String) } }])
    cache(['text'])
    expect(actions.getModels(['chat'], true)).toEqual([{ id: 'chat', status: { ready: false, issue: expect.any(String) } }])
    expect(actions.getModels(['chat'], false)).toEqual([{ id: 'chat', status: { ready: true } }])
    cache(['text', 'imageInput'])
    expect(actions.getModels(['chat'], true)).toEqual([{ id: 'chat', status: { ready: true } }])
    cache(['imageInput'], true)
    expect(actions.getModels(['chat'], true)[0].status.ready).toBe(false)
  })

  it('applies the keyless service only to the requested scope', () => {
    const { host, actions } = fixture()
    saveTranslationInterface(host, { kind: 'machine', service: 'libretranslate' }, 'document')
    expect(actions.getTranslation('selection')).toBe('ai')
    expect(actions.getTranslation('document')).toBe('local')
    expect(actions.useKeylessTranslation('selection')).toBe(true)
    expect(actions.getTranslation('selection')).toBe('machine')
    expect(readTranslationInterface(host, 'selection')).toEqual({ kind: 'machine', service: 'bing' })
    expect(readTranslationInterface(host, 'document')).toEqual({ kind: 'machine', service: 'libretranslate' })
  })

  it('checks the radar model independently of the Chat default and OCR mode', () => {
    const { host, actions } = fixture()
    expect(actions.getConnection().ready).toBe(false)
    expect(actions.getRadarModel()).toMatchObject({ ready: false, issue: expect.stringContaining('BYOK') })
    host.Prefs.set('extensions.jadenseInZotero.token', browserAccount('fixture-access-token'))
    saveFeatureModelSelection(host, 'chat', { route: 'byok', modelId: 'unavailable-chat-model' })
    host.Prefs.set('extensions.jadenseInZotero.radarModel', JSON.stringify({ route: 'jadense', selection: { kind: 'auto' } }))
    expect(actions.getConnection().ready).toBe(true)
    expect(actions.getRadarModel().ready).toBe(true)
    expect(actions.getModels(['chat'], false)[0].status.ready).toBe(false)
    host.Prefs.set(MODE_PREF, true)
    expect(actions.getRadarModel().ready).toBe(true)
    expect(createOnboardingSetupActions(host, () => 'fixture-access-token').getRadarModel().ready).toBe(false)
  })
})

describe('onboarding engine checks', () => {
  it('leaves both engines unchecked until explicitly asked and respects independent selection', async () => {
    const { actions } = fixture()
    const { signal } = new AbortController()
    expect(actions.getEngine('ocr')).toEqual({ ready: false, pending: true })
    expect(actions.getEngine('layout')).toEqual({ ready: false, pending: true })
    expect(fakes.ocr).not.toHaveBeenCalled()
    expect(fakes.exists).not.toHaveBeenCalled()
    expect(await actions.checkEngine('ocr', signal)).toEqual({ ready: true })
    expect(fakes.ocr).toHaveBeenCalledWith(expect.anything(), true, signal)
    expect(fakes.layout).not.toHaveBeenCalled()
    expect(await actions.checkEngine('layout', signal)).toEqual({ ready: true })
    expect(fakes.layout).toHaveBeenCalledOnce()
    expect(fakes.ocr).toHaveBeenCalledOnce()
  })

  it('does not launch an uninstalled engine or report OCR without its models as ready', async () => {
    const { actions } = fixture()
    const { signal } = new AbortController()
    fakes.exists.mockResolvedValue(false)
    fakes.ocr.mockResolvedValue({ ready: true, modelsReady: false })
    expect((await actions.checkEngine('layout', signal)).ready).toBe(false)
    expect(fakes.layout).not.toHaveBeenCalled()
    expect((await actions.checkEngine('ocr', signal)).ready).toBe(false)
  })

  it('checks cloud OCR configuration without testing its provider or local OCR', async () => {
    const { host, actions } = fixture()
    const { signal } = new AbortController()
    host.Prefs.set(OCR_ENGINE_PREF, 'custom')
    expect((await actions.checkEngine('ocr', signal)).ready).toBe(false)
    await saveCloudOCRConfig(host, { engine: 'custom', endpoint: 'https://ocr.test/v1', model: 'fixture', consent: true, key: 'fixture-ocr-key' })
    expect(await actions.checkEngine('ocr', signal)).toEqual({ ready: true, issue: expect.any(String) })
    expect(fakes.ocr).not.toHaveBeenCalled()
    expect(fakes.cloud).not.toHaveBeenCalled()
  })

  it('checks Jadense cloud OCR metadata only after user action and propagates cancellation', async () => {
    const { host, actions } = fixture()
    host.Prefs.set(MODE_PREF, true)
    host.Prefs.set(OCR_ENGINE_PREF, 'jadense')
    expect(actions.getEngine('ocr').pending).toBe(true)
    expect(fakes.cloud).not.toHaveBeenCalled()
    const controller = new AbortController()
    expect(await actions.checkEngine('ocr', controller.signal)).toEqual({ ready: true })
    expect(fakes.cloud).toHaveBeenCalledWith(host, controller.signal)
    controller.abort()
    await expect(actions.checkEngine('ocr', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fakes.cloud).toHaveBeenCalledOnce()
  })
})
