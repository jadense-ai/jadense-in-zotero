/** 旧版本保留 180 天 / 200 条；活动任务、阅读中的版本及每篇最新成果由调用方保护。 */
export const TASK_RETENTION = { ageMs: 180 * 86400_000, count: 200 } as const
export type RetainedTask = { id: string; createdAt?: string }

export function expiredTaskIDs<T extends RetainedTask>(tasks: readonly T[], protectedTask: (task: T) => boolean, now = Date.now()): string[] {
  let retained = 0
  return [...tasks].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).flatMap(task => {
    const time = Date.parse(task.createdAt ?? '')
    if (protectedTask(task) || !Number.isFinite(time)) return []
    retained++
    return time < now - TASK_RETENTION.ageMs || retained > TASK_RETENTION.count ? [task.id] : []
  })
}

/** 每个窗口各自持有租约；关闭前不能删除该版本或它的阅读位置。 */
export class TaskReaders {
  private readers = new Map<string, number>()
  has(id: string) { return this.readers.has(id) }
  retain(id: string) {
    this.readers.set(id, (this.readers.get(id) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const count = (this.readers.get(id) ?? 1) - 1
      if (count) this.readers.set(id, count)
      else this.readers.delete(id)
    }
  }
}
