/** 从插件源码构建 XPI，附完整许可文本，并输出同一制品的元数据与 SHA-256 清单。 */
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { build as esbuild } from "esbuild"
import JSZip from "jszip"
import { syncBrandAssets } from './brand-assets.mjs'
import languages from '../locale/languages.json' with { type: 'json' }

import {
  archiveBytes,
  buildArtifactChecksum,
  buildDir,
  buildReleaseMetadata,
  buildReleasePaths,
  generatedManifestPath,
  listFiles,
  loadReleaseContext,
  projectRoot,
  resolveBuildMode,
  resolveBuiltAt,
  sha256,
  stringifyJson,
  zipEntryDate,
} from "./release-common.mjs"

// 打包入口自行同步，直接调用 release:package 也不会漏掉任何品牌派生资源。
await syncBrandAssets()
const { facts, version, manifest } = await loadReleaseContext()
// 工作台和启动入口直接导入雷达，依赖缺失会由构建器报告。
const stripUnusedAiGatewayPlugin = {
  name: 'strip-unused-ai-gateway',
  setup(builder) {
    builder.onResolve({ filter: /^@ai-sdk\/gateway$/ }, () => ({ path: 'gateway', namespace: 'browser-ai-gateway' }))
    builder.onLoad({ filter: /.*/, namespace: 'browser-ai-gateway' }, () => ({
      contents: `export class GatewayAuthenticationError extends Error {
  static isInstance() { return false }
}
export class GatewayError extends Error {
  static isInstance() { return false }
}
export const gateway = () => { throw new Error('Vercel AI Gateway is not bundled. Pass an explicit provider model.') }
export const createGateway = gateway
export default gateway`,
      loader: 'js',
    }))
  },
}
// 插件始终显式传入 provider LanguageModel；Gateway 仅被 ai 的未使用字符串模型入口引用。
// Pack a single catalog for plugin windows. The bootstrap sandbox has no DOM
// and keeps its own copy so menus are usable before any window has opened.
const sharedCatalogs = {
  name: 'jadense-window-catalogs',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]i18n[\\/]catalogs\.ts$/ }, () => ({
      contents: 'export const catalogs = globalThis.JadenseWindowLocales.catalogs',
      loader: 'js',
    }))
  },
}
const build = ({ windowCatalogs = false, ...options }) => esbuild({
  minify: true,
  charset: 'utf8',
  plugins: [stripUnusedAiGatewayPlugin, ...(windowCatalogs ? [sharedCatalogs] : [])],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  ...options,
})
// Supply native DOM globals to the bootstrap sandbox once the host window exists.
const geckoWebGlobals = `(() => {
  const globals = globalThis;
  function appWindow() {
    return globals.Zotero?.getMainWindow?.() ?? globals.Services?.wm?.getMostRecentWindow('navigator:browser');
  }
  const keys = [
    'ReadableStream', 'WritableStream', 'TextDecoderStream', 'TextEncoderStream',
    'Headers', 'Request', 'Response', 'AbortController', 'AbortSignal', 'DOMException', 'performance'
  ];
  for (const key of keys) {
    if (typeof globals[key] !== 'undefined') continue;
    Object.defineProperty(globals, key, {
      configurable: true,
      get() { return appWindow()?.[key]; }
    });
  }
  if (typeof globals.TransformStream === 'undefined') {
    // The SDK subclasses TransformStream during script evaluation, before Zotero
    // opens its main window. Obtain the native constructor only upon actual use,
    // preserving native instance branding and the SDK subclass prototype.
    function DeferredTransformStream(...args) {
      const native = appWindow()?.TransformStream;
      if (typeof native !== 'function') throw new Error('Zotero Web Streams are not ready');
      if (Object.getPrototypeOf(DeferredTransformStream.prototype) !== native.prototype) {
        Object.setPrototypeOf(DeferredTransformStream.prototype, native.prototype);
      }
      return Reflect.construct(native, args, new.target);
    }
    Object.defineProperty(globals, 'TransformStream', {
      value: DeferredTransformStream, configurable: true, writable: true
    });
  }
})();`
import { buildSemantic } from './mcp-semantic-build.mjs'
import { packageMcp } from './mcp-package.mjs'
const builtAt = resolveBuiltAt()
const buildID = `${version}-${builtAt.replace(/[^0-9]/g, '')}`
const releasePaths = buildReleasePaths(facts, version)
await rm(buildDir, { recursive: true, force: true })
await rm(releasePaths.versionDir, { recursive: true, force: true })
await mkdir(buildDir, { recursive: true })
await mkdir(releasePaths.versionDir, { recursive: true })

