import { z } from 'zod'
import type { Hit } from '../semantic/ranking'
import { McpError, refSchema, tool, type Context, type Ref, type Tool } from '../types'
import { sourceTargets } from './cursor'
import { evidenceBatch, pageLink, publicSource, readSnapshotPages, type Page, type Source } from './evidence'
import { errorCode, field, keySchema, load, lookup, normalize, pageSchema, tokenSchema, type SourceInput } from './host'
import { coverage } from './source'

// Local retrieval cues only. Never infer sample sizes, significance, a causal
// relation or agreement from similarity, a sign, or a phrase in isolation.
const cues = {
  method:/\b(?:methods?|experiment\w*|design|protocol|randomi[sz]\w*|cohort|survey|simulat\w*|trial|blind\w*|meta-analysis|model\w*|regression|intervention)\b|方法|试验|实验|队列|设计|盲法|模拟|随机|模型|回归|干预/iu,
  sample:/\b(?:sample|participants?|patients?|subjects?|enrolled|cohort|respondents?|replicates?|specimens?|volunteers?|animals?|observations?|n\s*[:=])|样本|受试|参与者|患者|志愿者|纳入|\d+\s*[人例只名份]/iu,
  control:/\b(?:control\w*|comparators?|baseline|comparison|placebo|sham|versus|vs\.?|untreated|usual care)\b|对照|安慰剂|基线|相比|空白组|比较/iu,
  outcome:/\b(?:results?|findings?|conclu\w*|outcomes?|effects?|show\w*|found|observed|evidence|support\w*|accuracy|increas\w*|decreas\w*|reduc\w*|wors\w*|improv\w*|significant\w*|error|difference|higher|lower|risk|ci|p\s*[=<>])|结果|结论|发现|显示|提示|表明|证据|提高|升高|升至|下降|改善|降低|恶化|差异|显著|风险|误差|效应/iu,
  limitation:/\b(?:limitations?|limited|generaliz\w*|bias|confound\w*|uncertaint\w*|underpowered)\b|局限|偏倚|混杂|局限性|不足|不确定/iu,
}
type Category = keyof typeof cues | 'query'
const counter = /\b(?:no|not|never|contrary|unlike|rejected|inconsistent|failed|opposite|contradict\w*|null|insignificant|non-significant)\b|相反|不一致|冲突|无效|未发现|没有|无显著|不显著|未见|未能|不能|不支持/iu
const rising = /\b(?:increas\w*|rose|higher|greater|more|positive|improv\w*)\b|增加|提高|升高|改善|上升|正相关/iu
const falling = /\b(?:decreas\w*|reduc\w*|declin\w*|fell|lower|less|negative|wors\w*)\b|下降|减少|降低|恶化|负相关/iu
function direction(text:string) {
  if (counter.test(text)) return 'negation'
  if (rising.test(text) && !falling.test(text)) return 'increase'
  if (falling.test(text) && !rising.test(text)) return 'decrease'
  return undefined
}
function numbers(text:string) {
  return text.match(/[+\-−]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?[%‰]?/gu)?.slice(0,30) ?? []
}
function describe(page:Page,index:number) {
  const text = page.paragraphs[index].text
  return {page:page.page,pageLabel:page.pageLabel,labelSource:page.labelSource,text,numberTokens:numbers(text),directionCue:direction(text)}
}

type Result = ReturnType<typeof describe> & {evidenceId:string; categories:Category[];link?:string}
function comparisons(papers:Array<{ref:Ref; passages?:Result[]}>) {
  const pairs = []
  for (let i=0;i<papers.length;i++) {
    const left = papers[i]
    for (const right of papers.slice(i+1)) {
      const outcomes = (p:typeof left)=>p.passages?.filter(row=>row.categories.includes('outcome') && row.directionCue) ?? []
      for (const a of outcomes(left)) {
        const b = outcomes(right).find(b=>a.directionCue!==b.directionCue)
        if (!b) continue
        pairs.push({left:a.evidenceId,right:b.evidenceId,cues:[a.directionCue,b.directionCue]})
        break
      }
    }
  }
  return pairs
}
async function compareOne(ctx:Context,input:SourceInput,pages:number[],last:number,focus?:string) {
  const {source,pageCount,pages:rows}=await readSnapshotPages(ctx,input,pages,undefined,last)
  const batch=evidenceBatch(ctx,source)
  const candidates = []
  const query=normalize(focus ?? '')
  for (const page of rows) {
    for (const [index,paragraph] of page.paragraphs.entries()) {
      const text=paragraph.text
      const categories: Category[]=(Object.keys(cues) as (keyof typeof cues)[]).filter(k=>cues[k].test(text))
      if (query && normalize(text).includes(query)) categories.push('query')
      if (categories.length) candidates.push({page,index,categories,score:(/\d/u.test(text)?2:0)+(text.length>25?1:0)+(categories.includes('query')?4:0)})
    }
  }
  const selected = new Set<typeof candidates[number]>()
  const missing:Category[] = []
  candidates.sort((a,b)=>b.score-a.score)
  const categories:Category[]=['method','sample','control','outcome','limitation']
  if (query) categories.unshift('query')
  for (const name of categories) {
    const found=candidates.filter(row=>row.categories.includes(name)).slice(0,name==='outcome'?4:2)
    if (!found.length) missing.push(name)
    for (const row of found) selected.add(row)
  }
  const passages:Result[]=[]
  for (const {page,index,categories} of selected) {
    passages.push({...describe(page,index),categories,evidenceId:await batch.issue(page,index),link:pageLink(ctx,source,page.page)})
  }
  await batch.save()
  return {...publicSource(source),pageCount,coverage:coverage(pageCount,rows,'searched'),missing,passages}
}

