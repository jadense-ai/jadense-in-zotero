import { chatHistory } from '@/chat/chat-history-repository'
import { settingsPrefs } from '@/zotero/settings-store'
import { validateSettingsValue } from '@/zotero/settings-store-keys'
import { CHAT_QUICK_COMMANDS_PREF_KEY } from '@/zotero/chat-quick-commands'
import type { ZoteroLike } from '@/zotero/runtime'
import { type Access, type Candidate, type Target, checkTarget, configured, credential, forgetAccess, owner, restoreAccess, saveAccess } from './access'
import { pendingChanges, reconcileCommands } from './commands'
import { CapsuleDrive, capsuleFormat, isDataCapsule } from './capsule'
import type { NativeHTTP } from './native-http'
import { enroll, preview, reconcileChats } from './conversations'
import { LocalCloud } from './journal'
import { discoverSpace, Remote } from './transport'
import { baseAddress, WebDAV } from './webdav'
import { CloudError, type CloudProblem, requireCloud, spaceFiles, uuid } from './vault'

const setting = 'extensions.jadenseInZotero.webdavBinding'
type Binding = { pointer: string; device: string; paused: boolean; commands: boolean; last: number; domain: string }
type Bound = ZoteroLike & { __jadenseCloud?: CloudRuntime; HTTP?: NativeHTTP }
type Setup = Candidate & { appSecret?: string; commands: boolean }
const read = (host: Bound): Binding | null => {
  try {
    const prefs = settingsPrefs(host)
    if (!prefs?.managed(setting)) return null
    const raw = prefs.get(setting, true)
    return typeof raw === 'string' && validateSettingsValue(setting, raw) ? JSON.parse(raw) as Binding : null
  } catch { return null }
}

export class CloudRuntime {
  private binding: Binding | null
  private access?: Access
  private local?: LocalCloud
  private listeners = new Set<() => void>()
  private cleanup: (() => void)[] = []
  private abort?: AbortController
  private timer?: ReturnType<typeof setTimeout>
  private refreshTimer?: ReturnType<typeof setTimeout>
  private unsubscribe?: () => void
  private reschedule = false
  private waitUntil = 0
  private retryAfter = 0
  private failures = 0
  private stopped = false
  private pending = 0
  private skipped = 0
  private issue?: CloudProblem
  private task?: Promise<unknown>
  private lastCheck = 0

  constructor(private host: Bound) {
    this.binding = read(host)
    if (this.binding) {
      void this.exclusive(async () => { await this.ensure(false) }).catch(() => {})
    }
  }

  private observe() {
    const host = this.host
    const w = host.getMainWindow?.()
    const wake = () => this.schedule(Math.max(1000, this.lastCheck + 60_000 - Date.now()))
    for (const event of ['online', 'focus']) {
      w?.addEventListener?.(event, wake)
      this.cleanup.push(() => w?.removeEventListener?.(event, wake))
    }
    const prefs = settingsPrefs(host)
    if (prefs) {
      const id = prefs.registerObserver(CHAT_QUICK_COMMANDS_PREF_KEY, () => {
        if (this.binding?.commands) this.edited()
      }, true)
      this.cleanup.push(() => prefs.unregisterObserver(id))
    }
  }

