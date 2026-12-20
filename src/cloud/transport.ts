import { type Cursor, type LocalCloud, type Packet, emptyCursor, field } from './journal'
import { type Category, type Revision, batch } from './records'
import { accountFolder, CloudError, isID, pack, requireCloud, unpack, uuid, type SpaceFiles } from './vault'
import { base64, type Drive, probe, unbase64, writeOnce } from './webdav'

const SEGMENT = 128
const CHUNK = 1_500_000
const PART_LIMIT = 96
const marker = /^(\d{1,10})-([a-f0-9]{32})\.bin$/
const directory = (kind: Category, writer: string, n: number) =>
  kind + '/writers/' + writer + '/' + Math.floor((n - 1) / SEGMENT) + '/'

async function readSpace(drive: Drive, path: string, owner: string) {
  const bytes = await drive.read(path)
  if (bytes === null) return null
  const header = await unpack(path, bytes) as { v?: number; owner?: string; space?: string }
  requireCloud(header?.v === 2, 'unsupported')
  requireCloud(header.owner === owner, 'account')
  requireCloud(isID(header.space))
  return header.space
}

// Only explicit setup may create a space. Publish the account's pointer last so
// another device can never observe a half-built directory. Each new generation
// gets its own ID, keeping retired clients and their pending writes separate.
export async function discoverSpace(drive: Drive, owner: string) {
  const folder = await accountFolder(owner)
  const path = folder + 'space.bin'
  const current = await readSpace(drive, path, owner)
  await probe(drive)
  if (current) return current
  await drive.mkdir(folder)
  const space = uuid(), root = folder + space + '/'
  await drive.mkdir(root)
  for (const dir of ['chat/', 'commands/']) {
    await drive.mkdir(root + dir)
    await drive.mkdir(root + dir + 'writers/')
  }
  try {
    await writeOnce(drive, path, await pack(path, { v: 2, owner, space }))
    return space
  } catch (error) {
    if (!(error instanceof CloudError && error.code === 'changed')) throw error
    // A concurrent first connection won the conditional PUT.
    const winner = await readSpace(drive, path, owner)
    requireCloud(winner, 'changed')
    return winner
  }
}

/** A packet is visible only after its descriptor is written.
 * Larger pieces live outside the listing so the directory stays bounded. */
export class Remote {
  private root: string
  constructor(readonly drive: Drive, readonly files: SpaceFiles, private owner: string, private writer: string) {
    this.root = files.root
    requireCloud(isID(writer))
  }
  private async checkHeader() {
    if (this.files.version === 2) {
      const space = await readSpace(this.drive, this.files.header, this.owner)
      requireCloud(space, 'missing')
      requireCloud(space === this.files.space, 'changed')
      return
    }
    const header = await this.get('space.bin') as { v?: number; owner?: string }
    requireCloud(header?.v === 1, 'unsupported')
    requireCloud(header.owner === this.owner, 'account')
  }
  async verify() {
    await this.checkHeader()
    requireCloud(!await this.drive.read(this.root + 'retired.bin'), 'missing')
  }

  private async prepare(kind: Category, edits: Revision[], cursor: Cursor): Promise<Packet> {
    const seq = cursor.seq + 1, id = uuid()
    const path = directory(kind, this.writer, seq) + seq + '-' + id
    const body = { v: 1, previous: cursor.last, edits }
    const encoded = new TextEncoder().encode(JSON.stringify(body))
    const files: string[] = []
    if (encoded.length > CHUNK) {
      requireCloud(encoded.length <= CHUNK * PART_LIMIT, 'limit')
      for (let i = 0; i < encoded.length; i += CHUNK) {
        const part = path + '/' + files.length + '.bin'
        files.push(base64(await this.files.seal(part, base64(encoded.subarray(i, i + CHUNK)))))
      }
    }
    files.push(base64(await this.files.seal(path + '.bin', files.length ? { parts: files.length } : body)))
    return { writer: this.writer, id, seq, files, revisions: edits.map(e => e.rev) }
  }

  private async get(path: string) {
    const bytes = await this.drive.read(this.root + path)
    requireCloud(bytes, 'missing')
    return this.files.open(path, bytes)
  }
  private async decode(path: string, previous: string | null) {
    let body = await this.get(path + '.bin')
    if (body && typeof body === 'object' && 'parts' in body) {
      const count = body.parts
      requireCloud(typeof count === 'number' && Number.isInteger(count) && count > 0 && count <= PART_LIMIT)
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let text = ''
      for (let n = 0; n < count; n++) {
        const part = await this.get(path + '/' + n + '.bin')
        requireCloud(typeof part === 'string' && part.length <= 2 * CHUNK)
        text += decoder.decode(unbase64(part), { stream: true })
      }
      body = JSON.parse(text + decoder.decode())
    }
    if (body && typeof body === 'object' && 'v' in body) requireCloud(body.v === 1, 'unsupported')
    const parsed = batch.safeParse(body)
    requireCloud(parsed.success && parsed.data.previous === previous)
    return parsed.data.edits
  }

  private async send(kind: Category, packet: Packet, store: LocalCloud) {
    const { seq, id, files } = packet
    const segment = directory(kind, this.writer, seq)
    const path = this.root + segment + seq + '-' + id
    if (seq === 1) await this.drive.mkdir(this.root + kind + '/writers/' + this.writer + '/')
    if ((seq - 1) % SEGMENT === 0) await this.drive.mkdir(this.root + segment)
    if (files.length > 1) await this.drive.mkdir(path + '/')
    for (let i = 0; i < files.length; i++) {
      const file = path + (i === files.length - 1 ? '.bin' : '/' + i + '.bin')
      await writeOnce(this.drive, file, unbase64(files[i]))
    }
    await store.run(async db => {
      for (const rev of packet.revisions) await db.query('UPDATE wd_edits SET pending=0 WHERE scope=:scope AND rev=:rev', { rev })
      await db.write(kind + ':' + this.writer, { seq, last: id })
      await db.write('sending:' + kind, null)
    })
  }

