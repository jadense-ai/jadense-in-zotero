/** 多源回归：异构字段、匿名请求、局部失败、精确合并、日期精度和安全 PDF 获取。 */
import {afterEach,describe,expect,it,vi} from 'vitest'
import {defaultProfile,normalizeProfile,type Paper} from './model'
import {parseSource,fetchSourcePage,searchSources,inRange,type SearchInput} from './source-search'
import {sources,defaultSources,type SourceID} from './sources'
import {identities,mergePaper,normalizePaper,publicURL} from './papers'
import {fetchPDF} from './download'
import {filterSources} from './source-picker'
import {demoPapers} from './demo'
const doi='10.1234/example',title='Machine learning for biology',date='2026-09-20'
const fixtures: Partial<Record<SourceID,unknown>>={
  crossref:{message:{'total-results':1,items:[{DOI:doi,title:[title],author:[{given:'A',family:'B'}],published:{'date-parts':[[2026,9,20]]},URL:`https://doi.org/${doi}`,type:'journal-article',link:[{URL:'https://publisher.example/paywall.pdf','content-type':'application/pdf'}],future:true}]}},
  openalex:{meta:{count:1,next_cursor:'next'},results:[{id:'https://openalex.org/W1',display_name:title,doi:`https://doi.org/${doi}`,publication_date:date,type:'article',abstract_inverted_index:{Machine:[0],learning:[1]},open_access:{is_oa:true},locations:[{is_oa:true,pdf_url:'https://repository.example/a.pdf'}]}]},
  europepmc:{hitCount:1,nextCursorMark:'next',resultList:{result:[{id:'123',source:'MED',pmid:'123',title,firstPublicationDate:date,authorList:{author:[{fullName:'A B'}]},isOpenAccess:'N',fullTextUrlList:{fullTextUrl:[{availabilityCode:'S',documentStyle:'pdf',url:'https://publisher.example/subscription.pdf'}]}}]}},
  hal:{response:{numFound:1,docs:[{halId_s:'hal-123',title_s:[title],abstract_s:['abstract'],authFullName_s:['A B'],producedDate_s:'2026',docType_s:'THESE',uri_s:'https://hal.science/hal-123'}]}},
  datacite:{meta:{total:1},data:[{id:doi,attributes:{doi,titles:[{title}],types:{resourceTypeGeneral:'Report'},publicationYear:2026,dates:[{date,dateType:'Issued'}],url:`https://doi.org/${doi}`}}]},
  inspire:{hits:{total:1,hits:[{id:'123',metadata:{titles:[{title}],authors:[{full_name:'B, A'}],arxiv_eprints:[{value:'2609.12345'}],document_type:['article'],preprint_date:date}}]}},
  nasa:{stats:{total:1},results:[{id:123,title,abstract:'abstract',stiType:'TECHNICAL_REPORT',publications:[{publicationDate:date}],downloads:[{mimetype:'application/pdf',links:{pdf:'/api/citations/123/downloads/a.pdf'}}]}]},
  plos:{response:{numFound:1,docs:[{id:'10.1371/journal.pone.123',title_display:title,publication_date:date,abstract:['abstract']}]}},
  doaj:{total:1,results:[{id:'123',bibjson:{title,year:'2026',month:'September',link:[{type:'fulltext',content_type:'HTML',url:'https://journal.example/article'}]}}]},
  biorxiv:{messages:[{total:1,status:'ok'}],collection:[{doi,title,date,version:'2',authors:'A B; C D'}]},
  medrxiv:{messages:[{total:1,status:'ok'}],collection:[{doi,title,date,version:'1',authors:'A B; C D'}]},
}
const input=(overrides: Partial<SearchInput>={}):SearchInput=>({keywords:['machine learning'],sources:['crossref'],from:'2026-09-01T00:00:00Z',to:'2026-09-27T23:59:59Z',limit:10,signal:new AbortController().signal,fetcher:vi.fn(async()=>new Response(JSON.stringify(fixtures.crossref))),parser:{} as DOMParser,onPage:vi.fn(async()=>{}),...overrides})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('source catalog and legacy records',()=>{
  it('reports the scan deadline as truncation and preserves already discovered papers', async()=>{
    let now=1000
    vi.spyOn(Date,'now').mockImplementation(()=>now)
    const status=vi.fn(), rows:Paper[]=[]
    await searchSources(input({deadline:2000,onStatus:status,onPage:async papers=>{rows.push(...papers);now=2001},fetcher:vi.fn(async()=>Response.json({message:{...((fixtures.crossref as {message:object}).message),'total-results':100}}))}))
    expect(rows).toHaveLength(1)
    expect(status).toHaveBeenLastCalledWith([expect.objectContaining({truncated:true,processed:1})])
  })
  it('prioritizes relevant Crossref matches and uses keyless basic OpenAlex paging',async()=>{
    const options=input({fetcher:vi.fn(async url=>{
      const target=new URL(String(url))
      if(target.hostname==='api.crossref.org')expect(target.searchParams.get('sort')).toBe('relevance')
      else {expect(target.searchParams.has('cursor')).toBe(false);expect(target.searchParams.get('page')).toBe('2')}
      return Response.json(target.hostname==='api.crossref.org'?fixtures.crossref:fixtures.openalex)
    })})
    for(const source of ['crossref','openalex'] as const)await fetchSourcePage(source,options,'machine learning',{offset:25,token:'prior',done:false})
  })
  it('starts independent sources together and serializes result callbacks',async()=>{
    let release!:()=>void;const started:string[]=[]
    const options=input({sources:['crossref','openalex'],fetcher:vi.fn(async url=>{
      const host=new URL(String(url)).hostname;started.push(host)
      if(host==='api.crossref.org')await new Promise<void>(resolve=>{release=resolve})
      return Response.json(host==='api.crossref.org'?fixtures.crossref:fixtures.openalex)
    })})
    let writing=false
    options.onPage=async()=>{expect(writing).toBe(false);writing=true;await Promise.resolve();writing=false}
    const searching=searchSources(options);await Promise.resolve();const before=[...started];release();await searching
    expect(before).toEqual(['api.crossref.org','api.openalex.org'])
  })
  it('applies all-keyword matching before the candidate limit',async()=>{
    const base=fixtures.crossref as {message:{items:Record<string,unknown>[]}},first={...base.message.items[0],DOI:'10.1234/first',title:['Machine learning'],abstract:''},second=base.message.items[0]
    const options=input({searchMode:'all',keywords:['machine learning','biology'],limit:1,fetcher:vi.fn(async()=>new Response(JSON.stringify({message:{'total-results':2,items:[first,second]}})))})
    await searchSources(options)
    const papers=vi.mocked(options.onPage).mock.calls.flatMap(call=>call[0]);expect(papers).toHaveLength(1);expect(papers[0].doi).toBe(doi)
  })
  it('defaults new profiles to four sources and restores legacy profiles to arXiv',()=>{expect(sources).toHaveLength(13);expect(defaultSources).toHaveLength(4);expect(defaultProfile().sources).toEqual(defaultSources);expect(normalizeProfile({keywords:['test']} ).sources).toEqual(['arxiv']);expect(normalizeProfile({sources:[]} ).sources).toEqual([])})
  it('normalizes old history without losing new optional source data',()=>{const old=normalizePaper(demoPapers[0]);expect(old.origins?.[0].source).toBe('arxiv');expect(old.oa).toBe('open');const modern=parseSource('hal',fixtures.hal).papers[0];expect(normalizePaper({...modern,future:true} as Paper)).toMatchObject({itemType:'thesis',datePrecision:'year',origins:modern.origins})})
  it('searches a hundred sources by name and fields without hiding selections',()=>{const catalog=Array.from({length:100},(_,i)=>({...sources[i%13],name:`Source ${i}`}));expect(filterSources(catalog,'Source 99')).toHaveLength(1);expect(filterSources(catalog,'医学').length).toBeGreaterThan(1);expect(filterSources(catalog,'')).toHaveLength(100)})
})
describe('adapter normalization',()=>{
  it.each(Object.keys(fixtures) as SourceID[])('%s tolerates additive and missing optional fields',source=>{const result=parseSource(source,fixtures[source]);expect(result.papers).toHaveLength(1);expect(result.papers[0].title).toBe(title);expect(result.papers[0].origins?.[0].source).toBe(source);expect(result.papers[0].authors).toBeInstanceOf(Array);expect(result.received).toBe(1)})
  it('does not treat Crossref TDM or subscription links as free PDFs',()=>{expect(parseSource('crossref',fixtures.crossref).papers[0].pdf).toBe('');expect(parseSource('europepmc',fixtures.europepmc).papers[0].pdf).toBe('')})
  it('does not invent PDFs for DOAJ HTML or unknown DataCite records',()=>{expect(parseSource('doaj',fixtures.doaj).papers[0]).toMatchObject({oa:'open',pdf:'',published:'2026-09'});expect(parseSource('datacite',fixtures.datacite).papers[0]).toMatchObject({oa:'unknown',pdf:'',itemType:'report'})})
  it('excludes software and datasets from OpenAlex document candidates',()=>{expect(parseSource('openalex',{results:[{id:'W2',display_name:title,type:'software'}]}).papers).toHaveLength(0)})
  it('reconstructs abstracts and recognizes explicit arXiv identities',()=>{expect(parseSource('openalex',fixtures.openalex).papers[0].abstract).toBe('Machine learning');expect(identities(parseSource('inspire',fixtures.inspire).papers[0])).toContain('arxiv:2609.12345')})
  it('maps PLOS DOI journal codes to real download paths',()=>{expect(parseSource('plos',fixtures.plos).papers[0].pdf).toContain('/plosone/article/file?')})
  it('preserves year/month precision without discarding intersecting dates',()=>{expect(inRange('2026','2026-09-01','2026-09-02')).toBe(true);expect(inRange('2026-08','2026-09-01','2026-09-02')).toBe(false);expect(inRange('2026-09-20','2026-09-20T18:00:00Z','2026-09-21')).toBe(true)})
  it('merges exact DOI copies, preserving origins and open locations',()=>{const a=parseSource('crossref',fixtures.crossref).papers[0],b=parseSource('openalex',fixtures.openalex).papers[0];mergePaper(a,b);expect(a.origins).toHaveLength(2);expect(a.pdf).toBe('https://repository.example/a.pdf');expect(a.oa).toBe('open')})
  it.each(['file:///secret','http://publisher.example/a.pdf','https://localhost/a','https://127.0.0.1/a','https://192.168.1.1/a','https://user:pass@publisher.example/a','https://[::1]/a'])('contains unsafe external address %s',url=>expect(publicURL(url)).toBe(''))
})
describe('anonymous requests and dispatch',()=>{
  it('uses offset pagination for Crossref relevance sorting',async()=>{const i=input();await fetchSourcePage('crossref',i,'test',{offset:25,token:'',done:false});const [url,options]=vi.mocked(i.fetcher).mock.calls[0];expect(String(url)).toContain('offset=25');expect(String(url)).not.toContain('cursor');expect(options).toMatchObject({credentials:'omit',redirect:'error'});expect(options?.headers).toBeUndefined()})
  it('uses basic pages for OpenAlex and retains publication filters',async()=>{const i=input({fetcher:vi.fn(async()=>new Response(JSON.stringify(fixtures.openalex)))});await fetchSourcePage('openalex',i,'test',{offset:25,token:'next',done:false});expect(String(vi.mocked(i.fetcher).mock.calls[0][0])).toContain('page=2');expect(String(vi.mocked(i.fetcher).mock.calls[0][0])).toContain('from_publication_date')})
  it.each([429,503])('contains HTTP %s to the failed source',async status=>{const onStatus=vi.fn(),i=input({sources:['crossref','openalex'],onStatus,fetcher:vi.fn(async url=>String(url).includes('crossref')?new Response('',{status}):new Response(JSON.stringify(fixtures.openalex)))});await searchSources(i);expect(i.onPage).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({title})]),1);expect(onStatus.mock.calls.at(-1)?.[0][0].error).toBe(`HTTP ${status}`)})
  it('distinguishes total failure from a valid empty search',async()=>{await expect(searchSources(input({fetcher:vi.fn(async()=>new Response('<html>'))}))).rejects.toThrow('所有文献源均未完成检索');await expect(searchSources(input({fetcher:vi.fn(async()=>new Response(JSON.stringify({message:{items:[],'total-results':0}})))}))).resolves.toBeUndefined()})
  it('only queries selected sources and deduplicates within the global limit',async()=>{const out:Paper[]=[],fetcher=vi.fn(async url=>new Response(JSON.stringify(String(url).includes('crossref')?fixtures.crossref:fixtures.openalex))),i=input({sources:['crossref','openalex'],fetcher,onPage:async papers=>{out.push(...papers)}});await searchSources(i);expect(fetcher).toHaveBeenCalledTimes(2);expect(out).toHaveLength(1);expect(out[0].origins).toHaveLength(2)})
  it('gives each source a turn before consuming another paper from the first',async()=>{const out:Paper[]=[],many={message:{items:[1,2,3].map(n=>({DOI:`10.1234/${n}`,title:[`Crossref ${n}`],published:{'date-parts':[[2026,9,20]]}})),'total-results':3}},i=input({sources:['crossref','openalex'],limit:2,fetcher:vi.fn(async url=>new Response(JSON.stringify(String(url).includes('crossref')?many:fixtures.openalex))),onPage:async p=>{out.push(...p)}});await searchSources(i);expect(out.map(p=>p.origins?.[0].source)).toEqual(['crossref','openalex'])})
  it('reconciles two previously separate candidates when a later source bridges their identifiers',async()=>{
    let out:Paper[]=[]
    const alex=structuredClone(fixtures.openalex) as {results: Array<Record<string,unknown>>};alex.results[0].ids={pmid:'https://pubmed.ncbi.nlm.nih.gov/123/'}
    const i=input({sources:['crossref','europepmc','openalex'],fetcher:vi.fn(async url=>new Response(JSON.stringify(String(url).includes('crossref')?fixtures.crossref:String(url).includes('europepmc')?fixtures.europepmc:alex))),onPage:async(papers,_total,removed)=>{out=out.filter(p=>!removed?.includes(p.id));out.push(...papers)}})
    await searchSources(i);expect(out).toHaveLength(1);expect(out[0].origins).toHaveLength(3)
  })
  it('does not merge merely similar titles without shared identifiers',async()=>{const out:Paper[]=[],i=input({sources:['crossref','doaj'],fetcher:vi.fn(async url=>new Response(JSON.stringify(String(url).includes('crossref')?fixtures.crossref:fixtures.doaj))),onPage:async p=>{out.push(...p)}});await searchSources(i);expect(out).toHaveLength(2)})
  it('cancels before making another source request',async()=>{const ctrl=new AbortController();ctrl.abort();const i=input({signal:ctrl.signal});await expect(searchSources(i)).rejects.toThrow();expect(i.fetcher).not.toHaveBeenCalled()})
})
describe('PDF content integrity',()=>{
  it('rejects an HTML login response even with PDF content type',async()=>{await expect(fetchPDF('https://publisher.example/a.pdf',vi.fn(async()=>new Response('<html>Log in</html>',{headers:{'Content-Type':'application/pdf'}})))).rejects.toThrow('Not a PDF')})
  it('validates redirect destinations before another request',async()=>{const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}}));await expect(fetchPDF('https://publisher.example/a.pdf',fetcher)).rejects.toThrow('Unsafe PDF');expect(fetcher).toHaveBeenCalledTimes(1)})
  it('accepts a PDF signature even when a repository uses octet-stream',async()=>{const bytes=await fetchPDF('https://publisher.example/a.pdf',vi.fn(async()=>new Response('%PDF-1.7\nfixture')));expect(new TextDecoder().decode(bytes)).toContain('%PDF-1.7')})
})
