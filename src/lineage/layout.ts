import type { Edge, Work } from './model'

export type Point = { x: number; y: number }

export type TimelineLane = {
  key: string
  label: string
  toneIndex: number
  centerY: number
  topY: number
  bottomY: number
  count: number
}

export type TimelineLayout = {
  positions: Map<string, Point>
  lanes: TimelineLane[]
  years: Array<{ year: number; x: number }>
  hasUnknownYear: boolean
  unknownYearX: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

const MAX_TIMELINE_LANES = 12
const TIMELINE_EDGE_PAD = 4.5

/** Shared visual endpoint radius so layout packing and canvas rendering agree on exact node bounds. */
export function lineageNodeRadius(node: Pick<Work, 'citedBy' | 'seed'>, mode: 'star' | 'timeline'): number {
  const cited = Math.max(0, node.citedBy ?? 0)
  if (mode === 'timeline') {
    const base = Math.min(7.5, 2.8 + Math.log1p(cited) * 0.52)
    return node.seed ? Math.max(6.4, Math.min(8.2, base + 1.1)) : base
  }
  const base = Math.min(13.5, 3.8 + Math.log1p(cited) * 1.08)
  return node.seed ? 9.5 : base
}

/** Deterministic collision-free swimlane + beeswarm layout for the Time River view. */
export function layoutTimeline(nodes: readonly Work[], width: number, height: number): TimelineLayout {
  const positions = new Map<string, Point>()
  if (!nodes.length) {
    return { positions, lanes: [], years: [], hasUnknownYear: false, unknownYearX: 40, minX: 0, maxX: width, minY: 0, maxY: height }
  }

  // Track first-seen topic color index to stay consistent with branch pills and list dots.
  const topicColorOrder: string[] = []
  const topicColorIndex = new Map<string, number>()
  const topicCounts = new Map<string, { count: number; firstSeen: number; hasSeed: boolean }>()
  for (let i = 0; i < nodes.length; i++) {
    const rawTopic = nodes[i].topic || nodes[i].branch || ''
    if (rawTopic && !topicColorIndex.has(rawTopic)) {
      topicColorIndex.set(rawTopic, topicColorOrder.length)
      topicColorOrder.push(rawTopic)
    }
    const existing = topicCounts.get(rawTopic)
    if (existing) {
      existing.count++
      if (nodes[i].seed) existing.hasSeed = true
    } else {
      topicCounts.set(rawTopic, { count: 1, firstSeen: i, hasSeed: Boolean(nodes[i].seed) })
    }
  }

  const allTopicKeys = [...topicCounts.entries()]
  let laneKeys: string[]
  let hasOverflowLane = false
  if (allTopicKeys.length <= MAX_TIMELINE_LANES) {
    laneKeys = allTopicKeys.sort((a, b) => a[1].firstSeen - b[1].firstSeen).map(([k]) => k)
  } else {
    const top = [...allTopicKeys]
      .sort((a, b) => Number(b[1].hasSeed) - Number(a[1].hasSeed) || b[1].count - a[1].count || a[1].firstSeen - b[1].firstSeen)
      .slice(0, MAX_TIMELINE_LANES - 1)
      .sort((a, b) => a[1].firstSeen - b[1].firstSeen)
      .map(([k]) => k)
    laneKeys = [...top, '__other__']
    hasOverflowLane = true
  }
  const laneKeySet = new Set(laneKeys)
  const laneBuckets = new Map<string, Work[]>(laneKeys.map(k => [k, []]))
  for (const node of nodes) {
    const rawTopic = node.topic || node.branch || ''
    const assigned = laneKeySet.has(rawTopic) ? rawTopic : (hasOverflowLane ? '__other__' : laneKeys[0])
    laneBuckets.get(assigned)!.push(node)
  }

  // Year axis geometry with generous minimum step so consecutive years stay distinct.
  const yearSet = new Set<number>()
  let hasUnknownYear = false
  for (const node of nodes) {
    if (typeof node.year === 'number' && Number.isFinite(node.year)) yearSet.add(node.year)
    else hasUnknownYear = true
  }
  const sortedYears = [...yearSet].sort((a, b) => a - b)
  const lo = sortedYears[0] ?? 0
  const hi = sortedYears[sortedYears.length - 1] ?? lo
  const yearSpan = Math.max(1, hi - lo)
  const unknownYearX = 42
  const leftMargin = hasUnknownYear ? 116 : 56
  const rightMargin = 48
  const basePlotWidth = Math.max(260, width - leftMargin - rightMargin)

  let maxCellDensity = 1
  for (const laneNodes of laneBuckets.values()) {
    const perYear = new Map<number, number>()
    for (const n of laneNodes) {
      const yKey = n.year ?? -1
      const next = (perYear.get(yKey) ?? 0) + 1
      perYear.set(yKey, next)
      if (next > maxCellDensity) maxCellDensity = next
    }
  }
  const minYearStep = sortedYears.length <= 1
    ? basePlotWidth
    : yearSpan <= 45
      ? (maxCellDensity >= 8 ? 34 : 28)
      : Math.max(18, 1400 / yearSpan)
  const yearStep = sortedYears.length <= 1 ? 0 : Math.max(minYearStep, basePlotWidth / yearSpan)
  const yearX = (year: number) => sortedYears.length <= 1
    ? Math.max(leftMargin + 36, width / 2)
    : leftMargin + (year - lo) * yearStep

  const years = sortedYears.map(year => ({ year, x: yearX(year) }))

  // Collision-free per-lane beeswarm packing.
  type PlacedNode = { id: string; x: number; dy: number; r: number }
  const laneResults: Array<{
    key: string
    label: string
    toneIndex: number
    placed: PlacedNode[]
    topExtent: number
    bottomExtent: number
  }> = []

  const labelHeadroom = 20
  const minLaneHalf = 16
  const maxSubJitter = sortedYears.length > 1 ? Math.min(yearStep * 0.28, 11) : 10

  for (let laneIdx = 0; laneIdx < laneKeys.length; laneIdx++) {
    const key = laneKeys[laneIdx]
    const laneNodes = laneBuckets.get(key)!
    if (!laneNodes.length) continue

    const byYear = new Map<number, Work[]>()
    for (const node of laneNodes) {
      const yKey = typeof node.year === 'number' && Number.isFinite(node.year) ? node.year : -Infinity
      const bucket = byYear.get(yKey)
      if (bucket) bucket.push(node)
      else byYear.set(yKey, [node])
    }
    const orderedYearKeys = [...byYear.keys()].sort((a, b) => a - b)

    const placed: PlacedNode[] = []
    let activeStart = 0
    let aboveCount = 0
    let belowCount = 0
    let minExtent = 0
    let maxExtent = 0

    for (const yKey of orderedYearKeys) {
      const bucket = byYear.get(yKey)!
      bucket.sort((a, b) =>
        Number(Boolean(b.seed)) - Number(Boolean(a.seed))
        || (b.citedBy ?? 0) - (a.citedBy ?? 0)
        || a.id.localeCompare(b.id),
      )
      const baseX = Number.isFinite(yKey) ? yearX(yKey) : unknownYearX
      const useSubCols = Number.isFinite(yKey) && bucket.length > 4 && maxSubJitter >= 4

      // Keep active neighborhood tight since years arrive left-to-right.
      const windowLeft = baseX - maxSubJitter - 24
      while (activeStart < placed.length && placed[activeStart].x < windowLeft) activeStart++

      for (let i = 0; i < bucket.length; i++) {
        const node = bucket[i]
        const r = lineageNodeRadius(node, 'timeline') + (node.seed ? 2.5 : 0)
        const subOffset = useSubCols
          ? (i % 3 === 0 ? 0 : i % 3 === 1 ? -maxSubJitter : maxSubJitter)
          : 0
        const x = baseX + subOffset

        const forbidden: Array<[number, number]> = []
        for (let j = activeStart; j < placed.length; j++) {
          const other = placed[j]
          const minDist = r + other.r + TIMELINE_EDGE_PAD
          const dxDist = x - other.x
          if (Math.abs(dxDist) >= minDist) continue
          const halfSpan = Math.sqrt(Math.max(0, minDist * minDist - dxDist * dxDist))
          forbidden.push([other.dy - halfSpan, other.dy + halfSpan])
        }

        let chosenDy = 0
        if (forbidden.length) {
          const candidates: number[] = [0]
          for (const [loF, hiF] of forbidden) {
            candidates.push(loF - 0.05, hiF + 0.05)
          }
          const preferSign = aboveCount <= belowCount ? -1 : 1
          let bestAbs = Infinity
          let bestSignPenalty = 2
          for (const cand of candidates) {
            let blocked = false
            for (const [loF, hiF] of forbidden) {
              if (cand > loF && cand < hiF) { blocked = true; break }
            }
            if (blocked) continue
            const abs = Math.abs(cand)
            const signPenalty = cand === 0 ? 0 : (Math.sign(cand) === preferSign ? 0 : 1)
            if (abs < bestAbs - 0.01 || (Math.abs(abs - bestAbs) <= 0.01 && signPenalty < bestSignPenalty)) {
              bestAbs = abs
              bestSignPenalty = signPenalty
              chosenDy = cand
            }
          }
        }

        if (chosenDy < -0.5) aboveCount++
        else if (chosenDy > 0.5) belowCount++
        if (chosenDy - r < minExtent) minExtent = chosenDy - r
        if (chosenDy + r > maxExtent) maxExtent = chosenDy + r
        placed.push({ id: node.id, x, dy: chosenDy, r })
      }
    }

    const toneIndex = key === '__other__'
      ? laneIdx % 4
      : (topicColorIndex.get(key) ?? laneIdx) % 4
    laneResults.push({
      key,
      label: key === '__other__' ? '' : key,
      toneIndex,
      placed,
      topExtent: Math.max(minLaneHalf, -minExtent) + labelHeadroom,
      bottomExtent: Math.max(minLaneHalf, maxExtent),
    })
  }

  // Stack lanes proportionally so dense topics get genuine room while sparse topics stay compact.
  const topAxisPad = 36
  const bottomPad = 24
  const baseLaneGap = 18
  const naturalLanesHeight = laneResults.reduce((acc, lane) => acc + lane.topExtent + lane.bottomExtent, 0)
    + baseLaneGap * Math.max(0, laneResults.length - 1)
  const availableHeight = Math.max(120, height - topAxisPad - bottomPad)
  const spare = Math.max(0, availableHeight - naturalLanesHeight)
  const extraGap = laneResults.length > 1 ? Math.min(34, spare / (laneResults.length - 1) * 0.55) : 0
  const usedHeight = naturalLanesHeight + extraGap * Math.max(0, laneResults.length - 1)
  const topOffset = topAxisPad + Math.max(0, (availableHeight - usedHeight) * 0.25)

  const lanes: TimelineLane[] = []
  let cursorY = topOffset
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const lane of laneResults) {
    const topY = cursorY
    const centerY = topY + lane.topExtent
    const bottomY = centerY + lane.bottomExtent
    lanes.push({
      key: lane.key,
      label: lane.label,
      toneIndex: lane.toneIndex,
      centerY,
      topY,
      bottomY,
      count: lane.placed.length,
    })
    for (const item of lane.placed) {
      const y = centerY + item.dy
      positions.set(item.id, { x: item.x, y })
      if (item.x - item.r < minX) minX = item.x - item.r
      if (item.x + item.r > maxX) maxX = item.x + item.r
      if (y - item.r < minY) minY = y - item.r
      if (y + item.r > maxY) maxY = y + item.r
    }
    cursorY = bottomY + baseLaneGap + extraGap
  }

  if (!Number.isFinite(minX)) { minX = 0; maxX = width; minY = 0; maxY = height }
  return { positions, lanes, years, hasUnknownYear, unknownYearX, minX, maxX, minY, maxY }
}