// 私有工作区和源码归档使用同一份静态资源清单；额外本地文件不参与 XPI 打包。
const staticResources = {
  content: [
    'analysis.css', 'auto.svg', 'chat.css', 'chat-history.css', 'chat-history.xhtml', 'classification.css', 'classification.xhtml', 'lineage.css', 'lineage.xhtml', 'icons/logo-padded.png',
    'item-management.css', 'item-management-attachments.css', 'item-management.xhtml', 'manager.css', 'manager.xhtml', 'onboarding.css', 'onboarding-preview.css',
    'pdf-bookmarks.css', 'pdf-bookmarks.xhtml', 'pdf-outline-loader.mjs', 'pdf-translation-window.xhtml', 'preferences.css',
    'preferences.xhtml', 'reader-workspace.css', 'settings.css', 'status.css', 'toast.css',
    'theme.css', 'translation-interface.css', 'ui.css',
  ],
  'content/source-icons': [
    'arxiv.svg', 'biorxiv.svg', 'crossref.svg', 'datacite.svg', 'doaj.svg', 'europepmc.svg', 'hal.svg',
    'inspire.svg', 'medrxiv.svg', 'nasa.svg', 'openalex.svg', 'plos.svg', 'pubmed.svg',
  ],
  'content/ocr': [
    'pyproject.toml', 'uv.lock', 'server.py', 'install.ps1', 'install.sh', 'bundles.json', 'install-bundle.ps1',
    'licenses/NOTICE.md', 'licenses/Apache-2.0.txt', 'licenses/CDLA-Permissive-2.0.txt',
  ],
  'content/pdf-translation': [
    'pyproject.toml', 'uv.lock', 'worker.py', 'batch_adapter.py', 'progressive_pipeline.py', 'chinese_typesetting.py',
    'install.ps1', 'install.sh', 'install-bundle.ps1', 'install-network.ps1', 'install-environment.ps1',
    'install-stage.ps1', 'native-probe.py', 'bundles.json', 'viewer.html', 'viewer.mjs', 'theme.mjs', 'LICENSE',
  ],
  locale: Object.keys(languages).flatMap(locale => ['jadense-in-zotero.ftl', 'jadense-item-management.ftl', 'jadense-item-management-tools.ftl'].map(file => `${locale}/${file}`)),
  _locales: Object.values(languages).map(({ manifest }) => `${manifest}/messages.json`),
  icons: ['jadense-16.svg', 'jadense-20.svg', 'jadense-logo.svg'],
}
for (const [directory, names] of Object.entries(staticResources)) {
  for (const name of names) {
    const source = path.join(projectRoot, directory, name)
    if (!(await lstat(source)).isFile() || await realpath(source) !== source) {
      throw new Error(`XPI resource must be a regular file at its declared path: ${directory}/${name}`)
    }
    await cp(source, path.join(buildDir, directory, name))
  }
}