const compare = tool('compare_papers','Find methods, sample, controls, outcomes, limitations and differing direction cues with citable PDF lines. Read passages to adjudicate; gaps are not negative evidence.',
  z.strictObject({
    refs:z.array(refSchema).min(1).max(20).optional(),contextId:tokenSchema.optional(),
    sources:z.array(z.strictObject({ref:refSchema,attachmentKey:keySchema.optional()})).min(1).max(20).optional(),
    pages:z.array(pageSchema).min(1).max(32).optional().describe('Override the default first 20 and last 4 pages per paper.'),
    focus:z.string().trim().min(1).max(200).optional(),
  }), async (ctx,args)=>{
    if (args.sources && (args.contextId || args.refs) || args.contextId && args.refs) throw new McpError('INVALID_ARGUMENTS')
    const sources = args.sources ?? sourceTargets(ctx,args)
    if (!sources.length || sources.length>20) throw new McpError('INVALID_ARGUMENTS','Pass 1–20 specific papers')
    for (const {ref} of sources) ctx.check(ref.libraryID)
    const pages=args.pages ?? Array.from({length:20},(_,i)=>i+1)
    const papers=[]
    for (const input of sources) {
      ctx.check(input.ref.libraryID)
      let title
      try {
        const item=await lookup(ctx,input.ref)
        await load(ctx,[item],['itemData'])
        title=field(item,'title').slice(0,600)
        papers.push({title,...await compareOne(ctx,input,pages,args.pages?0:4,args.focus)})
      } catch (error) {
        papers.push({ref:input.ref,title,error:errorCode(ctx,error)})
      }
      ctx.progress(papers.length,sources.length)
    }
    return {papers,possibleDisagreements:comparisons(papers),interpretation:'Candidates only. Confirm population, methods, metric, units, denominator and direction from context. Numbers are literal tokens.'}
  })

