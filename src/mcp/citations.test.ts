import { describe, expect, it, vi } from 'vitest'
import { citationTools } from './citations'
import type { Context, Ref } from './types'
import { library } from './writes/fixtures.test-helper'

const call = (ctx:Context,name:string,args:unknown) => citationTools.find(tool=>tool.name===name)!.run(ctx,args)
const extract = (ctx:Context,refs:Ref[],format:string,existingKeys?:string[]) =>
  call(ctx,'export_bibliography',{refs,format,existingKeys}) as Promise<{
    text:string; citations:{ref:Ref;key:string;origin:string}[]; failures:{ref:Ref;error:string}[]
  }>

describe('local citation engine',()=>{
  it('preserves creator roles, literal author groups, ranges, delimiters and publication dates in real interchange fields',async()=>{
    const db = library(), item = await db.seed('A & B: 5% {risk} and \\input{x}')
    Object.assign(item.fields,{citationKey:'Demo2024',date:'2024-09-12',pages:'27–39',DOI:'10.5555/a',
      publicationTitle:'Synthetic Studies',volume:'9',issue:'3',url:'https://example.org/article'})
    item.creators = [
      {creatorType:'author',firstName:'Sam',lastName:'Green'},
      {creatorType:'author',name:'Trial and Evidence Group'},
      {creatorType:'editor',firstName:'Lin',lastName:'Lin'},
    ]
    const bib = await extract(db.context(),[item.ref,item.ref],'bibtex')
    expect(bib.citations).toHaveLength(1)
    expect(bib.text).toMatch(/^@article\{Demo2024,/)
    expect(bib.text).toContain('author = {Green, Sam and {Trial and Evidence Group}}')
    expect(bib.text).toContain('editor = {Lin, Lin}')
    expect(bib.text).toContain('pages = {27--39}')
    expect(bib.text).toContain('5\\% \\{risk\\}')
    expect(bib.text).not.toContain('\\input{')
    const modern = await extract(db.context(),[item.ref],'biblatex')
    expect(modern.text).toContain('journaltitle = {Synthetic Studies}')
    expect(modern.text).toContain('date = {2024-09-12}')
    const ris = await extract(db.context(),[item.ref],'ris')
    expect(ris.text).toMatch(/^TY {2}- JOUR\n/)
    expect(ris.text).toContain('SP  - 27\nEP  - 39')
    expect(ris.text.match(/^AU {2}- /gm)).toHaveLength(2)
    expect(ris.text.match(/^ED {2}- /gm)).toHaveLength(1)
    expect(ris.text).toMatch(/\nER {2}-$/)
  })

  it('respects Better BibTeX identity, fails closed on stale records and never regenerates managed keys',async()=>{
    const db = library(), paper = await db.seed('Original')
    paper.setField('citationKey','older')
    const get = vi.fn().mockReturnValue({itemID:paper.id,libraryID:1,itemKey:paper.key,citationKey:'Pinned2025'})
    Object.assign(db.host,{BetterBibTeX:{KeyManager:{get}}})
    const first = await extract(db.context(),[paper.ref],'bibtex')
    expect(first.citations[0]).toMatchObject({key:'Pinned2025',origin:'better-bibtex'})
    expect(paper.fields.citationKey).toBe('older')
    get.mockReturnValue({itemID:paper.id,libraryID:3,itemKey:paper.key,citationKey:'Hidden'})
    const stale = await extract(db.context(),[paper.ref],'bibtex')
    expect(stale.failures[0].error).toBe('KEY_UNAVAILABLE')
    expect(JSON.stringify(stale)).not.toContain('Hidden')
    get.mockReturnValue(undefined)
    paper.setField('citationKey','')
    expect((await extract(db.context(),[paper.ref],'bibtex')).failures[0].error).toBe('MISSING_BBT_KEY')
  })

  it('separates libraries, rejects both conflicting keys and suppresses repeat exports into an existing project',async()=>{
    const db=library()
    const first=await db.seed('Version 1'),other=await db.seed('Version 2',2,'journalArticle',first.key)
    const hidden=await db.seed('Private paper',3,'journalArticle',first.key)
    const draft=await extract(db.context(),[first.ref,other.ref,hidden.ref],'bibtex')
    expect(draft.citations).toHaveLength(2)
    expect(draft.citations[0].key).not.toBe(draft.citations[1].key)
    expect(draft.text).not.toContain('Private paper')
    first.setField('title','Edited title')
    const updated=await extract(db.context(),[first.ref],'bibtex')
    expect(updated.citations[0].key).toBe(draft.citations[0].key)
    const skip=await extract(db.context(),[first.ref],'bibtex',draft.citations.map(row=>row.key))
    expect(skip.text).toBe('')
    expect(skip.failures[0].error).toBe('PROJECT_KEY_EXISTS')
    first.setField('citationKey','Trial')
    other.setField('extra','Citation Key: trial')
    const conflicts=await extract(db.context(),[other.ref,first.ref],'bibtex')
    expect(conflicts.failures.map(row=>row.error)).toEqual(['DUPLICATE_KEY','DUPLICATE_KEY'])
    expect(conflicts.citations).toHaveLength(0)
    first.setField('citationKey','unsafe},\nfile = {secret')
    expect((await extract(db.context(),[first.ref],'ris')).failures[0].error).toBe('UNSAFE_KEY')
  })

  it('projects native CSL records before rendering and releases the engine even when an unrelated ID is requested',async()=>{
    const db=library(), paper=await db.seed('Trial'), secret='SENSITIVE_MARKER'
    paper.setField('url','https://test:'+secret+'@example.org/a')
    const source={id:'zotero://item/2',type:'article-journal',title:'Trial',URL:'https://example.org/?access_token='+secret,
      issued:{'date-parts':[[2025,1,12]],raw:secret},author:[{family:'Green',given:'Sam',credentials:secret}],
      archive_location:'C:/Users/'+secret,attachments:[{path:secret}],note:secret,custom:{secret},file:secret}
    const free=vi.fn()
    const getCiteProc=vi.fn(()=>({sys:{retrieveItem:()=>source},free}))
    const makeFormattedBibliographyOrCitationList=vi.fn((engine:{sys:{retrieveItem(id:number):unknown}})=>JSON.stringify(engine.sys.retrieveItem(paper.id)))
    Object.assign(db.host,{
      Utilities:{Item:{itemToCSLJSON:()=>source}},
      Styles:{init:async()=>{},get:()=>({getCiteProc})},
      Cite:{makeFormattedBibliographyOrCitationList},
    })
    const csl=await extract(db.context(),[paper.ref],'csl-json')
    expect(JSON.parse(csl.text)).toEqual([{id:csl.citations[0].key,type:source.type,title:'Trial',
      author:[{family:'Green',given:'Sam'}],issued:{'date-parts':[[2025,1,12]]}}])
    expect((await extract(db.context(),[paper.ref],'bibtex')).text).not.toContain(secret)
    const args={refs:[paper.ref],style:'apa'}
    const rendered=await call(db.context(),'format_citations',args)
    expect(rendered.text).not.toContain(secret)
    expect(getCiteProc).toHaveBeenCalledWith('en-US','text',{cache:false})
    makeFormattedBibliographyOrCitationList.mockImplementationOnce(engine=>String(engine.sys.retrieveItem(99999)))
    await expect(call(db.context(),'format_citations',args)).rejects.toMatchObject({code:'ITEM_UNAVAILABLE'})
    expect(free).toHaveBeenCalledTimes(2)
    await expect(call(db.context(),'format_citations',{...args,style:'../private'})).rejects.toMatchObject({code:'INVALID_ARGUMENTS'})
  })

  it('drops delivery when the grant is revoked between lookup and formatting',async()=>{
    const db=library(),paper=await db.seed('A'),control=new AbortController()
    const ctx=db.context('a',[1],'rev',control)
    Object.assign(db.host,{Styles:{init:async()=>control.abort()}})
    await expect(call(ctx,'format_citations',{refs:[paper.ref]})).rejects.toMatchObject({code:'CANCELLED'})
  })
})
