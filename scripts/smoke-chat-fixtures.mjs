/** 隔离宿主的伴随插件使用发行仓储读取测试断言，并通过正常消息接口写入合成夹具。 */
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

export async function smokeChatFixtureBundle() {
  const result = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/chat/local-chat-store.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'FixtureStore',
    write: false,
    target: 'firefox115',
  })
  // 伴随插件不与宿主窗口共享全局变量，运行时采用后台插件已经绑定的仓储。
  return `let fixtureStore;
function fixtureAPI() {
  if (fixtureStore) return fixtureStore;
  const win = Zotero.getMainWindow();
  const {TextEncoder,TextDecoder,URL,URLSearchParams,AbortController,DOMException,crypto} = win;
  const structuredClone = win.structuredClone.bind(win);
  ${result.outputFiles[0].text}
  return fixtureStore = FixtureStore;
}
${smokeChatSnapshot.toString()}
${writeSmokeChatMessage.toString()}
${clearSmokeConversations.toString()}`
}

/* global fixtureAPI */
export async function smokeChatSnapshot(host) {
  const runtime = host.__jadenseChatRuntime
  if (!runtime?.history) {
    // 仅用于同一进程原位升级前的旧 XPI 验证。此时不得提前创建新版数据库。
    return JSON.parse(
      host.Prefs.get('extensions.jadenseInZotero.localChatState') || '{"sessions":[],"activeSessionId":null}',
    )
  }
  const history = runtime.history
  await history.ready()
  await history.flush()
  const sessions = []
  let cursor = null
  do {
    const page = await history.list({ scope: 'all', limit: 50, cursor })
    for (const row of page.items) {
      const session = await history.load(row.id)
      if (!session) continue
      let messages = session.messages
      if (row.messageCount > messages.length) {
        let before
        const pages = []
        do {
          const page = await history.messages(row.id, { limit: 100, before })
          pages.push(page.items)
          before = page.before
        } while (before)
        messages = pages.reverse().flat()
      }
      // 测试会故意篡改副本中的来源证据；隔离它与运行时缓存，直到显式提交夹具。
      sessions.push(JSON.parse(JSON.stringify({ ...session, messages })))
    }
    cursor = page.nextCursor
  } while (cursor)
  return { sessions, activeSessionId: history.activeSessionId }
}

export async function writeSmokeChatMessage(host, sessionId, message, create = false) {
  const store = fixtureAPI(),
    history = store.chatHistory(host)
  await history.load(sessionId)
  if (create) store.appendLocalChatMessage(host.Prefs, sessionId, message)
  store.updateLocalChatMessage(host.Prefs, sessionId, message.id, message)
  await history.flush()
  host.__jadenseChatRuntime.changed()
}

export async function clearSmokeConversations(host) {
  const state = await smokeChatSnapshot(host)
  if (state.sessions.length) await host.__jadenseChatRuntime.history.remove(state.sessions.map((row) => row.id))
}