/** Synchronous bounded layout; the host caches coordinates independently of camera movement. */
export function layoutLineage(nodes: readonly Work[], edges: readonly Edge[], mode: 'star' | 'timeline', width: number, height: number, pinned: ReadonlyMap<string, Point> = new Map()) {
  if (mode === 'timeline') {
    return layoutTimeline(nodes, width, height).positions
  }
  const result = new Map<string, Point>()
  const topics = [...new Set(nodes.map(n => n.topic || n.branch || ''))].slice(0, 12)
  const spread = Math.max(40, Math.min(width, height) * .33)
  const seeds = nodes.filter(node => node.seed), seedOrder = new Map(seeds.map((node, i) => [node.id, i]))
  nodes.forEach((n, i) => {
    const lane = Math.max(0, topics.indexOf(n.topic || n.branch || '')), a = lane * Math.PI * 2 / Math.max(1, topics.length), r = Math.sqrt((i + 1) / Math.max(1, nodes.length))
    const index = seedOrder.get(n.id)
    if (index !== undefined) {
      const theta = index * Math.PI * 2 / Math.max(1, seeds.length), radius = seeds.length === 1 ? 0 : Math.min(spread * .3, 15 + seeds.length * 2)
      result.set(n.id, { x: width / 2 + Math.cos(theta) * radius, y: height / 2 + Math.sin(theta) * radius })
    } else result.set(n.id, { x: width / 2 + Math.cos(i * 2.39996) * spread * r + Math.cos(a) * spread * .25, y: height / 2 + Math.sin(i * 2.39996) * spread * r + Math.sin(a) * spread * .25 })
  })
  const citations = edges.filter(e => e.kind === 'cites')
  for (let iter = 0; iter < (nodes.length <= 220 ? 30 : 4); iter++) {
    for (const e of citations) {
      const a = result.get(e.source), b = result.get(e.target)
      if (!a || !b) continue
      const x = b.x - a.x, y = b.y - a.y, scale = .035 * (1 - 48 / Math.max(10, Math.hypot(x, y)))
      a.x += x * scale; a.y += y * scale; b.x -= x * scale; b.y -= y * scale
    }
    if (nodes.length <= 220) for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = result.get(nodes[i].id)!, b = result.get(nodes[j].id)!
      const x = a.x - b.x, y = a.y - b.y, distance = Math.max(4, Math.hypot(x, y))
      const repulsion = Math.min(1.4, 80 / (distance * distance))
      a.x += x * repulsion; a.y += y * repulsion; b.x -= x * repulsion; b.y -= y * repulsion
    }
    for (const node of seeds) {
      const point = result.get(node.id)!
      point.x += (width / 2 - point.x) * .09; point.y += (height / 2 - point.y) * .09
    }
  }
  for (const [id, position] of pinned) if (result.has(id)) result.set(id, { ...position })
  return result
}