  async push(kind: Category, store: LocalCloud) {
    for (;;) {
      const { edits, cursor } = await store.run(async db => ({
        edits: await db.next(kind), cursor: await db.read(kind + ':' + this.writer, emptyCursor()),
      }))
      if (!edits.length) return
      const packet = await this.prepare(kind, edits, cursor)
      await store.run(db => db.write('sending:' + kind, packet))
      await this.send(kind, packet, store)
    }
  }

  async pull(kind: Category, store: LocalCloud) {
    const packet = await store.run(db => db.read<Packet | null>('sending:' + kind, null))
    if (packet?.writer === this.writer) await this.send(kind, packet, store)
    // Reconnecting creates a new writer. The old packet is bound to its old path.
    // Read back any acknowledged edits there, then repackage only those still pending.
    else if (packet) await store.run(db => db.write('sending:' + kind, null))
    const writers = await this.drive.list(this.root + kind + '/writers/')
    requireCloud(writers && writers.every(isID) && writers.length < 500, 'missing')
    const known = await store.run(db => db.query("SELECT name FROM wd_meta WHERE scope=:scope AND name LIKE :prefix", { prefix: kind + ':%' }))
    for (const row of known) requireCloud(writers.includes(field(row, 'name').slice(kind.length + 1)), 'missing')
    for (const writer of writers) {
      const name = kind + ':' + writer
      const cursor = await store.run(db => db.read(name, emptyCursor()))
      for (;;) {
        const segment = directory(kind, writer, cursor.seq || 1)
        const listing = await this.drive.list(this.root + segment)
        if (!listing && !cursor.seq) break
        requireCloud(listing, 'missing')
        const start = Math.floor((Math.max(cursor.seq, 1) - 1) / SEGMENT) * SEGMENT
        const map = new Map<number, string>()
        for (const file of listing) {
          const match = marker.exec(file)
          if (!match) { requireCloud(/^\d+-[a-f0-9]{32}$/.test(file)); continue }
          const seq = Number(match[1])
          requireCloud(!map.has(seq) && seq > start && seq <= start + SEGMENT, 'changed')
          map.set(seq, match[2])
        }
        if (cursor.seq) requireCloud(map.get(cursor.seq) === cursor.last, 'missing')
        for (let i = 1; i <= map.size; i++) requireCloud(map.has(start + i), 'missing')
        if (writer === this.writer && start + map.size > cursor.seq) throw new CloudError('changed')
        while (cursor.seq < start + map.size) {
          await this.receive(store, kind, name, cursor, segment, map.get(cursor.seq + 1)!)
        }
        if (map.size < SEGMENT) break
        const next = directory(kind, writer, cursor.seq + 1)
        const first = await this.drive.list(this.root + next)
        if (!first?.length) break
        const matches = first.map(f => marker.exec(f)).filter(m => m && Number(m[1]) === cursor.seq + 1)
        if (!matches.length && !first.some(f => marker.test(f))) break
        requireCloud(matches.length === 1 && writer !== this.writer, 'changed')
        await this.receive(store, kind, name, cursor, next, matches[0]![2])
      }
    }
  }

  private async receive(store: LocalCloud, kind: Category, name: string, cursor: Cursor, path: string, id: string) {
    const edits = await this.decode(path + (cursor.seq + 1) + '-' + id, cursor.last)
    cursor.seq++
    cursor.last = id
    await store.run(async db => {
      for (const e of edits) await db.log(e, kind, false)
      await db.write(name, cursor)
    })
  }

  // Only retire the explicitly confirmed account and generation. Never DELETE a collection.
  async retire() {
    await this.checkHeader()
    const path = this.root + 'retired.bin'
    if (!await this.drive.read(path)) await writeOnce(this.drive, path, await this.files.seal('retired.bin', true))
    requireCloud(await this.get('retired.bin') === true)
    for (const kind of ['chat', 'commands'] as const) {
      const folder = this.root + kind + '/writers/'
      for (const writer of (await this.drive.list(folder)) ?? []) {
        requireCloud(isID(writer))
        const dir = folder + writer + '/'
        const segments = await this.drive.list(dir)
        requireCloud(segments && segments.length < 700)
        for (const n of segments) {
          requireCloud(/^\d{1,10}$/.test(n))
          const segment = dir + n + '/'
          const files = await this.drive.list(segment)
          requireCloud(files && files.length <= SEGMENT * 2)
          for (const file of files) {
            const target = segment + file
            if (marker.test(file)) {
              await this.get(target.slice(this.root.length))
              await this.drive.remove(target)
            } else {
              requireCloud(/^\d+-[a-f0-9]{32}$/.test(file))
              const parts = await this.drive.list(target + '/')
              requireCloud(parts && parts.length <= PART_LIMIT)
              for (const part of parts) {
                requireCloud(/^\d+\.bin$/.test(part))
                await this.get(target.slice(this.root.length) + '/' + part)
                await this.drive.remove(target + '/' + part)
              }
            }
          }
          requireCloud(!(await this.drive.list(segment))?.some(file => marker.test(file)), 'changed')
        }
      }
    }
    await this.checkHeader()
    await this.drive.remove(this.files.header)
    requireCloud(await this.drive.read(this.files.header) === null, 'changed')
  }
}
