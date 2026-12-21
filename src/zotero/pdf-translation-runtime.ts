/** PDF 排版引擎的独立环境和 stdio 边界；凭据始终留在 Zotero 请求层。 */
import type { ZoteroLike } from './runtime'
import { checkCancelled } from './pdf-document'
import { uiText } from './ui-preferences'
import { engineStorageRoot, ensureEngineStorageAvailable } from './engine-storage'

export const PDF_ENGINE = 'babeldoc-0.6.4-v1'
export const PDF_ADAPTER = 'batch-v4'
export type PDFEngineProgress = (stage: string, detail?: Record<string, unknown>) => void
type Process = { pid?: number; stdin: { write(text: string): Promise<unknown>; close(): Promise<unknown> }; stdout: { readString(): Promise<string | null> }; stderr: { readString(): Promise<string | null> }; wait(): Promise<{ exitCode: number }>; kill(): void }
export type PDFPlatform = {
  IOUtils: { exists(path: string): Promise<boolean>; makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>; read(path: string): Promise<Uint8Array>; readUTF8(path: string): Promise<string>; writeUTF8(path: string, text: string, options?: { tmpPath: string }): Promise<unknown>; copy(from: string, to: string): Promise<unknown>; remove(path: string, options?: { ignoreAbsent: boolean; recursive?: boolean }): Promise<unknown>; getChildren(path: string): Promise<string[]>; stat?(path: string, options: { followSymlinks: boolean }): Promise<{ type: string }> }
  PathUtils: { profileDir: string; join(...parts: string[]): string; filename(path: string): string }
  ChromeUtils: { importESModule(uri: string): { Subprocess: { getEnvironment(): Record<string, string>; call(options: { command: string; arguments: string[]; environment?: Record<string, string>; stderr: string }): Promise<Process> } } }
}
export const pdfPlatform = () => globalThis as unknown as PDFPlatform
export const pdfRuntimeRoot = (host?: ZoteroLike) => host ? engineStorageRoot(host, 'pdf') : pdfPlatform().PathUtils.join(pdfPlatform().PathUtils.profileDir, 'jadense-pdf-translation')
export const pdfTaskDirectory = (id: string, host?: ZoteroLike) => {
  if (!/^[a-f0-9]{64}$/u.test(id)) throw new Error('Invalid PDF task identity')
  return pdfPlatform().PathUtils.join(pdfRuntimeRoot(host), 'tasks', id)
}
const isWindows = (host: ZoteroLike) => (host.getMainWindow?.()?.navigator.platform ?? '').toLowerCase().startsWith('win')

/** 安装失败按阶段给出恢复入口；仅使用固定类别，不回显下载地址或代理凭据。 */
function installationFailure(stage: string, category = '') {
  const stages: Record<string, string> = {
    msvc: uiText('pdf-translation-runtime.preparing-the-microsoft-c-runtime'),
    uv: uiText('pdf-translation-runtime.downloading-the-uv-installer'),
    download: uiText('pdf-translation-runtime.downloading-the-complete-pdf-engine'),
    dependencies: uiText('pdf-translation-runtime.installing-python-and-engine-dependencies'),
    imports: uiText('pdf-translation-runtime.loading-engine-dependencies'),
    extract: uiText('pdf-translation-runtime.extracting-the-pdf-engine'),
    verify: uiText('pdf-translation-runtime.verifying-the-installation-package'),
    check: uiText('pdf-translation-runtime.checking-models-fonts-and-pdf-rendering'),
    environment: uiText('pdf-translation-runtime.checking-the-installation-environment'),
  }
  if (category.startsWith('NATIVE_')) return uiText('pdf-translation-runtime.pdf-native-dependency-check-failed-check-the') + ' ' + category
  const causes: Record<string, string> = {
    MSVC_MISSING: uiText('pdf-translation-runtime.place-the-matching-microsoft-vc-redist-installer'),
    MSVC_TOO_OLD: uiText('pdf-translation-runtime.update-the-microsoft-c-runtime-and-retry'),
    ADMIN_CANCELLED: uiText('pdf-translation-runtime.windows-authorization-was-cancelled-retry-or-ask'),
    RESTART_REQUIRED: uiText('pdf-translation-runtime.restart-windows-and-resume-setup'),
    MSVC_INSTALL_FAILED: uiText('pdf-translation-runtime.microsoft-c-runtime-setup-failed-inspect-the'),
    MSVC_SIGNATURE_INVALID: uiText('pdf-translation-runtime.runtime-signature-or-product-mismatch-obtain-the'),
    proxy: uiText('pdf-translation-runtime.check-the-installer-proxy-address-http-port'),
    tls: uiText('pdf-translation-runtime.the-secure-connection-or-certificate-check-failed'),
    dns: uiText('pdf-translation-runtime.the-download-host-could-not-be-resolved'),
    connect: uiText('pdf-translation-runtime.cannot-connect-to-the-download-host-or'),
    timeout: uiText('pdf-translation-runtime.the-download-timed-out-check-the-network'),
    http: uiText('pdf-translation-runtime.the-download-was-rejected-or-the-file'),
    integrity: uiText('pdf-translation-runtime.package-verification-failed-download-the-matching-official'),
    permission: uiText('pdf-translation-runtime.cannot-write-to-the-installation-directory-check'),
    disk: uiText('pdf-translation-runtime.cannot-read-or-write-installation-files-check'),
  }
  return (stages[stage] ?? uiText('pdf-translation-runtime.preparing-the-pdf-engine')) + uiText('pdf-translation-runtime.failed')
    + (causes[category] ?? uiText('pdf-translation-runtime.retry-and-inspect-install-log-in-the'))
    + uiText('pdf-translation-runtime.on-windows-x64-import-the-official-offline')
}

