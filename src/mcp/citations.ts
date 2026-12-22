import { z } from 'zod'
import { citationKeyIdentity } from '@/item-management/citation-keys'
import { CitationKeyAccess } from '@/zotero/item-management/citation-keys'
import { McpError, refSchema, tool, type Context, type Ref } from './types'
import { available, field, host, load, lookup, ref, type NativeItem } from './reading/host'

type BBTKey = { citationKey?:string; libraryID?:number; itemID?:number; itemKey?:string }
type Data = Record<string,unknown>
type Engine = { sys?:{ retrieveItem(id:string|number):Data }; free?():void }
type Style = { getCiteProc(locale:string, format:'text', options:{cache:false}):Engine }
type CiteHost = {
  Utilities?:{ Item?:{itemToCSLJSON?(item:NativeItem):Data} }
  Styles?:{ init():Promise<void>; get(id:string):Style | false | undefined }
  Cite?:{ makeFormattedBibliographyOrCitationList(engine:Engine, items:NativeItem[], format:'text', inline:boolean):string }
  BetterBibTeX?:{ KeyManager?:{get?(id:number):BBTKey | undefined} }
  Date?:{strToDate?(date:string):{year?:number;month?:number;day?:number}}
}
type Failure = {ref:Ref; error:string}
const batch = z.strictObject({refs:z.array(refSchema).min(1).max(100)})
const styles = batch.extend({
  style:z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).default('apa'),
  locale:z.string().regex(/^[a-z]{2}-[A-Z]{2}$/).default('en-US'),
  inline:z.boolean().default(false),
})
const formats = batch.extend({
  format:z.enum(['bibtex','biblatex','ris','csl-json']),
  existingKeys:z.array(z.string().min(1).max(250)).max(5000).optional().describe('Optional keys already present in the manuscript. Excluded and reported for manual reconciliation.'),
})

