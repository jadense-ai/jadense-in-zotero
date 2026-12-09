import { expect, it, vi } from 'vitest'
import type { DocumentStore } from './document-store'
import { localLineage } from './lineage-local'
import type { ZoteroLike } from './runtime'

it('resolves Reader attachments to parent seeds and reads only an existing references result', async () => {
  const paper = {id:1,libraryID:7,isRegularItem:()=>true,getAttachments:()=>[2],getField:(name:string)=>({title:'Seed',DOI:'10.5555/seed',date:'2024'}[name] ?? '')}
  const attachment = {id:2,parentItemID:1}
  const earlier = {id:3,libraryID:7,isRegularItem:()=>true,getField:(name:string)=>({title:'Earlier',DOI:'10.5555/earlier',date:'2016'}[name] ?? '')}
  const host = {Items:{get:vi.fn((id:number)=>[undefined,paper,attachment,earlier][id]), getAll:vi.fn(()=>[paper,attachment,earlier])}} as unknown as ZoteroLike
  const store = {list:vi.fn(async()=>[
    {id:'old',kind:'references',status:'complete',createdAt:'2020-01-01',source:{itemID:2}},
    {id:'current',kind:'references',status:'complete',createdAt:'2024-01-01',source:{itemID:2}},
  ]), references:vi.fn(async()=>[{id:'r1',fields:{title:'Earlier (metadata)',authors:[],year:'2016',doi:'https://doi.org/10.5555/earlier'}}])}
  const graph = await localLineage(host,[2],new AbortController().signal,store as unknown as DocumentStore)
  expect(store.references.mock.calls).toEqual([['current']])
  expect(graph.nodes.map(item=>[item.itemID,item.title,item.seed ?? false])).toEqual([[1,'Seed',true],[3,'Earlier',false]])
  expect(graph.edges).toEqual([{source:'zotero:1',target:'zotero:3',kind:'cites',weight:1}])
})