export function parsePDFMessage(line: string): Record<string, unknown> | null {
  try {
    if (line.startsWith('JADENSE_PDF_PROGRESS ')) return { ...JSON.parse(line.slice('JADENSE_PDF_PROGRESS '.length)), type: 'progress' }
    const value = JSON.parse(line); return value && typeof value.type === 'string' ? value : null
  } catch { return null }
}

/** Gecko 管道 EOF 为 null 或空串；跨 chunk 拼接 JSON，不等待不存在的下一行。 */
export async function* readPDFMessages(stream: { readString(): Promise<string | null> }, activity = () => {}) {
  let pending = '', chunk: string | null
  while ((chunk = await stream.readString())) {
    activity()
    pending += chunk
    let newline: number
    while ((newline = pending.indexOf('\n')) >= 0) {
      const message = parsePDFMessage(pending.slice(0, newline)); pending = pending.slice(newline + 1)
      if (message) yield message
    }
  }
  const last = parsePDFMessage(pending)
  if (last) yield last
}

/** 持续消费两条输出流，翻译回复串行写回；取消和超时终止所启动的进程树。 */
async function processRun(host: ZoteroLike, command: string, args: string[], signal: AbortSignal, onMessage: (value: Record<string, unknown>) => Promise<unknown>, initial?: unknown, timeout = 30 * 60_000, finishSignal?: AbortSignal, root = pdfRuntimeRoot(host)) {
  checkCancelled(signal)
  const { Subprocess } = pdfPlatform().ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs')
  const environment = { ...Subprocess.getEnvironment(), PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', PYTHONNOUSERSITE: '1' }
  delete (environment as Record<string, string>).PYTHONPATH; delete (environment as Record<string, string>).PYTHONHOME
  const temp = pdfPlatform().PathUtils.join(root, 'tmp')
  await pdfPlatform().IOUtils.makeDirectory(temp, { ignoreExisting: true })
  Object.assign(environment, { TMP: temp, TEMP: temp, TMPDIR: temp })
  const process = await Subprocess.call({ command, arguments: args, stderr: 'pipe', environment })
  let terminated = false, timedOut = false
  let releaseTermination!: () => void
  const termination = new Promise<void>(resolve => { releaseTermination = resolve })
  const limited = async <T>(work: Promise<T>, milliseconds: number, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try { return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(label)), milliseconds) })]) }
    finally { clearTimeout(timer) }
  }
  const kill = () => {
    if (terminated) return
    terminated = true
    releaseTermination()
    if (isWindows(host) && process.pid) {
      const env = Subprocess.getEnvironment()
      void Subprocess.call({ command: pdfPlatform().PathUtils.join(env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'taskkill.exe'), arguments: ['/PID', String(process.pid), '/T', '/F'], stderr: 'stdout' })
        .then(async child => { while (await child.stdout.readString()) { /* drain */ } await child.wait() }).catch(() => process.kill())
    } else process.kill()
  }
  signal.addEventListener('abort', kill, { once: true })
  let lastProgress = Date.now()
  const pending = new Set<Promise<void>>()
  let writeTail: Promise<unknown> = Promise.resolve(), dispatchError: unknown
  let finishTimer: ReturnType<typeof setTimeout> | undefined
  const finish = () => {
    if (finishTimer) return
    finishTimer = setTimeout(() => { timedOut = true; kill() }, 120_000)
    writeTail = writeTail.then(() => process.stdin.write(JSON.stringify({ type: 'cancel' }) + '\n'))
    void writeTail.catch(error => { dispatchError ??= error; kill() })
  }
  // 模型/配额等待由请求层管理，不计为排版引擎无进展。
  const timer = setInterval(() => { if (!pending.size && Date.now() - lastProgress >= timeout) { timedOut = true; kill() } }, 1000)
  let complete = false
  // 不把引擎日志（可能含原文）保存到插件诊断；只显示结构化阶段与错误。
  let installationLog = ''
  let installationStage = 'environment', installationCategory = ''
  const drain = (async () => { let text: string | null; while ((text = await Promise.race([process.stderr.readString(), termination.then(() => null)]))) { lastProgress = Date.now(); if (!initial) installationLog = (installationLog + text).slice(-3000) } })()
  void drain.catch(() => {})
  try {
    checkCancelled(signal)
    if (initial) await process.stdin.write(JSON.stringify(initial) + '\n')
    finishSignal?.addEventListener('abort', finish, { once: true })
    if (finishSignal?.aborted) finish()
    const stdout = { readString: () => Promise.race([process.stdout.readString(), termination.then(() => null)]) }
    for await (const message of readPDFMessages(stdout, () => { lastProgress = Date.now() })) {
        checkCancelled(signal)
        lastProgress = Date.now()
        if (!initial && message.type === 'install-error') {
          installationLog = (installationLog + '\n' + JSON.stringify(message)).slice(-4000)
          installationStage = String(message.stage ?? installationStage); installationCategory = String(message.category ?? '')
          continue
        }
        if (!initial && message.type === 'progress' && message.stage !== 'retry') installationStage = String(message.stage ?? installationStage)
        if (!initial && message.type === 'error') {
          // 安装器尚须回滚 runtime；消费其输出直到退出，不能在 worker 首错时终止 PowerShell。
          installationLog = (installationLog + '\n' + String(message.message ?? '')).slice(-4000)
          installationStage = 'check'
          continue
        }
        if (message.type === 'error') throw Object.assign(new Error(message.category === 'incomplete' ? uiText('pdf-translation-runtime.translation-paused-passages-remain-incomplete-after-repair', { value: Number(message.missing) || 1 }) : String(message.message ?? 'PDF translation failed')), { code: typeof message.code === 'string' ? message.code : message.category === 'incomplete' ? 'OUTPUT_FAILED' : 'PDF_ENGINE_FAILED' })
        if (message.type === 'complete') complete = true
        if (message.type !== 'translate') { await onMessage(message); continue }
        const operation = Promise.resolve().then(() => onMessage(message)).then(reply => {
          if (signal.aborted || terminated) return
          writeTail = writeTail.then(() => process.stdin.write(JSON.stringify(reply) + '\n'))
          return writeTail
        }).then(() => {}).catch(error => { dispatchError ??= error; kill() }).finally(() => { pending.delete(operation); lastProgress = Date.now() })
        pending.add(operation)
        // 有界回压；worker 本身也只保留有限 future。
        if (pending.size >= 8) await Promise.race([...pending, termination])
        if (terminated) break
    }
    if (dispatchError) throw dispatchError
    await Promise.race([Promise.all(pending), termination])
    if (dispatchError) throw dispatchError
    const result = await limited(process.wait(), 120_000, uiText('pdf-translation-runtime.pdf-engine-exit-timed-out-retry'))
    // 等待 stderr EOF 后再构造错误；避免快速退出时丢失最后一段安装日志。
    await limited(drain, 30_000, uiText('pdf-translation-runtime.pdf-engine-output-pipe-did-not-close'))
    checkCancelled(signal)
    if (timedOut) throw Object.assign(new Error(finishSignal?.aborted ? uiText('pdf-translation-runtime.saving-translations-timed-out-the-latest-pdf') : uiText('pdf-translation-runtime.pdf-translation-stage-timed-out-recovery-will')), { code: 'PDF_ENGINE_FAILED' })
    if (result.exitCode !== 0 || (initial && !complete)) throw Object.assign(new Error(!initial ? installationFailure(installationStage, installationCategory) : uiText('pdf-translation-runtime.pdf-engine-interrupted-saved-checkpoints-will-resume')), { code: initial ? 'PDF_ENGINE_FAILED' : 'PDF_INSTALL_FAILED', category: installationCategory })
  } catch (error) { kill(); throw error } finally {
    clearInterval(timer); signal.removeEventListener('abort', kill)
    if (finishTimer) clearTimeout(finishTimer)
    finishSignal?.removeEventListener('abort', finish)
    await limited(drain, 30_000, '').catch(() => {})
    // 仅安装器输出落盘，翻译原文和 Provider 消息从不写入该日志。
    if (!initial && installationLog) await pdfPlatform().IOUtils.writeUTF8(pdfPlatform().PathUtils.join(root, 'install.log'), installationLog.replace(/https?:\/\/\S+/gu, '[download URL]')).catch(() => {})
  }
}

