import type { Ref } from '../types'

export type Fragment = {
  text: string
  source: 'metadata' | 'pdf' | 'ocr'
  attachmentKey?: string
  version?: string
  page?: number
  pageLabel?: string
  part?: number
  vector?: Int8Array
}

export type Paper = {
  ref: Ref
  title: string
  metadata: Fragment
  files: Map<string, Sheet>
  related: string[]
}

export type Sheet = {
  version: string
  stamp?: string
  total: number
  indexed: number
  unavailable: number[]
  rows: Fragment[]
}

export type Query = {
  query: string
  vector?: Float32Array
  mode: 'hybrid' | 'semantic' | 'keyword'
  phrase?: boolean
  fulltext?: boolean
  seed?: Paper
  counter?: boolean
  citations?: ReadonlyMap<string,string>
}
export type Hit = Omit<Fragment, 'vector'> & { ref: Ref; title: string; score: number; reasons: string[] }

export function quantize(vector: Float32Array) {
  let max = 0
  for (const value of vector) max = Math.max(max, Math.abs(value))
  if (!(max > 0 && Number.isFinite(max))) throw new Error('MODEL_OUTPUT')
  return Int8Array.from(vector, x => Math.round(x * 127 / max))
}

function cosine(a: Float32Array, b: Int8Array) {
  if (a.length !== b.length) return 0
  let sum = 0, magnitude = 0
  for (let j = 0; j < a.length; j++) {
    sum += a[j] * b[j]
    magnitude += b[j] * b[j]
  }
  return magnitude ? sum / Math.sqrt(magnitude) : 0
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const negation = /\b(contrary|unlike|negative|failed|inconsistent|no|not|decreased|lower|reduced|opposite|null|insignificant)\b|相反|不一致|未能|没有|降低|无效|不显著|未发现|无显著/iu
const stop = new Set(['an','as','of','in','on','and','to','the','for','by','or','is','how','from','was','it','are','does','with','can','did','what'])

function terms(query: string) {
  const raw = query.match(/[\p{Script=Han}]+|[\p{L}\p{N}_-]+(?:\.[0-9]+)?/gu) ?? []
  return [...new Set(raw.filter(t => !stop.has(t)).flatMap(t =>
    /^\p{Script=Han}{3,}$/u.test(t) ? Array.from({ length: t.length - 1 }, (_, i) => t.slice(i,i+2)) : [t]))].slice(0,16)
}

/** The caller supplies only authorized candidates. Similarity is never interpreted as agreement. */
export function scorer(options: Query) {
  const query = normalize(options.query)
  const tokens = terms(query)
  const vector = options.mode === 'keyword' ? undefined : options.vector
  const lexical = options.mode !== 'semantic' || !vector || options.phrase
  return (paper: Paper): Hit | undefined => {
    const seed = options.seed
    const relation = seed && paper.ref.libraryID === seed.ref.libraryID
      && (seed.related.includes(paper.ref.key) || paper.related.includes(seed.ref.key))
    const citation = options.citations?.get(paper.ref.libraryID+'_'+paper.ref.key)
    let best: Hit | undefined
    const visit = (row: Fragment) => {
      if (!row.text) return
      const text = lexical ? normalize(row.text) : ''
      const phrase = text.includes(query)
      if (options.phrase && !phrase) return
      let count = 0
      if (lexical && !phrase) for (const token of tokens) if (text.includes(token)) count++
      const similarity = vector && row.vector ? cosine(vector, row.vector) : 0
      if (!phrase && !count && !relation && !citation && !similarity) return
      const keyword = phrase ? 1 : count / Math.max(tokens.length,1)
      const counter = Boolean(options.counter && negation.test(row.text))
      const score = similarity + keyword * (vector ? 0.05 : 1) + (relation ? 0.04 : 0) + (counter ? 0.02 : 0) + (citation ? 0.12 : 0)
      if (best && best.score >= score) return
      const reasons: string[] = []
      if (similarity) reasons.push('semantic')
      if (keyword) reasons.push(phrase ? 'phrase' : 'terms')
      if (counter) reasons.push('possible-counterexample')
      if (relation) reasons.push('related-in-zotero')
      if (citation) reasons.push('cited:'+citation)
      const { source, page, pageLabel, part, attachmentKey, version } = row
      let start = 0
      if (row.text.length > 640) {
        const match = phrase ? text.indexOf(query) : tokens.reduce((pos, token) => pos >= 0 ? pos : text.indexOf(token), -1)
        start = Math.max(0, match - 120)
      }
      best = { ref:paper.ref, title:paper.title, score, reasons, source, page, pageLabel, part, attachmentKey, version, text:row.text.slice(start,start+640) }
    }
    if (!options.fulltext) visit(paper.metadata)
    for (const file of paper.files.values()) for (const row of file.rows) visit(row)
    return best
  }
}

export function compareHits(a:Hit,b:Hit) {
  return b.score - a.score || a.ref.libraryID - b.ref.libraryID || a.ref.key.localeCompare(b.ref.key)
}

export function splitFragments(text: string, max = 420) {
  const result: string[] = []
  let start = 0
  while (start < text.length) {
    let end = start + max
    if (end < text.length) {
      const sample = text.slice(start,end)
      const boundary = Math.max(sample.lastIndexOf('\n'),sample.lastIndexOf('. '),sample.lastIndexOf('。'))
      if (boundary > max * 0.55) end = start + boundary + 1
      if (/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end--
    }
    const part = text.slice(start,end).trim()
    if (part) result.push(part)
    start = end - (end < text.length ? 36 : 0)
  }
  return result
}
