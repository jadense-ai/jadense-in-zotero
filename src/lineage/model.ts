export type Work = { id: string; title: string; authors: string[]; year?: number; doi?: string; openalex?: string; citedBy?: number; url?: string; oaURL?: string; pdfUrl?: string; topic?: string; branch?: string; itemID?: number; seed?: boolean }
export type Edge = { source: string; target: string; kind: 'cites' | 'cocitation' | 'coupling'; weight: number }
export type LineageGraph = { nodes: Work[]; edges: Edge[] }
export function addWork(graph: LineageGraph, work: Work, maximum = 1500) {
  const existing = graph.nodes.find(n => n.id === work.id || (work.doi && n.doi === work.doi) || (work.openalex && n.openalex === work.openalex))
  if (existing) {
    const merged = { ...existing, ...Object.fromEntries(Object.entries(work).filter(([, value]) => value !== undefined)), id: existing.id }
    if (existing.itemID) { merged.title = existing.title; merged.authors = existing.authors }
    merged.seed = existing.seed || work.seed
    Object.assign(existing, merged)
    return existing.id
  }
  if (graph.nodes.length >= maximum) return undefined
  graph.nodes.push({ ...work })
  return work.id
}
export function addEdge(graph: LineageGraph, source?: string, target?: string, kind: Edge['kind'] = 'cites', weight = 1) {
  if (!source || !target || source === target || graph.edges.some(e => e.source === source && e.target === target && e.kind === kind) || graph.edges.length >= 6000) return
  graph.edges.push({ source, target, kind, weight })
}
export function shortestChain(graph: LineageGraph, from: string, to: string) {
  const adjacent = new Map<string, string[]>()
  for (const edge of graph.edges) if (edge.kind === 'cites') {
    const a = adjacent.get(edge.source) ?? [], b = adjacent.get(edge.target) ?? []
    a.push(edge.target); b.push(edge.source)
    adjacent.set(edge.source, a); adjacent.set(edge.target, b)
  }
  const paths = new Map<string, string | undefined>([[from, undefined]]), queue = [from]
  for (const id of queue) {
    if (id === to) {
      const path: string[] = []
      for (let step: string | undefined = to; step; step = paths.get(step)) path.unshift(step)
      return path
    }
    for (const neighbor of adjacent.get(id) ?? []) if (!paths.has(neighbor)) { paths.set(neighbor, id); queue.push(neighbor) }
  }
  return []
}
export function addSimilarity(graph: LineageGraph) {
  graph.edges = graph.edges.filter(edge => edge.kind === 'cites')
  const out = new Map<string, string[]>(), incoming = new Map<string, string[]>()
  for (const { source, target } of graph.edges) {
    const targets = out.get(source) ?? [], sources = incoming.get(target) ?? []
    targets.push(target); sources.push(source); out.set(source, targets); incoming.set(target, sources)
  }
  for (const [groups, kind] of [[out, 'cocitation'], [incoming, 'coupling']] as const) {
    const pairs = new Map<string, { a: string; b: string; n: number }>()
    for (const group of groups.values()) {
      const ids = group.slice(0, 70).sort()
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j], key = JSON.stringify([a, b])
        const pair = pairs.get(key)
        if (pair) pair.n++
        else if (pairs.size < 16000) pairs.set(key, { a, b, n: 1 })
      }
    }
    for (const { a, b, n } of pairs.values()) if (n >= 2) addEdge(graph, a, b, kind, n)
  }
}
export function demoGraph(): LineageGraph {
  const graph: LineageGraph = { nodes: [], edges: [] }
  const topics = ['Optical computing', 'Laser dynamics', 'Imaging', 'Photonic materials']
  for (let i = 0; i < 120; i++) {
    const topic = topics[Math.floor(i / 30)]
    addWork(graph, { id: 'demo:' + i, title: topic + ' · ' + (i % 30 + 1), authors: ['Demo Author'], year: 1990 + i % 30, topic, citedBy: (i * 71) % 281, seed: i % 30 === 15 })
    if (i % 30) addEdge(graph, 'demo:' + i, 'demo:' + (i - 1))
    if (i % 30 > 1) addEdge(graph, 'demo:' + i, 'demo:' + (i - 2))
    if (i >= 30 && i % 30 === 12) addEdge(graph, 'demo:' + i, 'demo:' + (i - 31))
  }
  addSimilarity(graph)
  return graph
}

/** Deterministic weighted label propagation for works without provider topics; no AI or remote input. */
export function annotateBranches(graph: LineageGraph, label: string) {
  const ids=graph.nodes.map(node=>node.id).sort(), labels=new Map(ids.map(id=>[id,id]))
  const adjacent=new Map(ids.map(id=>[id,new Map<string,number>()]))
  for (const edge of graph.edges) {
    const a=adjacent.get(edge.source),b=adjacent.get(edge.target)
    if(!a||!b)continue
    const weight=edge.kind==='cites'?2:Math.min(4,edge.weight)
    a.set(edge.target,(a.get(edge.target)??0)+weight);b.set(edge.source,(b.get(edge.source)??0)+weight)
  }
  for(let round=0;round<10;round++){
    let changed=false
    for(const id of ids){
      const votes=new Map<string,number>()
      for(const [neighbor,weight] of adjacent.get(id)??[]){
        const candidate=labels.get(neighbor)!
        votes.set(candidate,(votes.get(candidate)??0)+weight)
      }
      let best=labels.get(id)!,score=votes.get(best)??0
      for(const [candidate,weight] of votes) if(weight>score||(weight===score&&candidate<best)){best=candidate;score=weight}
      if(best!==labels.get(id)){changed=true;labels.set(id,best)}
    }
    if(!changed)break
  }
  const sizes=new Map<string,number>()
  for(const branch of labels.values())sizes.set(branch,(sizes.get(branch)??0)+1)
  const major=[...sizes].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
  const names=new Map(major.map(([id],i)=>[id,label+' '+(i+1)]))
  for(const node of graph.nodes)node.branch=node.topic || names.get(labels.get(node.id)!)
}