// PDF 文字解析完全离线，模块、worker、CJK 字符表和标准字体随 XPI 分发。
const pdfRoot = path.join(projectRoot, 'node_modules/pdfjs-dist')
const pdfTarget = path.join(buildDir, 'content/pdfjs')
await mkdir(pdfTarget, { recursive: true })
for (const name of ['viewer.html', 'viewer.mjs', 'theme.mjs']) await cp(path.join(projectRoot, 'content/pdf-translation', name), path.join(pdfTarget, name))
await writeFile(path.join(pdfTarget, 'loader.mjs'), "import * as pdfjs from './pdf.mjs'; globalThis.__jadenseChatPdfJS = pdfjs;\n")
for (const name of ['pdf.mjs', 'pdf.worker.mjs']) await cp(path.join(pdfRoot, 'build', name), path.join(pdfTarget, name))
for (const name of ['pdf_viewer.mjs', 'pdf_viewer.css']) await cp(path.join(pdfRoot, 'web', name), path.join(pdfTarget, name))
await cp(path.join(pdfRoot, 'web/images'), path.join(pdfTarget, 'images'), { recursive: true })
// Reader 的 resource:// 内容文档不能跨源 import chrome ES modules；固定静态脚本打包为 classic。
await build({ entryPoints: [path.join(pdfTarget, 'viewer.mjs')], outfile: path.join(pdfTarget, 'viewer.js'), bundle: true, format: 'iife', target: 'firefox140', legalComments: 'none', define: { 'import.meta.url': JSON.stringify('chrome://jadense-pdf-reader/content/viewer.js') } })
await build({ entryPoints: [path.join(pdfTarget, 'pdf.worker.mjs')], outfile: path.join(pdfTarget, 'viewer-worker.js'), bundle: true, format: 'iife', target: 'firefox140', legalComments: 'none' })
for (const name of ['cmaps', 'standard_fonts']) await cp(path.join(pdfRoot, name), path.join(pdfTarget, name), { recursive: true })

// 使用插件仓库内的品牌素材，开源仓库可独立安装依赖并构建发行包。
const logos = JSON.parse(await readFile(path.join(projectRoot, "model-logos/catalog.json"), "utf8"))
await mkdir(path.join(buildDir, "content/model-logos"), { recursive: true })
for (const logo of logos) await cp(path.join(projectRoot, logo.src), path.join(buildDir, "content/model-logos", path.basename(logo.src)))

// Bundle 不保留零散许可证注释；完整原文随每份 XPI 分发。
for (const fileName of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  await cp(path.join(projectRoot, fileName), path.join(buildDir, fileName))
}

await build({
  entryPoints: [path.join(projectRoot, "src/bootstrap.ts")],
  banner: { js: geckoWebGlobals },
  outfile: path.join(buildDir, "bootstrap.js"),
  bundle: true,
  format: "iife",
  target: "firefox140",
  sourcemap: false,
  legalComments: "none",
  define: { __JADENSE_BUILD_ID__: JSON.stringify(buildID) },
})

await build({
  entryPoints: [path.join(projectRoot, 'src/i18n/catalogs.ts')],
  outfile: path.join(buildDir, 'content/ui-catalogs.js'),
  globalName: 'JadenseWindowLocales',
  bundle: true, format: 'iife', target: 'firefox140', legalComments: 'none',
})

await build({
  windowCatalogs: true,
  entryPoints: [path.join(projectRoot, "src/zotero/preferences-page.ts")],
  outfile: path.join(buildDir, "content/preferences.js"),
  bundle: true,
  format: "iife",
  target: "firefox140",
  sourcemap: false,
  legalComments: "none",
})

await build({
  windowCatalogs: true,
  entryPoints: [path.join(projectRoot, "src/zotero/manager-page.ts")],
  outfile: path.join(buildDir, "content/manager.js"),
  bundle: true,
  format: "iife",
  target: "firefox140",
  sourcemap: false,
  legalComments: "none",
})

// 在计算缓存键之前固定文本字节，使 Windows 与 LF 检出得到相同的界面引用。
for (const file of await listFiles(buildDir)) {
  const bytes = await readFile(file.fullPath)
  const normalized = archiveBytes(file.archivePath, bytes)
  if (!bytes.equals(normalized)) await writeFile(file.fullPath, normalized)
}

// Chrome 样式缓存按资源地址复用；内容摘要让热升级和同版本重建都加载匹配的 CSS/JS。
// @import 独立缓存，不能只刷新外层 preferences.css 的地址。
const themeRevision = sha256(await readFile(path.join(buildDir, 'content/theme.css'))).slice(0, 12)
for (const name of ['manager.css', 'ui.css']) {
  const file = path.join(buildDir, 'content', name)
  await writeFile(file, (await readFile(file, 'utf8')).replace('"theme.css"', `"theme.css?v=${themeRevision}"`))
}
const settingsRevision = sha256(await readFile(path.join(buildDir, 'content/settings.css'))).slice(0, 12)
const uiRevision = sha256(await readFile(path.join(buildDir, 'content/ui.css'))).slice(0, 12)
const preferencesCssPath = path.join(buildDir, 'content/preferences.css')
await writeFile(preferencesCssPath, (await readFile(preferencesCssPath, 'utf8'))
  .replace('"settings.css"', `"settings.css?v=${settingsRevision}"`)
  .replace('"ui.css"', `"ui.css?v=${uiRevision}"`))
