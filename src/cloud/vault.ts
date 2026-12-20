export type CloudProblem = 'account' | 'changed' | 'locked' | 'address' | 'auth' | 'denied' | 'space'
  | 'busy' | 'offline' | 'quota' | 'invalid' | 'missing' | 'limit' | 'local' | 'unsupported'
  | 'client' | 'filetype' | 'upload' | 'listing' | 'delete'
export class CloudError extends Error {
  constructor(readonly code: CloudProblem, readonly delay = 0) { super(code) }
}

export function requireCloud(ok: unknown, code: CloudProblem = 'invalid'): asserts ok {
  if (!ok) throw new CloudError(code)
}

export const uuid = () => crypto.randomUUID().replaceAll('-', '')
export const isID = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s)
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
const encode = (s: string) => new TextEncoder().encode(s)
export async function fingerprint(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encode(value))))
}

// v2 uses the WebDAV folder's permissions. The checksum detects accidental
// corruption or a misplaced object, not edits by someone with write access.
export async function pack(path: string, data: unknown) {
  const json = JSON.stringify(data)
  return encode(await fingerprint(path + '\n' + json) + '\n' + json)
}

export async function unpack(path: string, bytes: Uint8Array): Promise<unknown> {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const json = text.slice(65)
    requireCloud(text[64] === '\n' && text.slice(0, 64) === await fingerprint(path + '\n' + json))
    return JSON.parse(json)
  } catch { throw new CloudError('invalid') }
}

export async function accountFolder(owner: string) {
  return 'v2/' + (await fingerprint('jadense/user/' + owner)).slice(0, 32) + '/'
}

export type SpaceFiles = Awaited<ReturnType<typeof spaceFiles>>
export async function spaceFiles(owner: string, space: string, legacySecret?: string) {
  requireCloud(isID(space))
  if (legacySecret !== undefined) return legacyFiles(space, legacySecret)
  const folder = await accountFolder(owner)
  const root = folder + space + '/'
  return {
    space, root, header: folder + 'space.bin', version: 2 as const,
    seal: (path: string, data: unknown) => pack(root + path, data),
    open: (path: string, bytes: Uint8Array) => unpack(root + path, bytes),
  }
}

// Only an existing local v1 login can open its original encrypted directory.
async function legacyFiles(space: string, saved: string) {
  requireCloud(/^[a-f0-9]{64}$/.test(saved))
  const secret = Uint8Array.from(saved.match(/../g)!, value => parseInt(value, 16))
  const master = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  secret.fill(0)
  async function parameters(path: string, nonce: Uint8Array<ArrayBuffer>) {
    const identity = encode('jadense/v1/' + space + '/' + path)
    const key = await crypto.subtle.deriveKey(
      { name: 'HKDF', salt: encode(space), info: identity, hash: 'SHA-256' }, master,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    )
    return { algorithm: { name: 'AES-GCM', iv: nonce, additionalData: identity }, key }
  }
  return {
    space, root: 'v1/' + space + '/', header: 'v1/' + space + '/space.bin', version: 1 as const,
    async seal(path: string, data: unknown) {
      const nonce = crypto.getRandomValues(new Uint8Array(12))
      const { algorithm, key } = await parameters(path, nonce)
      const encrypted = await crypto.subtle.encrypt(algorithm, key, encode(JSON.stringify(data)))
      const bytes = new Uint8Array(encrypted.byteLength + 12)
      bytes.set(nonce)
      bytes.set(new Uint8Array(encrypted), 12)
      return bytes
    },
    async open(path: string, bytes: Uint8Array): Promise<unknown> {
      try {
        const { algorithm, key } = await parameters(path, bytes.slice(0, 12))
        const data = await crypto.subtle.decrypt(algorithm, key, bytes.slice(12))
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
      } catch { throw new CloudError('invalid') }
    },
  }
}
