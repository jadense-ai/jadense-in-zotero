import { expect, it, vi } from 'vitest'
import { cleanLocalCache, type CachePlatform } from './cache-retention'

it('prunes expired generated cache files without touching foreign files or symlinks', async () => {
  const key = 'a'.repeat(64), root = '/synthetic/jadense-cloud-ocr'
  const files = new Map([
    [root + '/' + key + '-0.json', { type: 'regular', size: 100, lastModified: 0 }],
    [root + '/' + key + '-1.json', { type: 'regular', size: 100, lastModified: Date.now() }],
    [root + '/' + key + '-2.json', { type: 'symlink', size: 100, lastModified: 0 }],
    [root + '/user.json', { type: 'regular', size: 100, lastModified: 0 }],
    ['/elsewhere/' + key + '.json', { type: 'regular', size: 100, lastModified: 0 }],
  ])
  const remove = vi.fn(async (path: string) => { files.delete(path) })
  const platform: CachePlatform = { IOUtils: { getChildren: async () => [...files.keys()], stat: async path => path === root ? { type: 'directory', size: 0, lastModified: 0 } : files.get(path)!, remove },
    PathUtils: { profileDir: '/synthetic', join: (...parts) => parts.join('/') } }
  await cleanLocalCache('jadense-cloud-ocr', platform)
  expect(remove.mock.calls).toEqual([[root + '/' + key + '-0.json', { ignoreAbsent: true }]])
  await cleanLocalCache('jadense-cloud-ocr', platform, true)
  expect(files.has(root + '/' + key + '-1.json')).toBe(false)
  expect(files.has(root + '/' + key + '-2.json')).toBe(true)
  expect(files.has(root + '/user.json')).toBe(true)
  expect(files.has('/elsewhere/' + key + '.json')).toBe(true)
})
