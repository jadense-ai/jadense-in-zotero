import { unzipSync, zipSync } from 'fflate'
import { accountFolder, CloudError, requireCloud } from './vault'
import { type Drive, MAX_FILE } from './webdav'

export function isDataCapsule(base: string) {
  try {
    const url = new URL(base)
    return url.origin === 'https://data.cstcloud.cn' && /^\/dav(?:\/|$)/.test(url.pathname)
  } catch { return false }
}

// The inner record, including its logical path checksum, is the same as v2.
// Only the physical WebDAV representation changes. Never write to zotero/.
function physical(path: string) {
  if (!path) return ''
  requireCloud(path.startsWith('v2/') && (path.endsWith('/') || path.endsWith('.bin')), 'address')
  return 'v3/' + path.slice(3).replace(/\.bin$/, '.zip')
}

function extract(bytes: Uint8Array) {
  requireCloud(bytes.length <= MAX_FILE, 'limit')
  try {
    let size: number | undefined
    const archive = unzipSync(bytes, { filter(entry) {
      requireCloud(size === undefined && entry.name === 'record')
      requireCloud(entry.originalSize <= MAX_FILE && entry.size <= bytes.length, 'limit')
      size = entry.originalSize
      return true
    } })
    requireCloud(size !== undefined && archive.record?.length === size)
    return archive.record
  } catch (e) {
    throw e instanceof CloudError ? e : new CloudError('invalid')
  }
}

export class CapsuleDrive implements Drive {
  constructor(private drive: Drive) {}
  mkdir(path: string) { return this.drive.mkdir(physical(path)) }
  async list(path: string) {
    const names = await this.drive.list(physical(path))
    return names?.map(name => {
      // Do not alias an unrelated .bin file to a .zip during replay or erase.
      requireCloud(!name.endsWith('.bin'))
      return name.replace(/\.zip$/, '.bin')
    }) ?? null
  }
  async read(path: string) {
    const data = await this.drive.read(physical(path))
    return data === null ? null : extract(data)
  }
  async put(path: string, data: Uint8Array) {
    requireCloud(data.length <= MAX_FILE, 'limit')
    const zip = zipSync({ record: data }, { level: 1, mtime: new Date(2000, 0, 1) })
    requireCloud(zip.length <= MAX_FILE, 'limit')
    await this.drive.put(physical(path), zip)
  }
  remove(path: string) { return this.drive.remove(physical(path)) }
}

// Check both account directories before setup. A missing directory is distinct
// from a rejected listing. Do not fork a previous binding on a transient error.
export async function capsuleFormat(drive: Drive, owner: string) {
  const versions = await drive.list('')
  if (!versions?.includes('v2')) return 'zip'
  const folder = await accountFolder(owner)
  if (!(await drive.list(folder))?.includes('space.bin')) return 'zip'
  if (versions.includes('v3')) {
    requireCloud(!(await drive.list(physical(folder)))?.includes('space.zip'), 'changed')
  }
  return 'binary'
}
