import { CHAT_QUICK_COMMANDS_PREF_KEY, MAX_QUICK_COMMANDS, readChatQuickCommands, type ChatQuickCommand } from '@/zotero/chat-quick-commands'
import { settingsPrefs } from '@/zotero/settings-store'
import { commandsID, type Journal, type LocalCloud } from './journal'
import { delta, same } from './records'
import { requireCloud } from './vault'

const preset = (x: ChatQuickCommand) => x.id.startsWith('preset-') && x.updatedAt === '2026-01-01T00:00:00.000Z'

function custom(commands: ChatQuickCommand[]) {
  return commands.filter(x => !preset(x)).map(x =>
    x.id.startsWith('preset-') ? { ...x, id: 'custom-' + x.id } : x)
}

export async function pendingChanges(local: LocalCloud, enabled: boolean) {
  return local.run(async (db: Journal) => {
    const total = await db.pending(enabled)
    if (!enabled) return total
    const items = custom(readChatQuickCommands(local.history.host))
    const mirror = (await db.link(commandsID))?.value
    return total + Number(!same(items, mirror?.kind === 'commands' ? mirror.items : []))
  })
}

/** The committed settings value itself is the durable, coalesced local edit. Compare against
 * the last applied projection on every startup/sync, even after a missed observer notification. */
export async function reconcileCommands(local: LocalCloud) {
  const host = local.history.host
  const prefs = settingsPrefs(host)!
  const key = CHAT_QUICK_COMMANDS_PREF_KEY
  const before = prefs.get(key, true)
  const commands = readChatQuickCommands(host)
  const originals = commands.filter(preset)
  const items = custom(commands)
  const value = { kind: 'commands' as const, items }
  await local.run(async db => {
    const link = await db.link(commandsID)
    const incoming = await db.read('apply:' + commandsID, false)
    const changed = link ? !same(link.value, value) : !!items.length
    if (!incoming && !changed) return
    if (changed) await db.log(delta(commandsID, link?.heads ?? [], value), 'commands', true)
    const state = (await db.versions(commandsID)).project()
    requireCloud(state.value?.kind === 'commands')
    const merged = state.value.items
    const result = [...originals, ...merged]
    requireCloud(result.length <= MAX_QUICK_COMMANDS && new Set(result.map(item => item.id)).size === result.length, 'limit')
    if (!same(items, merged) || commands.some(x => !preset(x) && x.id.startsWith('preset-'))) {
      local.guard()
      await prefs.compareAndSet(key, before, JSON.stringify({ version: 1, commands: result }), true)
    }
    await db.save(commandsID, 'command-list', state)
    await db.done(commandsID)
  })
}
