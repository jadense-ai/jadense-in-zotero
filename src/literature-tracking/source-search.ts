/** 公开检索适配：固定 API、无凭证、逐源分页；元数据缺项局部降级，不要求 PDF。 */
/* eslint-disable @typescript-eslint/no-explicit-any -- 外部异构 JSON 只在本模块读取并规范化，不向下游传播。 */
import { delay, parseFeed, query } from './arxiv'
import type { Paper, SourceStatus } from './model'
import { identities, mergePaper, normalizeDOI, publicURL, type FullText, type PaperType } from './papers'
import { sourceInfo, type SourceID } from './sources'
import { uiText as t } from '@/zotero/ui-preferences'
export type SearchInput = { keywords: string[]; searchMode?: 'all' | 'any'; from: string; to: string; limit: number; signal: AbortSignal; fetcher: typeof fetch; parser: DOMParser; sources?: SourceID[]; deadline?: number; onPage(papers: Paper[], total: number, removedIDs?: string[]): Promise<void>; onStatus?(status: SourceStatus[]): void }
type Cursor = { offset: number; token: string; done: boolean }
export type SourcePage = { papers: Paper[]; received: number; total?: number; next?: string }
const list = (v: any): any[] => Array.isArray(v) ? v : []
const text = (v: any): string => typeof v === 'string' ? v.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim() : typeof v === 'number' ? String(v) : ''
const first = (v: any) => text(Array.isArray(v)?v[0]:v)
const quoted = (s: string) => `"${s.replace(/["\\]/g,' ').trim()}"`
const day = (v: string) => v.slice(0,10)
const dateParts = (v: any) => list(v?.['date-parts']?.[0]).map((n,i)=>i?String(n).padStart(2,'0'):String(n)).join('-')
const uri = (base: string, params: Record<string,string|number>) => `${base}?${new URLSearchParams(Object.entries(params).map(([k,v])=>[k,String(v)]))}`
/** 不精确的年月按覆盖区间比较，绝不伪造为精确发表日。 */
export function inRange(date: string, from: string, to: string) {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?/.test(date)) return true
  const start=Date.parse(date.length===4?`${date}-01-01`:date.length===7?`${date}-01`:date);let end=start
  if(date.length===4) end=Date.UTC(Number(date)+1,0,1)-1
  else if(date.length===7) end=Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),1)-1
  else if(date.length===10) end=start+86400000-1
  if(!Number.isFinite(start)) return true
  return end>=Date.parse(from)&&start<=Date.parse(to)
}
function make(source: SourceID, id: any, row: Partial<Paper>): Paper | undefined {
  const original=text(id),title=text(row.title)
  if(!original||!title)return
  const published=text(row.published),links=(row.fullTexts??[]).filter(f=>publicURL(f.url))
  return {id:`${source}:${original}`,version:`${source}:${original}:${row.updated||published}`,title,authors:row.authors??[],abstract:text(row.abstract),published,updated:text(row.updated),journal:text(row.journal),doi:normalizeDOI(text(row.doi)),url:publicURL(row.url),pdf:links.find(f=>f.kind==='pdf')?.url??'',origins:[{source,id:original,url:publicURL(row.url)}],itemType:row.itemType??'journalArticle',oa:row.oa??'unknown',dateKind:row.dateKind??'published',datePrecision:published.length>10?'time':published.length===10?'day':published.length===7?'month':'year',pmid:row.pmid,fullTexts:links}
}
const full = (source: SourceID,url: any,kind: FullText['kind']='pdf'): FullText => ({source,url:text(url),kind})
const type = (value: any): PaperType => ({'journal-article':'journalArticle',article:'journalArticle',review:'journalArticle','proceedings-article':'conferencePaper',proceedings:'conferencePaper','conference-paper':'conferencePaper',preprint:'preprint','posted-content':'preprint',dissertation:'thesis',thesis:'thesis',report:'report',book:'book','book-chapter':'bookSection',ART:'journalArticle',COMM:'conferencePaper',THESE:'thesis',HDR:'thesis',REPORT:'report',UNDEFINED:'preprint',COUV:'bookSection',OUV:'book',JournalArticle:'journalArticle',ConferencePaper:'conferencePaper',Dissertation:'thesis',Report:'report',Preprint:'preprint',Text:'document'} as Record<string,PaperType>)[text(value)]??'document'
/** 各 JSON 来源只挑选拥有的字段；TDM/订阅 PDF 链接不能直接成为免费文件。 */
export function parseSource(source: SourceID, j: any): SourcePage {
  let rows: any[]=[],total: number|undefined,next: string|undefined
  switch(source){
    case 'crossref': rows=list(j.message?.items);total=j.message?.['total-results'];next=j.message?.['next-cursor'];break
    case 'openalex': rows=list(j.results);total=j.meta?.count;next=j.meta?.next_cursor;break
    case 'europepmc': rows=list(j.resultList?.result);total=j.hitCount;next=j.nextCursorMark;break
    case 'hal': rows=list(j.response?.docs);total=j.response?.numFound;break
    case 'datacite': rows=list(j.data);total=j.meta?.total;break
    case 'inspire': rows=list(j.hits?.hits);total=typeof j.hits?.total==='number'?j.hits.total:j.hits?.total?.value;break
    case 'nasa': rows=list(j.results);total=j.stats?.total;break
    case 'plos': rows=list(j.response?.docs);total=j.response?.numFound;break
    case 'doaj': rows=list(j.results);total=j.total;break
    case 'biorxiv': case 'medrxiv': rows=list(j.collection);total=Number(j.messages?.[0]?.total)||0;break
  }
  const papers=rows.flatMap((r): Paper[]=>{
    let p: Paper|undefined
    switch(source){
      case 'crossref': p=make(source,r.DOI,{title:first(r.title),authors:list(r.author).map(a=>text(a.name)||[text(a.given),text(a.family)].filter(Boolean).join(' ')),abstract:r.abstract,published:dateParts(r.published)||dateParts(r.issued),journal:first(r['container-title']),doi:r.DOI,url:r.URL,itemType:type(r.type)});break
      case 'openalex': {
        if(['software','dataset','peer-review','paratext'].includes(r.type))break
        const words: string[]=[];for(const [word,positions] of Object.entries(r.abstract_inverted_index??{}))for(const pos of list(positions))if(Number.isSafeInteger(pos)&&pos>=0&&pos<20000)words[pos]=word
        const locations=list(r.locations).concat(r.best_oa_location?[r.best_oa_location]:[]).filter(l=>l?.is_oa)
        p=make(source,r.id,{title:r.display_name,abstract:words.join(' '),authors:list(r.authorships).map(a=>text(a.author?.display_name)).filter(Boolean),published:r.publication_date||text(r.publication_year),doi:r.doi,pmid:text(r.ids?.pmid).match(/(\d+)\/?$/)?.[1],url:r.primary_location?.landing_page_url||r.doi||r.id,journal:r.primary_location?.source?.display_name,itemType:type(r.type),oa:r.open_access?.is_oa===true?'open':r.open_access?.oa_status==='closed'?'closed':'unknown',fullTexts:locations.flatMap(l=>[full(source,l.pdf_url),full(source,l.landing_page_url,'html')])});break
      }
      case 'europepmc': p=make(source,`${r.source}:${r.id}`,{title:r.title,abstract:r.abstractText,authors:list(r.authorList?.author).map(a=>text(a.fullName)||[a.firstName,a.lastName].filter(Boolean).join(' ')),published:r.firstPublicationDate||r.pubYear,doi:r.doi,pmid:r.pmid||r.source==='MED'&&r.id||undefined,url:`https://europepmc.org/article/${encodeURIComponent(r.source)}/${encodeURIComponent(r.id)}`,journal:r.journalInfo?.journal?.title,dateKind:r.source==='PPR'?'submitted':'published',itemType:r.source==='PPR'?'preprint':'journalArticle',oa:r.isOpenAccess==='Y'?'open':'unknown',fullTexts:list(r.fullTextUrlList?.fullTextUrl).filter(l=>l.availabilityCode==='OA'||l.availabilityCode==='F').map(l=>full(source,l.url,/pdf/i.test(l.documentStyle??'')?'pdf':'html'))});break
      case 'hal': p=make(source,r.halId_s,{title:first(r.title_s),abstract:first(r.abstract_s),authors:list(r.authFullName_s),published:r.producedDate_s||r.submittedDate_s?.slice(0,10),dateKind:r.producedDate_s?'published':'indexed',doi:first(r.doiId_s),url:r.uri_s,journal:r.journalTitle_s,itemType:type(r.docType_s),oa:r.fileMain_s?'open':'unknown',fullTexts:[full(source,r.fileMain_s)]});break
      case 'datacite': {
        const a=r.attributes??{},kind=a.types?.resourceTypeGeneral
        if(!['JournalArticle','ConferencePaper','Dissertation','Report','Preprint','Text','Book','BookChapter'].includes(kind))break
        const issued=list(a.dates).find(d=>d.dateType==='Issued')?.date
        p=make(source,r.id,{title:first(list(a.titles).map(t=>t.title)),abstract:list(a.descriptions).find(d=>d.descriptionType==='Abstract')?.description,authors:list(a.creators).map(a=>text(a.name)),published:issued||text(a.publicationYear),doi:a.doi,url:a.url||`https://doi.org/${r.id}`,itemType:type(kind)});break
      }
      case 'inspire': {
        const m=r.metadata??{},arxiv=list(m.arxiv_eprints)[0]?.value
        p=make(source,r.id,{title:m.titles?.[0]?.title,abstract:m.abstracts?.[0]?.value,authors:list(m.authors).map(a=>text(a.full_name)),published:m.imprints?.[0]?.date||m.preprint_date||text(m.publication_info?.[0]?.year)||day(r.created??''),dateKind:m.imprints?.[0]?.date?'published':m.preprint_date?'submitted':m.publication_info?.[0]?.year?'published':'indexed',doi:m.dois?.[0]?.value,url:`https://inspirehep.net/literature/${r.id}`,journal:m.publication_info?.[0]?.journal_title,itemType:type(m.document_type?.[0]),oa:arxiv||list(m.documents).some(d=>d.material==='preprint'||d.material==='publication')?'open':'unknown',fullTexts:[...list(m.documents).filter(d=>d.url&&(!d.hidden)).map(d=>full(source,d.url)),...(arxiv?[full(source,`https://arxiv.org/pdf/${arxiv}`)]:[])]})
        if(p&&arxiv)p.origins!.push({source:'arxiv',id:arxiv.replace(/v\d+$/,''),url:`https://arxiv.org/abs/${arxiv}`});break
      }
      case 'nasa': p=make(source,r.id,{title:r.title,abstract:r.abstract,authors:list(r.authorAffiliations).map(a=>text(a.meta?.author?.name)),published:day(r.publications?.[0]?.publicationDate||r.distributionDate||r.created||''),dateKind:r.publications?.[0]?.publicationDate?'published':'indexed',url:`https://ntrs.nasa.gov/citations/${r.id}`,itemType:r.stiType==='JOURNAL_ARTICLE'?'journalArticle':r.stiType==='CONFERENCE_PAPER'?'conferencePaper':'report',fullTexts:list(r.downloads).filter(d=>d.mimetype==='application/pdf'&&!d.draft).map(d=>full(source,new URL(d.links?.pdf||d.links?.original,'https://ntrs.nasa.gov').href))});break
      case 'plos': p=make(source,r.id,{title:r.title_display||r.title,abstract:first(r.abstract),authors:list(r.author_display),published:day(r.publication_date??''),doi:r.id,url:`https://doi.org/${r.id}`,journal:r.journal,itemType:'journalArticle',oa:'open',fullTexts:[full(source,`https://journals.plos.org/${({pone:'plosone',pbio:'plosbiology',pmed:'plosmedicine',pcbi:'ploscompbiol',pgen:'plosgenetics',ppat:'plospathogens',pntd:'plosntds',pclm:'climate',pgph:'globalpublichealth',pdig:'digitalhealth',pwat:'water',pstr:'sustainabilitytransformation'} as Record<string,string>)[text(r.id).split('.')[2]]||'plosone'}/article/file?id=${encodeURIComponent(r.id)}&type=printable`)]});break
      case 'doaj': {
        const b=r.bibjson??{},month=String(['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(text(b.month).toLowerCase())+1).padStart(2,'0')
        p=make(source,r.id,{title:b.title,abstract:b.abstract,authors:list(b.author).map(a=>text(a.name)),published:`${b.year}${month!=='00'?`-${month}`:''}`,doi:list(b.identifier).find(i=>i.type==='doi')?.id,url:`https://doaj.org/article/${r.id}`,journal:b.journal?.title,itemType:'journalArticle',oa:'open',fullTexts:list(b.link).filter(l=>l.type==='fulltext').map(l=>full(source,l.url,/pdf/i.test(l.content_type??'')?'pdf':'html'))});break
      }
      case 'biorxiv': case 'medrxiv': p=make(source,r.doi,{title:r.title,abstract:r.abstract,authors:text(r.authors).split(';').map(s=>s.trim()).filter(Boolean),published:r.date,updated:`${r.date}:v${r.version}`,doi:r.doi,url:`https://www.${source}.org/content/${r.doi}v${r.version}`,itemType:'preprint',oa:'open',dateKind:'submitted',fullTexts:[full(source,`https://www.${source}.org/content/${r.doi}v${r.version}.full.pdf`)]});break
    }
    return p?[p]:[]
  })
  return {papers,received:rows.length,total:typeof total==='number'&&Number.isFinite(total)?total:undefined,next}
}
/** PubMed EFetch XML 保存摘要和 PMID；不把 PubMed 收录等同于开放全文。 */
export function parsePubmed(xml: string, parser: DOMParser): Paper[] {
  const doc=parser.parseFromString(xml,'application/xml')
  if(doc.querySelector('parsererror, ERROR'))throw new Error('PubMed XML')
  const get=(e: Element|Document,s: string)=>e.querySelector(s)?.textContent?.trim()??''
  return Array.from(doc.querySelectorAll('PubmedArticle')).flatMap(r=>{
    const pmid=get(r,'MedlineCitation > PMID'),date=r.querySelector('ArticleDate')??r.querySelector('PubDate'),year=date?get(date,'Year'):''
    const month=date?get(date,'Month'):'',months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],m=/^\d+$/.test(month)?month.padStart(2,'0'):months.includes(month)?String(months.indexOf(month)+1).padStart(2,'0'):''
    const d=date?get(date,'Day'):''
    const p=make('pubmed',pmid,{title:get(r,'ArticleTitle'),abstract:Array.from(r.querySelectorAll('AbstractText')).map(n=>n.textContent).join('\n'),authors:Array.from(r.querySelectorAll('Author')).map(a=>get(a,'CollectiveName')||[get(a,'ForeName'),get(a,'LastName')].filter(Boolean).join(' ')),published:year?`${year}${m?`-${m}${d?`-${d.padStart(2,'0')}`:''}`:''}`:get(r,'MedlineDate').match(/\d{4}/)?.[0]??'',doi:get(r,'ArticleId[IdType="doi"]'),pmid,url:`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,journal:get(r,'Journal > Title')})
    const pmc=get(r,'ArticleId[IdType="pmc"]');if(p&&pmc)p.fullTexts=[full('pubmed',`https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/`,'html')]
    return p?[p]:[]
  })
}
const minimumInterval: Record<SourceID,number>={arxiv:3100,crossref:1100,openalex:1100,pubmed:400,europepmc:400,hal:500,datacite:500,inspire:500,nasa:500,plos:500,doaj:1100,biorxiv:1100,medrxiv:1100}
/** 请求预算属于来源，本轮无自动重试风暴；错误只由多源调度隔离。 */
async function request(input: SearchInput,url: string) {
  const ctrl=new AbortController(),abort=()=>ctrl.abort();input.signal.addEventListener('abort',abort,{once:true});const timer=setTimeout(abort,Math.max(1,Math.min(30000,(input.deadline??Infinity)-Date.now())))
  try {input.signal.throwIfAborted();const r=await input.fetcher(url,{signal:ctrl.signal,credentials:'omit',redirect:'error'});if(!r.ok)throw new Error(`HTTP ${r.status}`);return await r.text()}
  finally {clearTimeout(timer);input.signal.removeEventListener('abort',abort)}
}
export async function fetchSourcePage(source: SourceID,input: SearchInput,keyword: string,c: Cursor): Promise<SourcePage> {
  const size=25,from=day(input.from),to=day(input.to),q=quoted(keyword);let url=''
  switch(source){
    case 'arxiv': {url=uri('https://export.arxiv.org/api/query',{search_query:query([keyword],input.from,input.to),start:c.offset,max_results:size,sortBy:'submittedDate',sortOrder:'descending'});const p=parseFeed(await request(input,url),input.parser);return {papers:p.papers.map(p=>({...p,origins:[{source,id:p.id,url:p.url}],itemType:'preprint',oa:'open',dateKind:'submitted'})),received:p.papers.length,total:p.total}}
    case 'crossref':url=uri('https://api.crossref.org/works',{'query.bibliographic':keyword,filter:`from-pub-date:${from},until-pub-date:${to}`,rows:size,offset:c.offset,sort:'relevance',order:'desc'});break
    // 有界扫描低于基础分页 10,000 条上限；匿名后续请求不用需要密钥的游标。
    case 'openalex':url=uri('https://api.openalex.org/works',{search:q,filter:`from_publication_date:${from},to_publication_date:${to},type:article|preprint|review|book-chapter|dissertation|report|book`,per_page:size,page:c.offset/size+1,sort:'relevance_score:desc'});break
    case 'europepmc':url=uri('https://www.ebi.ac.uk/europepmc/webservices/rest/search',{query:`(TITLE_ABS:${q}) AND FIRST_PDATE:[${from} TO ${to}] sort_date:y`,resultType:'core',format:'json',pageSize:size,cursorMark:c.token||'*'});break
    case 'hal':url=uri('https://api.hal.science/search/',{q:`(title_t:${q} OR abstract_t:${q})`,fq:`producedDate_tdate:[${from}T00:00:00Z TO ${to}T23:59:59Z]`,wt:'json',rows:size,start:c.offset,sort:'producedDate_tdate desc',fl:'halId_s,title_s,abstract_s,authFullName_s,producedDate_s,submittedDate_s,uri_s,fileMain_s,doiId_s,docType_s,journalTitle_s'});break
    case 'datacite':url=uri('https://api.datacite.org/dois',{query:`(titles.title:${q} OR descriptions.description:${q}) AND types.resourceTypeGeneral:(JournalArticle OR ConferencePaper OR Dissertation OR Report OR Preprint OR Text OR Book OR BookChapter) AND publicationYear:[${from.slice(0,4)} TO ${to.slice(0,4)}]`,'page[size]':size,'page[number]':c.offset/size+1,sort:'-published'});break
    case 'inspire':url=uri('https://inspirehep.net/api/literature',{q:`(title ${q} or abstract ${q}) and date >= ${from} and date <= ${to}`,size,page:c.offset/size+1,sort:'mostrecent'});break
    case 'nasa':url=uri('https://ntrs.nasa.gov/api/citations/search',{q:keyword,'page.size':size,'page.from':c.offset,'published.gte':from,'published.lte':to,sort:'published desc'});break
    case 'plos':url=uri('https://api.plos.org/search',{q:`(title:${q} OR abstract:${q}) AND publication_date:[${from}T00:00:00Z TO ${to}T23:59:59Z]`,fq:'doc_type:full',fl:'id,title_display,abstract,author_display,publication_date,journal',wt:'json',rows:size,start:c.offset,sort:'publication_date desc'});break
    case 'doaj':url=uri(`https://doaj.org/api/search/articles/${encodeURIComponent(`(bibjson.title:${q} OR bibjson.abstract:${q}) AND bibjson.year:[${from.slice(0,4)} TO ${to.slice(0,4)}]`)}`,{pageSize:size,page:c.offset/size+1});break
    case 'biorxiv':case 'medrxiv':url=`https://api.biorxiv.org/details/${source}/${from}/${to}/${c.offset}/json`;break
    case 'pubmed': {
      const j=JSON.parse(await request(input,uri('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi',{db:'pubmed',term:`${q}[Title/Abstract]`,datetype:'pdat',mindate:from,maxdate:to,sort:'pub_date',retmode:'json',retmax:size,retstart:c.offset})))
      if(j.error||!j.esearchresult)throw new Error('Invalid PubMed response')
      const ids=list(j.esearchresult.idlist);if(!ids.length)return {papers:[],received:0,total:Number(j.esearchresult.count)}
      await delay(400,input.signal)
      const xml=await request(input,uri('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi',{db:'pubmed',id:ids.join(','),retmode:'xml'}))
      return {papers:parsePubmed(xml,input.parser),received:ids.length,total:Number(j.esearchresult.count)}
    }
  }
  const j=JSON.parse(await request(input,url))
  // 成功 HTTP 中的错误对象不能冒充没有结果。
  const valid: Record<string,boolean>={crossref:Array.isArray(j.message?.items),openalex:Array.isArray(j.results),europepmc:Array.isArray(j.resultList?.result),hal:Array.isArray(j.response?.docs),datacite:Array.isArray(j.data),inspire:Array.isArray(j.hits?.hits),nasa:Array.isArray(j.results),plos:Array.isArray(j.response?.docs),doaj:Array.isArray(j.results),biorxiv:Array.isArray(j.collection),medrxiv:Array.isArray(j.collection)}
  if(!valid[source])throw new Error('Invalid source response')
  return parseSource(source,j)
}
/** 与 Web 的模式语义一致：完整短语在题名或摘要匹配，筛选先于候选上限和 Jev 费用。 */
export function matchesKeywords(paper: Pick<Paper, 'title' | 'abstract'>, keywords: string[], mode: 'all' | 'any' = 'any') {
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
  const fields = [normalize(paper.title), normalize(paper.abstract)], terms = keywords.map(normalize).filter(Boolean)
  const hit = (term: string) => fields.some(field => field.includes(term))
  return terms.length > 0 && (mode === 'all' ? terms.every(hit) : terms.some(hit))
}
async function* pages(source: SourceID,input: SearchInput,status: SourceStatus) {
  const rxiv=source==='biorxiv'||source==='medrxiv'
  const terms=rxiv?['']:input.keywords
  const days=Math.max(1,Math.floor((Date.parse(day(input.to))-Date.parse(day(input.from)))/86400000)+1)
  // 预印本 API 按时间正序返回：逐日从最近一天扫描，避免长日期范围先耗尽于旧文献。
  const states=Array.from({length:rxiv?Math.min(days,50):terms.length},(_,i)=>({offset:0,token:'',done:false,keyword:rxiv?'':terms[i],date:rxiv?new Date(Date.parse(day(input.to))-i*86400000).toISOString().slice(0,10):undefined}))
  let requests=0
  // 有界扫描避免宽泛关键词在日期粒度较粗的来源无限分页；截断必须向用户报告。
  const scanLimit=Math.max(1000,input.limit*10)
  while(states.some(s=>!s.done)&&status.received<scanLimit&&requests<50&&(!input.deadline||Date.now()<input.deadline)){
    for(let i=0;i<states.length;i++){
      const c=states[i];if(c.done)continue
      if(input.deadline&&Date.now()>=input.deadline)break
      if(requests++)await delay(minimumInterval[source],input.signal)
      if(input.deadline&&Date.now()>=input.deadline)break
      const scoped=c.date?{...input,from:`${c.date}T00:00:00Z`,to:`${c.date}T23:59:59Z`}:input
      const p=await fetchSourcePage(source,scoped,c.keyword,c);status.received+=p.received
      if(states.length===1)status.total=p.total
      const prior=c.token;c.offset+=p.received;c.token=p.next??''
      c.done=!p.received||p.total!==undefined&&c.offset>=p.total||p.next!==undefined&&p.next===prior
      const filtered=p.papers.filter(p=>inRange(p.published,input.from,input.to)&&(input.searchMode ? matchesKeywords(p,input.keywords,input.searchMode) : source!=='biorxiv'&&source!=='medrxiv'||matchesKeywords(p,input.keywords)))
      yield filtered
      if(status.received>=scanLimit||requests>=50)break
      if(rxiv&&!c.done)i--
    }
  }
  status.truncated=states.some(s=>!s.done)||rxiv&&days>states.length
}
/** 每轮从每个来源取一篇，去重后才计入总上限；剩余份额自动让给其他来源。 */
export async function searchSources(input: SearchInput) {
  const ids: SourceID[]=[...new Set<SourceID>(input.sources??['arxiv'])],statuses: SourceStatus[]=ids.map(id=>({id,received:0,processed:0,truncated:false}))
  const states=ids.map((id,i)=>({id,status:statuses[i],iterator:pages(id,input,statuses[i]),buffer:[] as Paper[],done:false}))
  const unique: Paper[]=[],keys=new Map<string,Paper>();let successful=false
  for(const s of states)if(!sourceInfo(s.id)){s.done=true;s.status.error=t('来源暂不支持', 'Source unavailable')}
  while(unique.length<input.limit&&states.some(s=>!s.done||s.buffer.length)&&(states.some(s=>s.buffer.length)||!input.deadline||Date.now()<input.deadline)){
    // 各来源内部保持顺序和限流，跨来源读取并发；候选去重和持久化回调仍串行。
    await Promise.allSettled(states.filter(s=>!s.buffer.length&&!s.done&&(!input.deadline||Date.now()<input.deadline)).map(async s=>{
      try {
        const result=await s.iterator.next();s.done=!!result.done
        if(result.value)s.buffer.push(...result.value)
        successful=true
      }catch(error){input.signal.throwIfAborted();s.done=true;if(!input.deadline||Date.now()<input.deadline)s.status.error=error instanceof Error?error.message:'Source unavailable';else s.status.truncated=true}
    }))
    input.signal.throwIfAborted()
    for(const s of states){
      input.signal.throwIfAborted();if(unique.length>=input.limit)break
      try {
        const paper=s.buffer.shift();if(!paper)continue
        s.status.processed++
        const matches=[...new Set(identities(paper).map(k=>keys.get(k)).filter((p): p is Paper=>!!p))].sort((a,b)=>unique.indexOf(a)-unique.indexOf(b))
        const existing=matches[0]
        if(existing){
          const removedIDs: string[]=[]
          for(const other of matches.slice(1)){mergePaper(existing,other);unique.splice(unique.indexOf(other),1);removedIDs.push(other.id)}
          mergePaper(existing,paper);for(const k of identities(existing))keys.set(k,existing)
          if(removedIDs.length)await input.onPage([],unique.length,removedIDs)
        } else {unique.push(paper);for(const k of identities(paper))keys.set(k,paper);await input.onPage([paper],unique.length)}
      }catch(error){input.signal.throwIfAborted();s.done=true;s.status.error=error instanceof Error?error.message:'Source unavailable'}
      finally {input.onStatus?.(statuses.map(s=>({...s})))}
    }
  }
  for(const s of states){if(!s.done||s.buffer.length)s.status.truncated=true;await s.iterator.return(undefined)}
  input.onStatus?.(statuses.map(s=>({...s})));await input.onPage([],unique.length)
  if(!successful&&states.length)throw new Error(t('所有文献源均未完成检索', 'All sources failed'))
}