async function deployPDFResources(host: ZoteroLike, signal: AbortSignal, root = pdfRuntimeRoot(host)) {
  if (root === pdfRuntimeRoot(host)) await ensureEngineStorageAvailable(host, 'pdf')
  const { IOUtils: io, PathUtils: paths } = pdfPlatform()
  await io.makeDirectory(root, { ignoreExisting: true })
  const window = host.getMainWindow?.()
  if (!window) throw new Error('Zotero window unavailable')
  const network = window.fetch.bind(window)
  for (const name of ['pyproject.toml', 'uv.lock', 'worker.py', 'batch_adapter.py', 'progressive_pipeline.py', 'chinese_typesetting.py', 'install.ps1', 'install.sh', 'install-bundle.ps1', 'install-environment.ps1', 'install-stage.ps1', 'native-probe.py', 'install-network.ps1', 'bundles.json']) {
    checkCancelled(signal)
    const response = await network(`chrome://jadense-in-zotero/content/pdf-translation/${name}`, { signal })
    if (!response.ok) throw new Error(`Cannot load PDF engine resource: ${name}`)
    const text = await response.text()
    // Windows PowerShell 5.1 按 ANSI 读取无 BOM 脚本，中文注释也可能破坏解析。
    await io.writeUTF8(paths.join(root, name), name.endsWith('.ps1') ? '\uFEFF' + text.replace(/^\uFEFF/u, '') : text)
  }
}

