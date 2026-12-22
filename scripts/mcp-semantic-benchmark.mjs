import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { Encoder } from '../src/mcp/semantic/encoder.ts'
import { scorer, compareHits, quantize } from '../src/mcp/semantic/ranking.ts'
import miniLM from '../src/mcp/semantic/model.json' with { type: 'json' }
import e5 from '../support/mcp-semantic/e5.json' with { type: 'json' }
import { corpus, topics } from './mcp-semantic-corpus.mjs'

const directory = path.resolve(process.argv[2] ?? 'reports/performance/minilm')
const useE5 = process.argv.includes('--e5')
const manifest = useE5 ? e5 : miniLM
const fp32Digest = useE5 ? '4aa845c27760e06e9a686b9d8b5d440eae4b6612cd09e5b522b716d3941f77ff' : '185ae63f47e17a7e8d30d0e6a3cde6a6e4b79bc5b81666ecffc279a6856ca113'
const fp32 = process.argv.includes('--fp32')
const sizes = process.argv.includes('--short') ? [1000] : [1000,10000]
const model = {}
const report = {
  cpu: os.cpus()[0].model, bytesRAM:os.totalmem(), platform:os.platform(), release:os.release(),
  node:process.version, model:manifest.model, revision:manifest.revision, fp32,
  corpus:topics.length, weights:0, sizes:[],
}
const start = performance.now()
for (const file of manifest.files) {
  const full = fp32 && file.id === 'model'
  const bytes = await readFile(path.join(directory,full ? 'model.onnx' : path.basename(file.path)))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),full ? fp32Digest : file.sha256)
  model[file.id] = bytes
  report.weights += bytes.length
}
const runtime = await Encoder.load(model,await readFile('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'))
report.loadMs = Math.round(performance.now() - start)
const first = performance.now()
const embed = (texts,mode) => runtime.embed(useE5 ? texts.map(text=>mode+': '+text) : texts)
await embed(['What causes coral bleaching?'],'query')
report.firstQueryMs = Number((performance.now()-first).toFixed(1))
const papers=[]
const titles=corpus(Math.max(...sizes))
let buildMs = 0
for (const n of sizes) {
  const begin = performance.now()
  for(let i=papers.length;i<n;i+=8) {
    const texts = titles.slice(i,i+8)
    const vectors = await embed(texts,'passage')
    for(let j=0;j<texts.length;j++) {
      const ref = { libraryID:1, key:(i+j).toString().padStart(8,'0') }
      papers.push({ref,title:texts[j],metadata:{text:texts[j],source:'metadata',vector:quantize(vectors[j])},files:new Map(),related:[]})
    }
    if(papers.length%1000===0) console.log(papers.length, Math.round(performance.now()-begin))
  }
  buildMs += performance.now()-begin
  const data = { n, buildMs:Math.round(buildMs), vectorsBytes:n*manifest.dimensions, modes:[] }
  for(const mode of ['keyword','semantic','hybrid']) {
    const times=[], misses=[], hits=[0,0]
    for (const [index,pair] of topics.entries()) {
      for(const direction of [0,1]) {
        const query = pair[direction]
        const initial = performance.now()
        const vector = mode==='keyword'?undefined:(await embed([query],'query'))[0]
        const score = scorer({query,mode,vector})
        const candidates = papers.map(score).filter(Boolean).sort(compareHits).slice(0,10)
        times.push(performance.now()-initial)
        if(candidates.some(hit=>Number(hit.ref.key)===index*2+1-direction)) hits[direction]++
        else misses.push(index*2+direction)
      }
    }
    times.sort((a,b)=>a-b)
    data.modes.push({mode,hits,misses,queries:times.length,median:Number(times[49].toFixed(2)),p95:Number(times[94].toFixed(2)),max:Number(times[99].toFixed(2))})
  }
  data.maxRSSKiB = process.resourceUsage().maxRSS
  report.sizes.push(data)
  await writeFile(path.join(directory,fp32?'fp32-results.json':'int8-results.json'),JSON.stringify(report,null,2))
  console.log(JSON.stringify(report))
}
await runtime.close()
