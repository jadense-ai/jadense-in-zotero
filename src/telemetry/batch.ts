/** 有界内存遥测聚合队列：按维度合并计数，避免细粒度行为轨迹与内存无限增长。 */
import {
  sanitizeTelemetryEvent,
  TELEMETRY_MAX_COUNT,
  TELEMETRY_MAX_EVENTS_PER_BATCH,
  type TelemetryEvent,
} from './schema'

function eventKey(event: TelemetryEvent): string {
  if (event.type === 'heartbeat') return `heartbeat:${event.day}`
  if (event.type === 'feature_usage') {
    return `feature:${event.feature}:${event.outcome}:${event.mode ?? ''}:${event.durationBucket ?? ''}`
  }
  return `error:${event.feature}:${event.stage}:${event.errorCode}:${event.httpStatus ?? ''}:${event.durationBucket ?? ''}`
}

function mergeEvents(existing: TelemetryEvent, incoming: TelemetryEvent): TelemetryEvent {
  if (existing.type === 'heartbeat' && incoming.type === 'heartbeat') {
    return existing
  }
  if (existing.type === 'feature_usage' && incoming.type === 'feature_usage') {
    return {
      ...existing,
      at: incoming.at,
      count: Math.min(TELEMETRY_MAX_COUNT, existing.count + incoming.count),
    }
  }
  if (existing.type === 'error_summary' && incoming.type === 'error_summary') {
    return {
      ...existing,
      at: incoming.at,
      count: Math.min(TELEMETRY_MAX_COUNT, existing.count + incoming.count),
    }
  }
  return incoming
}

export class TelemetryBatcher {
  private buckets = new Map<string, TelemetryEvent>()

  constructor(private readonly maxEntries = TELEMETRY_MAX_EVENTS_PER_BATCH) {}

  get size(): number {
    return this.buckets.size
  }

  add(raw: TelemetryEvent): boolean {
    const event = sanitizeTelemetryEvent(raw)
    if (!event) return false
    const key = eventKey(event)
    const existing = this.buckets.get(key)
    if (existing) {
      this.buckets.set(key, mergeEvents(existing, event))
      return true
    }
    while (this.buckets.size >= this.maxEntries) {
      const oldest = this.buckets.keys().next().value
      if (oldest === undefined) break
      this.buckets.delete(oldest)
    }
    this.buckets.set(key, event)
    return true
  }

  takeBatch(limit = TELEMETRY_MAX_EVENTS_PER_BATCH): TelemetryEvent[] {
    const batch: TelemetryEvent[] = []
    for (const [key, event] of this.buckets) {
      batch.push(event)
      this.buckets.delete(key)
      if (batch.length >= limit) break
    }
    return batch
  }

  /** 网络可重试失败时恢复未发批次，与期间新入队事件合并并保持容量上限。 */
  restore(events: readonly TelemetryEvent[]): void {
    const current = [...this.buckets.values()]
    this.buckets.clear()
    for (const event of events) this.add(event)
    for (const event of current) this.add(event)
  }

  peek(): TelemetryEvent[] {
    return [...this.buckets.values()]
  }

  clear(): void {
    this.buckets.clear()
  }
}