type Candidate = {page:Page;index:number;score:number}
function bestPassage(pages:Page[],query:string,fragment:string,preferCounter:boolean) {
  const needle=normalize(query)
  const words=needle.split(' ').filter(w=>w.length>=2)
  const target=normalize(fragment)
  let best:Candidate|undefined
  for (const page of pages) {
    for (const [index,p] of page.paragraphs.entries()) {
      const value=normalize(p.text)
      if (!value) continue
      const exact=value.includes(needle)
      const fragmentMatch=target && ((value.length>=8 && target.includes(value)) || value.includes(target))
      const tokens=words.filter(w=>value.includes(w)).length
      if (!exact && !fragmentMatch && !tokens) continue
      const score=(exact?4:0)+(fragmentMatch?2:0)+Math.min(2,tokens/Math.max(1,words.length))
        +(preferCounter && counter.test(value)?3:0)+(cues.outcome.test(value)?0.5:0)
      if (!best || score>best.score) best={page,index,score}
    }
  }
  return best
}
async function quote(ctx:Context,source:Source,found:Candidate) {
  const batch=evidenceBatch(ctx,source)
  const evidenceId = await batch.issue(found.page,found.index)
  await batch.save()
  return {...describe(found.page,found.index),...publicSource(source),sourceType:'pdf-text',evidenceId,link:pageLink(ctx,source,found.page.page)}
}
const evidenceFields = {
  refs:z.array(refSchema).min(1).max(100).optional(),contextId:tokenSchema.optional(),
  language:z.string().trim().min(2).max(20).optional(),
  limit:z.number().int().min(1).max(20).optional(),counter:z.boolean().optional(),
}
type EvidenceOptions = z.infer<typeof evidenceSchema>
const evidenceSchema = z.strictObject({...evidenceFields,query:z.string().trim().min(1).max(500)})
async function retrieve(ctx:Context,args:EvidenceOptions,balanced:boolean) {
  const sources = args.contextId || args.refs ? sourceTargets(ctx,args) : undefined
  if (sources && (!sources.length || sources.length>100)) throw new McpError('INVALID_ARGUMENTS','Pass 1–100 specific papers')
  const limit=args.limit ?? 10
  const query=args.query
  const opts={query,limit,contextId:args.contextId,refs:args.refs,language:args.language}
  const hits: Hit[]=[]
  const failures=[], retrieval=[]
  for (const counterSearch of balanced ? [true,false] : [args.counter ?? false]) {
    try {
      const result = await ctx.call('semantic_search',{...opts,counter:counterSearch})
      retrieval.push({mode:result.mode,coverage:result.coverage,scopedOCR:result.scopedOCR,
        fallbackReason:result.fallbackReason,invalid:result.invalid,unavailable:result.unavailable})
      for (const hit of (result.hits as Hit[] ?? [])) {
        if (!ctx.libraries.includes(hit.ref.libraryID)) continue
        const selection=sources?.find(s=>s.ref.libraryID===hit.ref.libraryID && s.ref.key===hit.ref.key &&
          (!s.attachmentKey || s.attachmentKey===hit.attachmentKey || (hit.source==='metadata' && !hit.attachmentKey)))
        if (sources && !selection) continue
        const attachmentKey=selection?.attachmentKey ?? hit.attachmentKey
        if (!hits.some(h=>h.ref.libraryID===hit.ref.libraryID && h.ref.key===hit.ref.key && h.attachmentKey===attachmentKey && h.page===hit.page)) {
          hits.push({...hit,attachmentKey})
        }
      }
    } catch (error) { failures.push({step:'retrieval',error:errorCode(ctx,error)}) }
  }
  if (balanced) {
    hits.sort((a,b)=>b.score-a.score)
    const negative=hits.filter(h=>counter.test(h.text)), others=hits.filter(h=>!counter.test(h.text))
    hits.length=0
    for (let i=0;i<Math.max(negative.length,others.length);i++) {
      if (negative[i]) hits.push(negative[i])
      if (others[i]) hits.push(others[i])
    }
  }
  // If explicitly scoped papers are not yet indexed, inspect them directly.
  // Never substitute whole-library scans or silently ignore a language filter.
  if (sources && !args.language) {
    for (const {ref,attachmentKey} of sources) {
      if (hits.length>=limit) break
      if (!hits.some(h=>h.ref.libraryID===ref.libraryID && h.ref.key===ref.key && (!attachmentKey || h.attachmentKey===attachmentKey))) {
        hits.push({ref,attachmentKey,text:'',title:'',source:'metadata',reasons:['direct'],score:0})
      }
    }
  }
  const candidates=[]
  const selected=hits.slice(0,limit)
  for (const hit of selected) {
    const {ref,page,source,score,reasons}=hit
    ctx.check(ref.libraryID)
    const entry = {ref,source,score,reasons,attachmentKey:hit.attachmentKey,version:hit.version}
    try {
      const item=await lookup(ctx,ref)
      await load(ctx,[item],['itemData'])
      const title=field(item,'title').slice(0,600)
      if (source==='ocr') {
        candidates.push({...entry,title,attachmentKey:hit.attachmentKey,page,ocrExcerpt:hit.text,verification:'render_pdf_page'})
      } else {
        const pages=page?[page]:Array.from({length:8},(_,i)=>i+1)
        const data=await readSnapshotPages(ctx,{ref,attachmentKey:hit.attachmentKey},pages,undefined,page?0:2)
        if (hit.version && hit.version!==data.source.version) throw new McpError('PDF_VERSION_CHANGED')
        const match=bestPassage(data.pages, query, source==='pdf'?hit.text:'',Boolean(args.counter || balanced))
        const evidence=match ? await quote(ctx,data.source,match) : undefined
        candidates.push({...entry,title,
          coverage:coverage(data.pageCount,data.pages,'searched'),
          ...(evidence ? {evidence,negationCue:counter.test(evidence.text)} : {verification:'inspect_source',metadataExcerpt:source==='metadata'?hit.text:undefined})})
      }
    } catch (error) {
      failures.push({ref,error:errorCode(ctx,error)})
      if (source==='metadata' && hit.text) candidates.push({...entry,metadataExcerpt:hit.text,verification:'metadata-only'})
    }
    ctx.progress(candidates.length,selected.length)
  }
  return {candidates,failures,retrieval,unexamined:Math.max(0,hits.length-selected.length),
    interpretation:'Check PDF lines and nearby context before judging support. Metadata, OCR and negation cues alone do not establish a claim or counterexample.'}
}
export const comparisonTools:Tool[] = [
  compare,
  tool('search_evidence','Retrieve cross-language passages and recheck exact PDF lines. Restrict with refs if needed. Use counter=true for counterexample cues.',evidenceSchema,
    (ctx,args)=>retrieve(ctx,args,false)),
  tool('find_supporting_evidence','Look for both relevant passages and possible counterexamples. Adjudicate claims against original pages.',
    z.strictObject({...evidenceFields,claim:z.string().trim().min(1).max(500)}),
    (ctx,{claim,...args})=>retrieve(ctx,{...args,query:claim},true)),
]
