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
      issue: uiText('当前对话模型不支持看图，解读图表前换一个支持图片输入的模型就好。', 'Your Chat model does not accept images. Choose a model that accepts images.'),
    }
  }
  return {
    ready: true,
    issue: uiText('对话模型已经配好啦；解读图表前确认一下它支持看图就行。', 'A Chat model is ready. Check that it accepts images before using figure explanations.'),
  }
}

function connectionStatus(host: ZoteroLike, invalidToken: string | null): SetupStatus {
  const view = resolveConnectionViewState(host, { invalidToken })
  if (view.pending) return { ready: false, pending: true, issue: uiText('浏览器正在等你确认授权，点一下同意就会自动同步回来。', 'Finish authorization in your system browser.') }
  if (view.state === 'invalid') return { ready: false, issue: uiText('之前的授权过期啦，重新连接一次攻玉账号就好。', 'Authorization expired. Reconnect your Jadense account.') }
  if (view.state === 'locked') return { ready: false, issue: uiText('暂时没读到已保存的授权，去「连接攻玉」看一眼就好。', 'Saved authorization is unavailable. Check your account in Connect Jadense.') }
  return view.available ? { ready: true } : {
    ready: false, issue: uiText('还没连接攻玉账号，点下方按钮去授权就行。', 'Connect your Jadense account first.'),
  }
}

/** 一次只检查所选引擎。第三方云 OCR 只核对已保存的配置。 */
async function checkEngine(host: ZoteroLike, engine: 'ocr' | 'layout', signal: AbortSignal): Promise<SetupStatus> {
  signal.throwIfAborted()
  try {
    if (engine === 'layout') {
      const { IOUtils, PathUtils } = pdfPlatform()
      if (!await IOUtils.exists(PathUtils.join(pdfRuntimeRoot(host), PDF_ENGINE))) return {
        ready: false, issue: uiText('版面解析引擎还没装好，点开引擎设置准备一下就行。', 'The layout engine is not ready yet. Open engine settings to set it up.'),
      }
      signal.throwIfAborted()
      await pdfTranslationJobs(host).checkEngine(signal, () => {})
    } else {
      const selected = ocrEngine(host)
      if (selected === 'local') {
        const status = await checkLocalOCR(host, true, signal)
        if (!status.ready || !status.modelsReady) return {
          ready: false, issue: uiText('本机 OCR 还没准备好，去 OCR 配置里点一下准备就行。', 'Local OCR is not ready yet. Prepare its components and models in OCR settings.'),
        }
      } else if (selected === 'jadense') await jadenseOCRSnapshot(host, signal)
      else requireCloudOCR(await cloudOCRConfig(host, selected))
      signal.throwIfAborted()
      if (ocrEngine(host) !== selected) return { ready: false, pending: true }
      if (selected !== 'local' && selected !== 'jadense') return {
        ready: true, issue: uiText('云 OCR 配置已经存好了，想确认连通性可以去 OCR 设置里测一下。', 'Cloud OCR is configured. Test the service in OCR settings.'),
      }
    }
    signal.throwIfAborted()
    return { ready: true }
  } catch {
    signal.throwIfAborted()
    return { ready: false, issue: engine === 'ocr'
      ? uiText('这次 OCR 检测没通过，可以到 OCR 配置里检查一下所选引擎。', 'OCR check failed. Review the selected engine in OCR settings.')
      : uiText('这次版面解析引擎检测没通过，可以点开引擎设置看看状态。', 'Layout engine check failed. Open engine settings to inspect it.') }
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
