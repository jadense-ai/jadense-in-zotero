import { cp, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

/** The XPI contains the execution environment, never the weights or the user's index. */
export async function buildSemantic(buildDir) {
  const target = path.join(buildDir, 'content/semantic')
  await mkdir(target, { recursive: true })
  await build({
    entryPoints: ['src/mcp/semantic/worker.ts'],
    format: 'esm', platform: 'browser', bundle: true, minify: true, target: 'es2022',
    outfile: path.join(target, 'worker.mjs'),
  })
  for (const ext of ['wasm', 'mjs']) {
    const file = 'ort-wasm-simd-threaded.' + ext
    await cp(path.join('node_modules/onnxruntime-web/dist', file), path.join(target, file))
  }
  await cp('node_modules/@huggingface/tokenizers/LICENSE', path.join(target, 'Tokenizers-LICENSE'))
  for (const file of ['ORT-LICENSE', 'ORT-ThirdPartyNotices.txt', 'NOTICE.md']) {
    await cp(path.join('support/mcp-semantic', file), path.join(target, file))
  }
  await cp('src/mcp/semantic/model.json', path.join(target, 'model.json'))
}