for (const [pageName, styles] of [
  ['classification', ['manager.css', 'ui.css', 'classification.css']],
  ['lineage', ['manager.css', 'ui.css', 'lineage.css']],
  ['chat-history', ['manager.css', 'chat-history.css']],
  ['item-management', ['manager.css', 'ui.css', 'status.css', 'item-management.css', 'item-management-attachments.css']],
  ['pdf-bookmarks', ['manager.css', 'ui.css', 'status.css', 'pdf-bookmarks.css']],
]) {
  await build({
    windowCatalogs: true,
    entryPoints: [path.join(projectRoot, `src/zotero/${pageName}-page.ts`)],
    outfile: path.join(buildDir, `content/${pageName}.js`),
    bundle: true, format: 'iife', target: 'firefox140', sourcemap: false, legalComments: 'none',
  })
  const htmlPath = path.join(buildDir, `content/${pageName}.xhtml`)
  let html = await readFile(htmlPath, 'utf8')
  for (const fileName of [...styles, 'ui-catalogs.js', `${pageName}.js`]) {
    const revision = sha256(await readFile(path.join(buildDir, 'content', fileName))).slice(0, 12)
    html = html.replace(`"${fileName}"`, `"${fileName}?v=${revision}"`)
  }
  await writeFile(htmlPath, html)
}
const managerHtmlPath = path.join(buildDir, "content/manager.xhtml")
let managerHtml = await readFile(managerHtmlPath, "utf8")
for (const fileName of ["manager.css", "ui.css", "chat.css", "analysis.css", "classification.css", "settings.css", "onboarding.css", "onboarding-preview.css", "ui-catalogs.js", "manager.js"]) {
  const revision = sha256(await readFile(path.join(buildDir, "content", fileName))).slice(0, 12)
  managerHtml = managerHtml.replace(`"${fileName}"`, `"${fileName}?v=${revision}"`)
}
await writeFile(managerHtmlPath, managerHtml)

const manifestJson = stringifyJson(manifest)
// 同版本重建无需触碰源码清单，避免 Windows 编辑器/索引器共享读锁打断打包。
if (await readFile(generatedManifestPath, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error }) !== manifestJson) await writeFile(generatedManifestPath, manifestJson)
await writeFile(path.join(buildDir, "manifest.json"), manifestJson)

await buildSemantic(buildDir)
const zip = new JSZip()
const zipDate = zipEntryDate(facts)
const bundled = await listFiles(buildDir)
for (const file of bundled) {
  zip.file(file.archivePath, await readFile(file.fullPath), { date: zipDate })
}

// JSZip 自动创建的父目录使用当前时间；目录和文件都使用发行事实中的固定时间。
for (const entry of Object.values(zip.files)) {
  if (entry.dir) entry.date = zipDate
}

const xpi = await zip.generateAsync({
  type: "nodebuffer",
  compression: "DEFLATE",
  compressionOptions: { level: 9 },
  platform: "UNIX",
})
await writeFile(releasePaths.artifactPath, xpi)
await writeFile(releasePaths.checksumPath, buildArtifactChecksum(xpi, releasePaths.artifactName))

const metadata = buildReleaseMetadata({
  manifest,
  version,
  releasePaths,
  artifactBuffer: xpi,
  buildMode: resolveBuildMode(facts),
  builtAt,
  bundledFiles: bundled.map((file) => file.archivePath),
})
metadata.buildID = buildID
metadata.distribution = 'full'
metadata.features = facts.release.features
await writeFile(releasePaths.metadataPath, stringifyJson(metadata))
await packageMcp(releasePaths.versionDir, version, zipDate)

console.log(`Built ${releasePaths.artifactRelativePath}`)
console.log(`Metadata ${releasePaths.metadataRelativePath}`)
console.log(`Checksums ${releasePaths.checksumRelativePath}`)
