import { expect, it } from 'vitest'
import { expiredTaskIDs, TaskReaders } from './task-retention'

it('expires old and surplus versions while preserving active, read, latest and undated records', () => {
  const now = Date.parse('2026-12-08T08:00:00Z'), rows = [
    { id: 'old', createdAt: '2020-01-01' }, { id: 'active', createdAt: '2020-01-01' },
    { id: 'latest', createdAt: '2020-01-01' }, { id: 'undated' },
    ...Array.from({ length: 201 }, (_, index) => ({ id: 'recent-' + index, createdAt: new Date(now - index).toISOString() })),
  ]
  expect(expiredTaskIDs(rows, task => ['active', 'latest'].includes(task.id), now)).toEqual(['recent-200', 'old'])
})

it('keeps a version protected until every window releases its reader exactly once', () => {
  const readers = new TaskReaders(), first = readers.retain('version'), second = readers.retain('version')
  first(); first()
  expect(readers.has('version')).toBe(true)
  second()
  expect(readers.has('version')).toBe(false)
})
