import { expect, it } from 'vitest'
import { layoutLineage, layoutTimeline, lineageNodeRadius } from './layout'
import { annotateBranches, demoGraph, type LineageGraph } from './model'

it('lays out the same input deterministically, honors pins and orders a timeline by year', () => {
  const { nodes, edges } = demoGraph()
  const pins = new Map([[nodes[0].id, { x: 72, y: 45 }]])
  const star = layoutLineage(nodes, edges, 'star', 1000, 700, pins)
  expect(star).toEqual(layoutLineage(nodes, edges, 'star', 1000, 700, pins))
  expect(star.get(nodes[0].id)).toEqual({ x: 72, y: 45 })
  const timeline = layoutLineage(nodes, edges, 'timeline', 1000, 700)
  expect(timeline.get(nodes[0].id)!.x).toBeLessThan(timeline.get(nodes[10].id)!.x)
  expect(timeline.get(nodes[0].id)!.y).not.toBe(timeline.get(nodes[30].id)!.y)
})

it('packs dense same-topic same-year works in the timeline without endpoint overlap and preserves year order', () => {
  const denseNodes = Array.from({ length: 36 }, (_, i) => ({
    id: `dense:${i}`,
    title: `Dense Paper ${i}`,
    authors: ['Author'],
    year: 2006 + (i % 3), // 12 papers per year in the exact same topic
    topic: 'Optical Frequency Combs',
    citedBy: (i * 97) % 500,
    seed: i === 0,
  }))
  const layout = layoutTimeline(denseNodes, 960, 560)
  expect(layout.lanes).toHaveLength(1)
  for (let i = 0; i < denseNodes.length; i++) {
    const a = denseNodes[i], pa = layout.positions.get(a.id)!, ra = lineageNodeRadius(a, 'timeline')
    for (let j = i + 1; j < denseNodes.length; j++) {
      const b = denseNodes[j], pb = layout.positions.get(b.id)!, rb = lineageNodeRadius(b, 'timeline')
      const dist = Math.hypot(pa.x - pb.x, pa.y - pb.y)
      expect(dist).toBeGreaterThanOrEqual(ra + rb + 3.5)
      if (a.year! < b.year!) expect(pa.x).toBeLessThan(pb.x)
    }
  }
  // Compact endpoints stay well under legacy 22px blobs
  expect(lineageNodeRadius({ citedBy: 5000, seed: false }, 'timeline')).toBeLessThanOrEqual(8)
})

it('routes overflow topics beyond 12 lanes into a final lane instead of crowding lane 0', () => {
  const nodes = Array.from({ length: 16 }, (_, i) => ({
    id: `t:${i}`,
    title: `Topic ${i}`,
    authors: [],
    year: 2020,
    topic: `Topic ${i}`,
    citedBy: 10,
  }))
  const layout = layoutTimeline(nodes, 900, 600)
  expect(layout.lanes.length).toBe(12)
  expect(layout.lanes[0].count).toBe(1)
  expect(layout.lanes[layout.lanes.length - 1].count).toBe(5)
})
it('forms deterministic citation branches without overwriting provider topics',()=>{
  const graph: LineageGraph={nodes:Array.from({length:8},(_,i)=>({id:String(i),title:String(i),authors:[],topic:i===7?'Known topic':undefined})),edges:[]}
  for(const [a,b] of [[0,1],[1,2],[2,0],[3,4],[4,5],[5,3]])graph.edges.push({source:String(a),target:String(b),kind:'cites',weight:1})
  annotateBranches(graph,'Branch')
  expect(graph.nodes.map(n=>n.branch)).toEqual(['Branch 1','Branch 1','Branch 1','Branch 2','Branch 2','Branch 2',undefined,'Known topic'])
  const reversed={nodes:[...graph.nodes].reverse(),edges:[...graph.edges].reverse()}
  annotateBranches(reversed,'Branch')
  expect(reversed.nodes.map(n=>n.branch).reverse()).toEqual(graph.nodes.map(n=>n.branch))
})
it('produces finite geometry for 1500 synthetic works and 6000 citation edges',()=>{
  const graph:LineageGraph={nodes:Array.from({length:1500},(_,i)=>({id:String(i),title:'Synthetic '+i,authors:[],year:1950+i%70,seed:i<8})),edges:[]}
  for(let i=0;i<1500;i++)for(let j=1;j<=4;j++)graph.edges.push({source:String(i),target:String((i+j)%1500),kind:'cites',weight:1})
  annotateBranches(graph,'Branch')
  for(const mode of ['star','timeline'] as const){
    const pos=layoutLineage(graph.nodes,graph.edges,mode,1280,820)
    expect(pos.size).toBe(1500)
    expect([...pos.values()].every(({x,y})=>Number.isFinite(x)&&Number.isFinite(y))).toBe(true)
  }
})
