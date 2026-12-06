import type { LookupState, MetadataCandidate, ProviderID } from "../model"

export type SourceResult = {
  status: LookupState
  checkedAt: number
  code?: number
  resolvedDOI?: string
  candidates?: MetadataCandidate[]
  agency?: string
}

type Attempt = { result: SourceResult; retry?: boolean; spacing?: number; retryAfter?: number }
type Job = {
  key: string
  source: ProviderID
  interval: number
  send(signal: AbortSignal): Promise<Attempt>
  controller: AbortController
  consumers: number
  attempts: number
  readyAt: number
  result: Promise<SourceResult>
  finish(value: SourceResult): void
}

export const requestBudget = 15_000
const cacheLifetime = 5 * 60_000
const maximumCacheEntries = 250
const abortError = () => new DOMException("Aborted", "AbortError")
const timedOut = () => new DOMException("Metadata lookup timed out", "TimeoutError")

function interruptible<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", abort)
    const abort = () => { cleanup(); reject(signal.reason ?? abortError()) }
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    work.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
  })
}

export async function withBudget<T>(work: (signal: AbortSignal) => Promise<T>, parent: AbortSignal): Promise<T> {
  parent.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort(parent.reason ?? abortError())
  const timeout = setTimeout(() => controller.abort(timedOut()), requestBudget)
  parent.addEventListener("abort", cancel, { once: true })
  try {
    return await interruptible(Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      return work(controller.signal)
    }), controller.signal)
  } finally {
    clearTimeout(timeout)
    parent.removeEventListener("abort", cancel)
  }
}

/** A cancelled reader detaches immediately. The request only aborts when its last reader leaves. */
export class LookupScheduler {
  private readonly cache = new Map<string, SourceResult>()
  private readonly shared = new Map<string, Job>()
  private readonly queue: Job[] = []
  private readonly active = new Set<ProviderID>()
  private readonly sourceReady = new Map<ProviderID, number>()
  private readonly cooldown = new Map<ProviderID, { until: number; result: SourceResult }>()
  private wake?: ReturnType<typeof setTimeout>

  async request(source: ProviderID, target: string, interval: number, send: Job["send"], signal?: AbortSignal): Promise<SourceResult> {
    signal?.throwIfAborted()
    const key = `${source}:${target}`
    const cached = this.cache.get(key)
    if (cached && Date.now() - cached.checkedAt < cacheLifetime) return cached
    this.cache.delete(key)
    const cooldown = this.cooldown.get(source)
    if (cooldown && cooldown.until > Date.now()) return cooldown.result
    let job = this.shared.get(key)
    if (!job) {
      let finish!: Job["finish"]
      const result = new Promise<SourceResult>(resolve => { finish = resolve })
      job = { key, source, interval, send, result, finish, controller: new AbortController(), consumers: 0, attempts: 0, readyAt: 0 }
      this.shared.set(key, job)
      this.queue.push(job)
    }
    job.consumers++
    this.drain()
    try {
      return await interruptible(job.result, signal)
    } finally {
      if (--job.consumers === 0 && this.shared.get(key) === job) {
        this.shared.delete(key)
        job.controller.abort()
        this.drain()
      }
    }
  }

  private drain() {
    clearTimeout(this.wake)
    const now = Date.now()
    let soonest = Infinity
    for (let index = 0; index < this.queue.length;) {
      const job = this.queue[index]
      if (job.controller.signal.aborted) {
        this.queue.splice(index, 1)
        job.finish({ status: "unverified", checkedAt: now })
        continue
      }
      const cooldown = this.cooldown.get(job.source)
      if (cooldown && cooldown.until > now) {
        this.queue.splice(index, 1)
        this.complete(job, cooldown.result)
        continue
      }
      if (this.active.size === 2 || this.active.has(job.source)) { index++; continue }
      const wait = Math.max(this.sourceReady.get(job.source) ?? 0, job.readyAt) - now
      if (wait > 0) { soonest = Math.min(soonest, wait); index++; continue }
      this.queue.splice(index, 1)
      this.active.add(job.source)
      this.sourceReady.set(job.source, now + job.interval)
      void this.execute(job)
    }
    if (Number.isFinite(soonest)) this.wake = setTimeout(() => this.drain(), soonest)
  }

  private async execute(job: Job) {
    const started = Date.now()
    job.attempts++
    let attempt: Attempt
    try {
      attempt = await withBudget(job.send, job.controller.signal)
    } catch (error) {
      const timeout = (error as Error | undefined)?.name === "TimeoutError"
      attempt = { result: { status: timeout ? "timeout" : "unavailable", checkedAt: Date.now() },
        retry: job.source !== "zotero" && !job.controller.signal.aborted }
    }
    this.active.delete(job.source)
    if (job.controller.signal.aborted) {
      this.complete(job, attempt.result)
    } else {
      const retryAfter = attempt.retryAfter ?? 0
      const now = Date.now()
      this.sourceReady.set(job.source, Math.max(this.sourceReady.get(job.source) ?? 0, started + (attempt.spacing ?? 0), now + retryAfter))
      if (retryAfter > requestBudget) this.cooldown.set(job.source, { until: now + retryAfter, result: attempt.result })
      if (attempt.retry && retryAfter <= requestBudget && job.attempts < 3) {
        job.readyAt = now + 500 * 2 ** (job.attempts - 1)
        this.queue.push(job)
      } else {
        this.complete(job, attempt.result)
      }
    }
    this.drain()
  }

  private complete(job: Job, result: SourceResult) {
    if (this.shared.get(job.key) === job) {
      this.shared.delete(job.key)
      if (result.status === "found" || result.status === "resolved") {
        this.cache.set(job.key, result)
        if (this.cache.size > maximumCacheEntries) this.cache.delete(this.cache.keys().next().value!)
      }
    }
    job.finish(result)
  }
}

export function retryAfterMs(headers: Headers, now = Date.now()) {
  const header = headers.get("Retry-After")?.trim()
  if (!header) return 0
  if (/^\d+$/u.test(header)) return Math.min(86_400_000, Number(header) * 1000)
  const time = Date.parse(header)
  return Number.isFinite(time) ? Math.min(86_400_000, Math.max(0, time - now)) : 0
}

export function rateIntervalMs(headers: Headers) {
  const maximum = Number(headers.get("x-rate-limit-limit"))
  const interval = headers.get("x-rate-limit-interval")?.match(/^(\d+(?:\.\d+)?)(ms|s|m)?$/u)
  if (!interval || !Number.isFinite(maximum) || maximum < 1) return 0
  const period = Number(interval[1]) * (interval[2] === "ms" ? 1 : interval[2] === "m" ? 60_000 : 1000)
  return Number.isFinite(period) ? Math.ceil(Math.min(60_000, period / maximum)) : 0
}
