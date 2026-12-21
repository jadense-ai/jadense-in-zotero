/** 教学读取现有配置。设置保存和检测由用户明确触发。 */
import { radarModelIssue, readRadarModel } from '@/literature-tracking/settings'
import { jadenseChatModelSelectionIssue } from './ai-model-select'
import { featureFollowsChat, featureModelState, type FeatureModelSelection } from './ai-settings'
import { cloudOCRConfig, ocrEngine, requireCloudOCR } from './cloud-ocr-config'
import { jadenseOCRSnapshot } from './jadense-ocr'
import { cachedOCR, checkLocalOCR } from './local-ocr'
import type { ManagerQuickStartActions, ModelSetup, SetupStatus } from './manager-quick-start'
import { cachedModelCatalog, selectionModelMetadata } from './model-catalog'
import { PDF_ENGINE, pdfPlatform, pdfRuntimeRoot } from './pdf-translation-runtime'
import { pdfTranslationJobs } from './pdf-translation-jobs'
import type { ZoteroLike } from './runtime'
import { readTranslationInterface, saveTranslationInterface } from './translation-interface'
import { resolveConnectionViewState } from './ui/account-connection'
import { uiText } from './ui-preferences'

function catalogIssue(host: ZoteroLike, selection: FeatureModelSelection) {
  if (selection.route !== 'jadense') return ''
  const catalog = cachedModelCatalog(host)
  const model = selection.selection?.kind === 'default' ? catalog?.defaultSelection : selection.selection
  return catalog && model ? jadenseChatModelSelectionIssue(catalog, model) : ''
}

function modelStatus(host: ZoteroLike, id: ModelSetup['id'], figure: boolean, invalidToken: string | null): SetupStatus {
  const state = featureModelState(host, id, invalidToken)
  const issue = state.issue || catalogIssue(host, state.selection)
  if (!state.ready || issue) return { ready: false, issue }
  if (!figure || id !== 'chat') return { ready: true }
  const metadata = selectionModelMetadata(host, state.selection)
  const capabilities = metadata && 'capabilities' in metadata && Array.isArray(metadata.capabilities) ? metadata.capabilities : []
  if (capabilities.length) {
    return capabilities.includes('imageInput') ? { ready: true } : {
      ready: false,
      issue: uiText('manager-onboarding-actions.your-chat-model-does-not-accept-images'),
    }
  }
  return {
    ready: true,
    issue: uiText('manager-onboarding-actions.a-chat-model-is-ready-check-that'),
  }
}

function connectionStatus(host: ZoteroLike, invalidToken: string | null): SetupStatus {
  const view = resolveConnectionViewState(host, { invalidToken })
  if (view.pending) return { ready: false, pending: true, issue: uiText('manager-onboarding-actions.finish-authorization-in-your-system-browser') }
  if (view.state === 'invalid') return { ready: false, issue: uiText('manager-onboarding-actions.authorization-expired-reconnect-your-jadense-account') }
  if (view.state === 'locked') return { ready: false, issue: uiText('manager-onboarding-actions.saved-authorization-is-unavailable-check-your-account') }
  return view.available ? { ready: true } : {
    ready: false, issue: uiText('manager-onboarding-actions.connect-your-jadense-account-first'),
  }
}

/** 一次只检查所选引擎。第三方云 OCR 只核对已保存的配置。 */
async function checkEngine(host: ZoteroLike, engine: 'ocr' | 'layout', signal: AbortSignal): Promise<SetupStatus> {
  signal.throwIfAborted()
  try {
    if (engine === 'layout') {
      const { IOUtils, PathUtils } = pdfPlatform()
      if (!await IOUtils.exists(PathUtils.join(pdfRuntimeRoot(host), PDF_ENGINE))) return {
        ready: false, issue: uiText('manager-onboarding-actions.the-layout-engine-is-not-ready-yet'),
      }
      signal.throwIfAborted()
      await pdfTranslationJobs(host).checkEngine(signal, () => {})
    } else {
      const selected = ocrEngine(host)
      if (selected === 'local') {
        const status = await checkLocalOCR(host, true, signal)
        if (!status.ready || !status.modelsReady) return {
          ready: false, issue: uiText('manager-onboarding-actions.local-ocr-is-not-ready-yet-prepare'),
        }
      } else if (selected === 'jadense') await jadenseOCRSnapshot(host, signal)
      else requireCloudOCR(await cloudOCRConfig(host, selected))
      signal.throwIfAborted()
      if (ocrEngine(host) !== selected) return { ready: false, pending: true }
      if (selected !== 'local' && selected !== 'jadense') return {
        ready: true, issue: uiText('manager-onboarding-actions.cloud-ocr-is-configured-test-the-service'),
      }
    }
    signal.throwIfAborted()
    return { ready: true }
  } catch {
    signal.throwIfAborted()
    return { ready: false, issue: engine === 'ocr'
      ? uiText('manager-onboarding-actions.ocr-check-failed-review-the-selected-engine')
      : uiText('manager-onboarding-actions.layout-engine-check-failed-open-engine-settings') }
  }
}

export function createOnboardingSetupActions(
  host: ZoteroLike,
  getInvalidToken: () => string | null,
): Omit<ManagerQuickStartActions, 'openSettings' | 'openStar' | 'noteCommunitySeen'> {
  return {
    getModels(needed, figure) {
      const ids = new Set(needed.map(id => featureFollowsChat(host, id) ? 'chat' : id))
      if (figure) ids.add('chat')
      return [...ids].map(id => ({ id, status: modelStatus(host, id, figure, getInvalidToken()) }))
    },
    getTranslation(scope) {
      const value = readTranslationInterface(host, scope)
      if (value.kind === 'ai') return 'ai'
      return value.service === 'libretranslate' ? 'local' : 'machine'
    },
    useKeylessTranslation: scope => saveTranslationInterface(host, { kind: 'machine', service: 'bing' }, scope),
    getEngine(engine) {
      if (engine === 'ocr' && ocrEngine(host) === 'local' && cachedOCR(host)) return { ready: true }
      return { ready: false, pending: true }
    },
    checkEngine: (engine, signal) => checkEngine(host, engine, signal),
    getConnection: () => connectionStatus(host, getInvalidToken()),
    getRadarModel() {
      const selection = readRadarModel(host)
      const issue = radarModelIssue(host, selection)
      if (selection.route === 'jadense') {
        const status = connectionStatus(host, getInvalidToken())
        if (status.pending || (!status.ready && !issue)) return status
      }
      const modelIssue = issue || catalogIssue(host, selection)
      return modelIssue ? { ready: false, issue: modelIssue } : { ready: true }
    },
  }
}