function clean(value:string) {
  const text = value.replace(/[\p{Cc}\u2028\u2029]+/gu,' ').trim()
  if (/(?:\bfile:\/|\b[a-z]:[\\/](?!\/)|\\\\[^\\]|(?:^|\s)\/(?:Users|home|var|private|tmp|root|mnt|Volumes)\/|\bBearer\s+[a-z0-9._~-]{10,}|\b(?:api[-_]?key|password|access_token|token)\s*[:=]\s*\S+)/iu.test(text)) return ''
  return text
}
function publicURL(raw:string) {
  try {
    const url = new URL(clean(raw))
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname) return ''
    if ([...url.searchParams.keys()].some(k => /key|token|signature|secret|credential|password|auth|^sig$/i.test(k))) return ''
    url.hash = ''
    return url.href
  } catch { return '' }
}
const tex = (value:string) => clean(value).replace(/[\\{}$&#%_^~]/g,c =>
  c==='\\'?'\\textbackslash{}':c==='~'?'\\textasciitilde{}':c==='^'?'\\textasciicircum{}':'\\'+c)

async function documents(ctx:Context,refs:Ref[]) {
  const failures:Failure[] = [], items:NativeItem[] = []
  const seen = new Set<number>()
  for (const target of refs) {
    try {
      const item = await lookup(ctx,target)
      if (!item.isRegularItem?.()) throw new McpError('EXPECTED_DOCUMENT')
      if (!seen.has(item.id)) items.push(item)
      seen.add(item.id)
    } catch {
      ctx.check()
      failures.push({ref:target,error:'ITEM_UNAVAILABLE'})
    }
  }
  await load(ctx,items,['itemData','creators','tags','collections','relations'])
  for (const item of items) checkItem(ctx,item)
  return {items,failures,native:ctx.zotero as CiteHost}
}
function checkItem(ctx:Context,item:NativeItem) {
  ctx.check(item.libraryID)
  if (!available(ctx,item)) throw new McpError('ITEM_UNAVAILABLE')
}

/** One policy for both edits and export. Project keys must be safe as TeX tokens. */
export function usableCitationKey(key:string) {
  return /^[\p{L}\p{N}_.:+-][\p{L}\p{N}_:.+/-]{0,249}$/u.test(key) &&
    !/(?:^\.\.?\/|\/\/|:\/|\.\.\/)/.test(key)
}

function identity(native:CiteHost,item:NativeItem,managed:boolean) {
  // The plugin may still be initializing. Never issue a synthetic replacement for a managed key.
  const bbt = native.BetterBibTeX?.KeyManager?.get?.(item.id)
  if (bbt && (bbt.itemID !== undefined && bbt.itemID !== item.id ||
    bbt.libraryID !== undefined && bbt.libraryID !== item.libraryID ||
    bbt.itemKey !== undefined && bbt.itemKey !== item.key)) throw new McpError('KEY_UNAVAILABLE')
  const nativeKey = field(item,'citationKey')
  const legacy = field(item,'extra').match(/^[ \t]*(?:citation[ -]?key|bibtex):[ \t]*([^\r\n]+)$/im)?.[1]?.trim()
  const existing = bbt?.citationKey?.trim() || nativeKey || legacy
  if (!existing && managed) throw new McpError('MISSING_BBT_KEY')
  const key = existing || 'zotero'+item.libraryID+'_'+item.key
  if (!usableCitationKey(key)) throw new McpError('UNSAFE_KEY')
  const origin = !existing ? 'stable-fallback' : managed ? 'better-bibtex' : nativeKey ? 'zotero' : 'extra'
  return {ref:ref(item),key,origin,title:clean(field(item,'title')),doi:clean(field(item,'DOI'))}
}
async function records(ctx:Context,refs:Ref[],occupied:string[]=[]) {
  const {items,failures,native} = await documents(ctx,refs)
  const manager = await new CitationKeyAccess(ctx.zotero).status()
  ctx.check()
  const rows = []
  const canonical = (key:string) => citationKeyIdentity(key.normalize())
  const taken = new Set(occupied.map(canonical)), counts = new Map<string,number>()
  for (const item of items) {
    checkItem(ctx,item)
    try {
      const citation = identity(native,item,manager === 'better-bibtex')
      const id = canonical(citation.key)
      counts.set(id,(counts.get(id) ?? 0)+1)
      rows.push({citation,id,item})
    } catch (e) {
      failures.push({ref:ref(item),error:e instanceof McpError ? e.code : 'KEY_UNAVAILABLE'})
    }
  }
  // Exclude both sides of a conflict. Picking the first item silently changes the paper cited.
  const accepted = rows.filter(({id,citation})=>{
    const conflict = counts.get(id)! > 1 ? 'DUPLICATE_KEY' : taken.has(id) ? 'PROJECT_KEY_EXISTS' : ''
    if (conflict) failures.push({ref:citation.ref,error:conflict})
    return !conflict
  })
  return {native,accepted,failures,manager}
}

function creators(ctx:Context,item:NativeItem) {
  const names = item.getCreatorsJSON?.() ?? item.getCreators?.() ?? []
  return names.map(c => {
    const role = c.creatorType || ('creatorTypeID' in c && typeof c.creatorTypeID==='number' ? host(ctx).CreatorTypes?.getName(c.creatorTypeID) : undefined) || 'author'
    const literal = c.name || ('fieldMode' in c && c.fieldMode === 1 ? c.lastName : undefined)
    const value = clean(literal || [c.lastName,c.firstName].filter(Boolean).join(', '))
    const bibName = literal || /\band\b/iu.test(value) ? '{'+tex(value)+'}' : tex(value)
    return {role,value,bibName}
  }).filter(c=>c.value)
}

const types:Record<string,[string,string,string]> = {
  journalArticle:['article','article','JOUR'], magazineArticle:['article','article','MGZN'], newspaperArticle:['article','article','NEWS'],
  book:['book','book','BOOK'], bookSection:['incollection','incollection','CHAP'], conferencePaper:['inproceedings','inproceedings','CPAPER'],
  thesis:['phdthesis','thesis','THES'], report:['techreport','report','RPRT'], webpage:['misc','online','ELEC'],
  preprint:['misc','online','UNPB'], dataset:['misc','dataset','DATA'], manuscript:['unpublished','unpublished','UNPB'],
  patent:['misc','patent','PAT'], computerProgram:['misc','software','COMP'],
}
function dates(native:CiteHost,raw:string) {
  const value = native.Date?.strToDate?.(raw)
  const iso = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(raw)
  const year = value?.year ? String(value.year) : iso?.[1] ?? raw.match(/\b\d{4}\b/)?.[0] ?? ''
  const month = value?.month !== undefined ? String(value.month+1).padStart(2,'0') : iso?.[2]
  const day = value?.day ? String(value.day).padStart(2,'0') : iso?.[3]
  return {year,month,date:year ? [year,month,day].filter(Boolean).join('-') : ''}
}
function render(ctx:Context,item:NativeItem,key:string,format:'bibtex'|'biblatex'|'ris') {
  const f = (name:string) => clean(field(item,name))
  const type = host(ctx).ItemTypes?.getName(item.itemTypeID) || ''
  const [bib,latex,ris] = types[type] ?? ['misc','misc','GEN']
  const names = creators(ctx,item)
  const url = publicURL(f('url')), pages = f('pages')
  const title = f('title'), outlet = f('publicationTitle') || f('bookTitle') || f('proceedingsTitle') || f('websiteTitle')
  const publisher = f('publisher') || f('institution') || f('university')
  const {year,month,date} = dates(ctx.zotero as CiteHost,f('date'))
  const thesis = f('thesisType'), report = f('reportType')
  if (format === 'ris') {
    const span = /^([^\s–-]+)\s*[-–]+\s*([^\s–-]+)$/u.exec(pages)
    const roles:Record<string,string> = {author:'AU',editor:'ED',bookAuthor:'A2',translator:'A4'}
    const pairs = [['TY',ris],['ID',key],['TI',title],...names.filter(n=>Object.hasOwn(roles,n.role)).map(n=>[roles[n.role],n.value]),
      ['PY',year],['DA',date.replaceAll('-','/')],['T2',outlet],['VL',f('volume')],['IS',f('issue')],['SP',span?.[1] ?? pages],['EP',span?.[2]],
      ['DO',f('DOI')],['SN',f('ISBN') || f('ISSN')],['PB',publisher],['CY',f('place')],['ET',f('edition')],['LA',f('language')],['UR',url]]
    return pairs.filter(pair=>pair[1]).map(pair=>pair.join('  - ')).join('\n')+'\nER  -'
  }
  const modern = format === 'biblatex'
  const entry = modern ? latex : type==='thesis' && /master|硕士/iu.test(thesis) ? 'mastersthesis' : bib
  const pairs:[string,string][] = []
  function add(name:string,value?:string) {
    if (value) pairs.push([name,tex(value)])
  }
  add('title',title)
  for (const role of modern ? ['author','editor','translator','bookAuthor'] : ['author','editor']) {
    const joined = names.filter(n=>n.role===role).map(n=>n.bibName).join(' and ')
    if (joined) pairs.push([role.toLowerCase(),joined])
  }
  add(modern?'date':'year',modern?date:year)
  if (!modern) add('month',month)
  add(bib==='article'?(modern?'journaltitle':'journal'):'booktitle',outlet)
  add('volume',f('volume'))
  add('number',f('issue') || f('reportNumber'))
  add('pages',pages.replace(/(\d)\s*[–—-]\s*(?=\d)/g,'$1--'))
  add('doi',f('DOI'))
  add('isbn',f('ISBN'))
  add('issn',f('ISSN'))
  add(type==='thesis' && !modern?'school':type==='thesis' || type==='report'?'institution':'publisher',publisher)
  add(modern?'location':'address',f('place'))
  add('type',thesis || report)
  add('edition',f('edition'))
  add('series',f('series'))
  add('language',f('language'))
  add('url',url)
  return '@'+entry+'{'+key+',\n'+pairs.map(([k,v])=>'  '+k+' = {'+v+'}').join(',\n')+'\n}'
}

// Use native mappings, then project to bibliographic fields. Extra, notes, source
// paths, embedded items and translator-specific extensions never enter citeproc.
const textKeys = [
  'type','title','title-short','container-title','container-title-short','collection-title','collection-number',
  'publisher','publisher-place','event','event-title','event-place','genre','edition','number','version','volume',
  'issue','section','page','page-first','number-of-pages','number-of-volumes','language','DOI','ISBN','ISSN',
  'PMID','PMCID','abstract','status','chapter-number','authority','jurisdiction','original-title','original-publisher',
]
const nameKeys = ['author','editor','translator','container-author','collection-editor','editorial-director',
  'director','composer','interviewer','illustrator','recipient','original-author','reviewed-author','contributor']
function safeCSL(native:CiteHost,item:NativeItem,id:string|number) {
  const source = native.Utilities?.Item?.itemToCSLJSON?.(item)
  if (!source || !source.type) throw new McpError('CSL_UNAVAILABLE')
  const data:Data = {id}
  for (const key of textKeys) {
    const value = source[key]
    if (typeof value === 'string' && clean(value)) data[key] = clean(value)
    if (typeof value === 'number' && Number.isFinite(value)) data[key] = value
  }
  const url = publicURL(String(source.URL ?? ''))
  if (url) data.URL = url
  for (const key of nameKeys) {
    const names = source[key]
    if (!Array.isArray(names)) continue
    const safe:Data[] = []
    for (const name of names) {
      const row:Data = {}
      for (const part of ['literal','family','given','suffix','non-dropping-particle','dropping-particle']) {
        const value = name?.[part]
        if (typeof value==='string' && clean(value)) row[part] = clean(value)
      }
      if (Object.keys(row).length) safe.push(row)
    }
    if (safe.length) data[key] = safe
  }
  for (const key of ['issued','accessed','event-date','original-date','submitted']) {
    const date = source[key] as Data | undefined
    if (!date || typeof date!=='object') continue
    const row:Data = {}
    const parts = date['date-parts']
    if (Array.isArray(parts) && parts.length<=2 && parts.every(part=>Array.isArray(part) && part.length<=3 &&
      part.every(n=>typeof n==='number' && Number.isInteger(n) || typeof n==='string' && /^-?\d{1,6}$/.test(n)))) row['date-parts'] = parts
    for (const name of ['season','literal']) {
      const value = date[name]
      if (typeof value==='string' && clean(value)) row[name] = clean(value)
    }
    if (date.circa === true) row.circa = true
    if (Object.keys(row).length) data[key] = row
  }
  return data
}

async function formatted(ctx:Context,{refs,style,locale,inline}:z.output<typeof styles>) {
  const {items,native,failures} = await documents(ctx,refs)
  await native.Styles?.init()
  ctx.check()
  const selected = native.Styles?.get('http://www.zotero.org/styles/'+style)
  if (!selected || !native.Cite) throw new McpError('STYLE_UNAVAILABLE')
  let engine:Engine | undefined
  try {
    engine = selected.getCiteProc(locale,'text',{cache:false})
    if (!engine.sys) throw new McpError('CSL_UNAVAILABLE')
    const data = new Map(items.map(item=>[String(item.id),safeCSL(native,item,item.id)]))
    // Both citeproc-js and the native Rust bridge query their own system. This
    // uncached instance may only retrieve the submitted, prefiltered items.
    engine.sys.retrieveItem = id => {
      ctx.check()
      const row = data.get(String(id))
      if (!row) throw new McpError('ITEM_UNAVAILABLE')
      return JSON.parse(JSON.stringify(row)) as Data
    }
    const text = items.length ? native.Cite.makeFormattedBibliographyOrCitationList(engine,items,'text',inline) : ''
    for (const item of items) checkItem(ctx,item)
    return {text,style,locale,inline,failures}
  } catch (error) {
    ctx.check()
    if (error instanceof McpError) throw error
    throw new McpError('CSL_UNAVAILABLE')
  } finally {engine?.free?.()}
}

export const citationTools = [
  tool('get_citations','Read existing Zotero or Better BibTeX keys. Unmanaged missing keys get a stable fallback. Conflicts are reported separately.',batch,async(ctx,{refs})=>{
    const {accepted,failures,manager} = await records(ctx,refs)
    return {citations:accepted.map(r=>r.citation),manager,failures}
  }),
  tool('format_citations','Format a bibliography or inline list with an installed Zotero CSL style slug (e.g. apa).',styles,formatted),
  tool('export_bibliography','Return bibliography text without file access. Exclude repeated refs, key conflicts, notes, files and existing project keys.',
    formats,async(ctx,{refs,format,existingKeys})=>{
      const {accepted,native,manager,failures} = await records(ctx,refs,existingKeys)
      const citations = [], entries = []
      for (const {item,citation} of accepted) {
        checkItem(ctx,item)
        try {
          entries.push(format==='csl-json' ? safeCSL(native,item,citation.key) : render(ctx,item,citation.key,format))
          citations.push(citation)
        } catch (error) {
          failures.push({ref:citation.ref,error:error instanceof McpError ? error.code : 'EXPORT_FAILED'})
        }
      }
      for (const {item} of accepted) checkItem(ctx,item)
      const text = format==='csl-json' ? JSON.stringify(entries) : entries.join('\n\n')
      return {format,text,citations,manager,failures}
    }),
]