  get status() {
    const b = this.binding
    return { configured: !!b, domain: b?.domain, paused: !!b?.paused, commands: !!b?.commands, legacy: !!this.access?.legacySecret,
      last: b?.last ?? 0, issue: this.issue, busy: !!this.abort, pending: this.pending, skipped: this.skipped }
  }
  suggested() { return configured(this.host) }
  subscribe(cb: () => void) {
    this.listeners.add(cb)
    this.refreshCount()
    return () => { this.listeners.delete(cb) }
  }
  private refreshCount() {
    clearTimeout(this.refreshTimer)
    const local = this.local
    if (!local || !this.listeners.size || this.stopped) return
    this.refreshTimer = setTimeout(() => {
      if (this.local !== local || !this.binding || this.stopped) return
      void pendingChanges(local, this.binding.commands).then(count => {
        if (this.local !== local || this.stopped) return
        this.pending = count
        this.emit()
      }).catch(() => {})
    }, 350)
  }
  private edited() {
    this.refreshCount()
    if (this.abort) this.reschedule = true
    else this.schedule(30000)
  }
  private emit() {
    for (const cb of this.listeners) try { cb() } catch { /* closed view */ }
  }
  private async save(value: Binding | null) {
    const prefs = settingsPrefs(this.host)
    requireCloud(prefs && prefs.managed(setting) && prefs.writable(setting), 'local')
    if (value) await prefs.set(setting, JSON.stringify(value), true)
    else await prefs.clear(setting, true)
    this.binding = value
  }
  private schedule(delay: number) {
    if (this.stopped || !this.binding || this.binding.paused || this.abort || this.issue && !['busy', 'offline', 'local'].includes(this.issue)) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.sync(false).catch(() => {}) }, Math.max(delay, this.waitUntil - Date.now()))
  }
  private async exclusive<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.abort || this.stopped) throw new CloudError('busy')
    clearTimeout(this.timer)
    const controller = this.abort = new AbortController()
    this.issue = undefined
    this.emit()
    try {
      const task = this.task = work(controller.signal)
      return await task
    } catch (e) {
      const error = e instanceof CloudError ? e : new CloudError('local')
      if (!controller.signal.aborted) {
        this.issue = error.code
        this.failures++
        if (error.code === 'offline' || error.code === 'busy') {
          this.retryAfter = Date.now() + error.delay
          this.waitUntil = Date.now() + Math.max(error.delay, Math.min(1800000, 15000 * 2 ** Math.min(7, this.failures)) + Math.random() * 5000)
        }
      }
      throw error
    } finally {
      this.abort = undefined
      this.task = undefined
      this.emit()
      this.schedule(this.issue || this.reschedule ? 30000 : this.lastCheck ? 300000 : 2000)
      this.reschedule = false
    }
  }

  private async ensure(interactive: boolean) {
    requireCloud(this.binding, 'local')
    this.access ??= await restoreAccess(this.host, this.binding.pointer, interactive)
    const access = this.access
    checkTarget(this.host, access)
    if (!this.local) {
      // A pending packet belongs to a specific storage format and generation.
      const version = access.format === 'zip' ? 'v3/' : 'v2/'
      const scope = access.legacySecret ? access.space : version + access.owner + '/' + access.space
      const history = chatHistory(this.host)
      const local = new LocalCloud(history, scope, () => {
        this.abort?.signal.throwIfAborted()
        checkTarget(this.host, access)
      }, () => {
        try { checkTarget(this.host, access); return true }
        catch (e) {
          this.issue = e instanceof CloudError ? e.code : 'account'
          this.abort?.abort()
          clearTimeout(this.timer)
          this.emit()
          return false
        }
      })
      await local.start()
      this.local = local
      this.unsubscribe = history.subscribe(() => { if (this.local === local) this.edited() })
      this.observe()
    } else if (!this.local.history.captureSync) await this.local.start()
    this.pending = await pendingChanges(this.local, this.binding.commands)
    return { access, local: this.local }
  }
  private async drive(access: Target, signal: AbortSignal) {
    const win = this.host.getMainWindow?.()
    requireCloud(win, 'local')
    const capsule = isDataCapsule(access.base)
    const http = capsule ? this.host.HTTP : undefined
    requireCloud(!capsule || http?.request, 'unsupported')
    return new WebDAV(access.base, access.username, await credential(this.host, access), win, signal, () => {
      signal.throwIfAborted()
      checkTarget(this.host, access)
    }, access.appSecret === undefined, http)
  }
  private async connect(access: Access, writer: string, signal: AbortSignal) {
    const files = await spaceFiles(access.owner, access.space, access.legacySecret)
    const drive = await this.drive(access, signal)
    return new Remote(access.format === 'zip' ? new CapsuleDrive(drive) : drive, files, access.owner, writer)
  }

  pair(input: Setup) {
    return this.exclusive(async signal => {
      requireCloud(!this.binding, 'changed')
      const target: Target = {
        owner: owner(this.host),
        base: baseAddress(input.base, input.appSecret === undefined), username: input.username.trim(),
        ...(input.appSecret !== undefined ? { appSecret: input.appSecret } : {}),
      }
      const device = uuid()
      const webdav = await this.drive(target, signal)
      const zip = isDataCapsule(target.base) && await capsuleFormat(webdav, target.owner) === 'zip'
      const drive = zip ? new CapsuleDrive(webdav) : webdav
      const space = await discoverSpace(drive, target.owner)
      const access: Access = { ...target, space, format: zip ? 'zip' : undefined }
      await new Remote(drive, await spaceFiles(target.owner, space), target.owner, device).verify()
      checkTarget(this.host, access)
      signal.throwIfAborted()
      const pointer = await saveAccess(this.host, access)
      try {
        await this.save({ pointer, device, paused: false, commands: input.commands, last: 0, domain: new URL(access.base).host })
      } catch (error) { await forgetAccess(this.host, pointer); throw error }
      await this.ensure(true)
    })
  }

  sync(interactive = true) {
    return this.exclusive(async signal => {
      const binding = this.binding
      requireCloud(binding && !binding.paused, 'local')
      if (this.retryAfter > Date.now() || this.waitUntil > Date.now() && !interactive)
        throw new CloudError('busy', Math.max(0, this.retryAfter - Date.now()))
      const { access, local } = await this.ensure(interactive)
      const remote = await this.connect(access, binding.device, signal)
      this.lastCheck = Date.now()
      try {
        await remote.verify()
        await remote.pull('chat', local)
        signal.throwIfAborted()
        this.skipped = await reconcileChats(local)
        await remote.push('chat', local)
        if (binding.commands) {
          await remote.pull('commands', local)
          signal.throwIfAborted()
          await reconcileCommands(local)
          await remote.push('commands', local)
        }
        signal.throwIfAborted()
        checkTarget(this.host, access)
        await this.save({ ...binding, last: Date.now() })
        this.failures = this.waitUntil = this.retryAfter = 0
      } finally {
        if (!signal.aborted) this.pending = await pendingChanges(local, binding.commands)
      }
    })
  }
  async configure(change: Partial<Pick<Binding, 'paused' | 'commands'>>) {
    if (change.paused) await this.cancel()
    await this.exclusive(async () => {
      requireCloud(this.binding, 'local')
      await this.save({ ...this.binding, ...change })
      this.refreshCount()
    })
    if (!this.binding?.paused) this.schedule(1000)
  }
  preview() {
    return this.exclusive(async () => preview((await this.ensure(true)).local, Number(this.host.Libraries?.userLibraryID)))
  }
  async include(ids: string[]) {
    await this.exclusive(async () => {
      const { local } = await this.ensure(true)
      await enroll(local, ids)
      this.pending = await pendingChanges(local, this.binding!.commands)
    })
    this.schedule(1000)
  }
  private async cancel() {
    this.abort?.abort()
    try { await this.task } catch { /* pending work remains on disk */ }
  }
  async disconnect(retire = false) {
    await this.cancel()
    return this.exclusive(async signal => {
      requireCloud(this.binding, 'local')
      const binding = this.binding
      await this.save({ ...binding, paused: true })
      if (retire) {
        const { access, local } = await this.ensure(true)
        requireCloud(!this.pending && !await local.run(db => db.pending(true)), 'busy')
        await (await this.connect(access, binding.device, signal)).retire()
      }
      await this.local?.stop(retire)
      this.unsubscribe?.()
      this.unsubscribe = undefined
      for (const fn of this.cleanup.splice(0)) fn()
      await forgetAccess(this.host, binding.pointer)
      await this.save(null)
      this.access = this.local = undefined
      this.pending = this.skipped = this.waitUntil = this.retryAfter = this.failures = this.lastCheck = 0
    })
  }
  async stop() {
    this.stopped = true
    clearTimeout(this.timer)
    clearTimeout(this.refreshTimer)
    await this.cancel()
    this.unsubscribe?.()
    if (this.local) await this.local.stop()
    for (const fn of this.cleanup.splice(0)) fn()
    this.listeners.clear()
    this.access = undefined
    this.local = undefined
  }
}

export const cloudRuntime = (host: Bound) => host.__jadenseCloud
export function startCloud(host: Bound) {
  host.__jadenseCloud ??= new CloudRuntime(host)
}
export async function stopCloud(host: Bound) {
  await host.__jadenseCloud?.stop()
  delete host.__jadenseCloud
}