/** 显式检测手动安装；不下载、不调用 Provider，失败清理过期就绪标记。 */
export async function checkPDFEngine(host: ZoteroLike, signal: AbortSignal, progress: PDFEngineProgress, root = pdfRuntimeRoot(host)) {
  await deployPDFResources(host, signal, root)
  try {
    const { IOUtils: io, PathUtils: paths } = pdfPlatform()
    const portable = paths.join(root, 'runtime', 'python', ...(isWindows(host) ? ['python.exe'] : ['bin', 'python3']))
    const legacy = paths.join(root, '.venv', isWindows(host) ? 'Scripts' : 'bin', isWindows(host) ? 'python.exe' : 'python')
    if (!await io.exists(portable) && !await io.exists(legacy)) throw new Error(uiText('pdf-translation-runtime.pdf-engine-is-not-installed-prepare-or'))
    await runPDFWorker(host, { operation: 'check' }, signal, async message => progress(String(message.stage ?? 'check'), message), undefined, root)
  }
  catch (error) {
    for (const marker of [PDF_ENGINE, PDF_ADAPTER]) await pdfPlatform().IOUtils.remove(pdfPlatform().PathUtils.join(root, marker), { ignoreAbsent: true })
    throw error
  }
}

/** 自动准备和离线导入共用队列、校验和健康检查；旧 .venv 手动安装继续兼容。 */
export async function preparePDFEngine(host: ZoteroLike, signal: AbortSignal, progress: PDFEngineProgress, repair = false, archive?: string, root = pdfRuntimeRoot(host)) {
  const { IOUtils: io, PathUtils: paths } = pdfPlatform()
  await deployPDFResources(host, signal, root)
  let checkFailure: unknown
  if (!repair && !archive) {
    try { await checkPDFEngine(host, signal, progress, root); return } catch (error) { checkCancelled(signal); checkFailure = error }
  }
  progress('dependencies')
  const { Subprocess } = pdfPlatform().ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs')
  const env = Subprocess.getEnvironment()
  const catalog = JSON.parse(await io.readUTF8(paths.join(root, 'bundles.json'))) as Record<string, { published?: boolean } | undefined>
  const arch = (env.PROCESSOR_ARCHITEW6432 ?? env.PROCESSOR_ARCHITECTURE ?? '').toUpperCase()
  const target = arch === 'ARM64' ? 'windows-arm64' : arch === 'AMD64' ? 'windows-x64' : ''
  if (!archive && !repair && isWindows(host) && (await io.exists(paths.join(root, 'runtime', 'python', 'python.exe')) || await io.exists(paths.join(root, '.venv', 'Scripts', 'python.exe')))) {
    let repaired = false, missingPackage = false
    try {
      await processRun(host, paths.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', paths.join(root, 'install.ps1'), '-RuntimeDirectory', root, '-NativeOnly'],
        signal, async message => {
          if (message.type === 'runtime-install') repaired = true
          progress(String(message.stage ?? 'imports'), message)
        }, undefined, undefined, undefined, root)
    } catch (error) {
      if ((error as { category?: string }).category !== 'NATIVE_PACKAGE_MISSING') throw error
      missingPackage = true
    }
    if (repaired) {
      try { await checkPDFEngine(host, signal, progress, root); return } catch (error) { checkCancelled(signal); checkFailure = error }
    }
    if (!missingPackage && checkFailure && !['PDF_ASSETS_MISSING', 'PDF_ENGINE_VERSION_MISMATCH'].includes(String((checkFailure as { code?: string }).code))) throw checkFailure
  }
  // 本地包可先验收离线导入；公开附件验证前不将普通用户导向不存在的下载地址。
  const bundled = isWindows(host) && Boolean(catalog[target]) && (Boolean(archive) || catalog[target]?.published === true)
  if (archive && !bundled) throw new Error(uiText('pdf-translation-runtime.no-verified-offline-package-for-this-platform'))
  await processRun(host, isWindows(host) ? paths.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/sh',
    isWindows(host) ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', paths.join(root, bundled ? 'install-bundle.ps1' : 'install.ps1'), root, ...(archive ? [archive] : [])] : [paths.join(root, 'install.sh'), root], signal, async message => progress(String(message.stage ?? 'dependencies'), message), undefined, undefined, undefined, root)
  if (bundled) {
    // 安装器已在最终路径完成同一 worker 实测；不要再次加载模型。根目录标记只用于发现已安装环境。
    for (const marker of [PDF_ENGINE, PDF_ADAPTER]) await io.writeUTF8(paths.join(root, marker), 'ready')
    return
  }
  progress('assets')
  await runPDFWorker(host, { operation: 'prepare' }, signal, async message => progress(String(message.stage ?? 'assets'), message), undefined, root)
}

export async function runPDFWorker(host: ZoteroLike, config: Record<string, unknown>, signal: AbortSignal, onMessage: (message: Record<string, unknown>) => Promise<unknown>, finishSignal?: AbortSignal, root = pdfRuntimeRoot(host)) {
  if (root === pdfRuntimeRoot(host)) await ensureEngineStorageAvailable(host, 'pdf')
  const paths = pdfPlatform().PathUtils
  const portable = paths.join(root, 'runtime', 'python', ...(isWindows(host) ? ['python.exe'] : ['bin', 'python3']))
  const command = await pdfPlatform().IOUtils.exists(portable) ? portable : paths.join(root, '.venv', isWindows(host) ? 'Scripts' : 'bin', isWindows(host) ? 'python.exe' : 'python')
  return processRun(host, command, ['-s', '-u', paths.join(root, 'worker.py')], signal, onMessage, { ...config, root }, undefined, finishSignal, root)
}
