import { expect, it } from 'vitest'
import { addEdge, addSimilarity, addWork, demoGraph, shortestChain, type LineageGraph } from './model'

it('merges a DOI without replacing the library identity, title, or author', () => {
  const graph: LineageGraph = {nodes:[],edges:[]}
  expect(addWork(graph,{id:'zotero:1',title:'Local title',authors:['A'],doi:'10.1/a',itemID:1,seed:true})).toBe('zotero:1')
  expect(addWork(graph,{id:'openalex:W1',title:'Other title',authors:[],doi:'10.1/a',openalex:'W1',citedBy:12})).toBe('zotero:1')
  expect(graph.nodes).toEqual([{id:'zotero:1',title:'Local title',authors:['A'],doi:'10.1/a',itemID:1,seed:true,openalex:'W1',citedBy:12}])
  expect(addWork(graph,{id:'too-many',title:'Extra',authors:[]},1)).toBeUndefined()
})
it('computes weighted co-citation and coupling without using similarity in citation chains', () => {
  const graph: LineageGraph = {nodes:[],edges:[]}
  for (const [a,b] of [['a','c'],['a','d'],['b','c'],['b','d']]) addEdge(graph,a,b)
  addEdge(graph,'a','c'); addEdge(graph,'a','a')
  addSimilarity(graph)
  expect(graph.edges.filter(e=>e.kind!=='cites')).toEqual([{source:'c',target:'d',weight:2,kind:'cocitation'},{source:'a',target:'b',weight:2,kind:'coupling'}])
  expect(shortestChain(graph,'a','b')).toEqual(['a','c','b'])
  expect(shortestChain(graph,'a','disconnected')).toEqual([])
})
it('keeps the synthetic demo deterministic, branched and entirely local', () => {
  const graph = demoGraph()
  expect(graph).toEqual(demoGraph())
  expect(graph.nodes).toHaveLength(120)
  expect(new Set(graph.nodes.map(n=>n.topic)).size).toBe(4)
  expect(graph.nodes.every(n=>n.id.startsWith('demo:')&&!n.doi&&!n.itemID)).toBe(true)
  expect(shortestChain(graph,'demo:15','demo:45').length).toBeGreaterThan(2)
})
