/** 快捷指令存储与草稿行为测试：覆盖内置示例、增删改、排序、上限与独立展开状态。 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  applyQuickCommandToDraft,
  CHAT_QUICK_COMMANDS_EXPANDED_MANAGER_PREF_KEY,
  CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY,
  CHAT_QUICK_COMMANDS_PREF_KEY,
  deleteChatQuickCommand,
  MAX_QUICK_COMMANDS,
  moveChatQuickCommand,
  readChatQuickCommands,
  readChatQuickCommandsExpanded,
  restoreDefaultChatQuickCommands,
  saveChatQuickCommand,
  saveChatQuickCommandsExpanded,
} from "./chat-quick-commands"
import type { ZoteroLike } from "./runtime"
import { initializeUiLocale } from "./ui-preferences"

function createPrefHost() {
  const store = new Map<string, unknown>()
  const host: ZoteroLike = {
    locale: "zh-CN",
    Prefs: { get: (k: string) => store.get(k), set: (k: string, v: unknown) => { store.set(k, v) } },
  }
  return { host, store }
}

beforeEach(() => initializeUiLocale({ locale: "zh-CN" }))
afterEach(() => initializeUiLocale({ locale: "zh-CN" }))

describe("chat quick commands storage", () => {
  it("provides localized presets, falls back on invalid JSON, and appends commands to drafts", () => {
    const { host, store } = createPrefHost()
    const zhDefaults = readChatQuickCommands(host)
    expect(zhDefaults.length).toBeGreaterThanOrEqual(3)
    initializeUiLocale({ locale: "en-US" })
    const enDefaults = readChatQuickCommands(host)
    expect(enDefaults[0].name).not.toBe(zhDefaults[0].name)
    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, "{broken json")
    expect(readChatQuickCommands(host)).toHaveLength(enDefaults.length)

    expect(applyQuickCommandToDraft("", "总结核心贡献")).toBe("总结核心贡献")
    expect(applyQuickCommandToDraft("   \n ", "总结核心贡献")).toBe("总结核心贡献")
    expect(applyQuickCommandToDraft("已有的草稿", "总结核心贡献")).toBe("已有的草稿\n\n总结核心贡献")
    expect(applyQuickCommandToDraft("已有的草稿\n\n", "总结核心贡献")).toBe("已有的草稿\n\n总结核心贡献")
  })

  it("supports CRUD, delete-all without resurrecting presets, restore, max count, and independent expanded prefs", () => {
    const { host, store } = createPrefHost()
    expect(saveChatQuickCommand(host, { name: "   ", content: "正文" }).ok).toBe(false)
    expect(saveChatQuickCommand(host, { name: "标题", content: "  " }).ok).toBe(false)

    const created = saveChatQuickCommand(host, { name: "  翻译摘要  ", content: "  请翻译为中文。  " })
    expect(created).toMatchObject({ ok: true, command: { name: "翻译摘要", content: "请翻译为中文。" } })
    const updated = saveChatQuickCommand(host, { id: created.command!.id, name: "精译摘要", content: "请逐句翻译。" })
    expect(updated.commands.find(i => i.id === created.command!.id)?.name).toBe("精译摘要")

    for (const cmd of readChatQuickCommands(host)) expect(deleteChatQuickCommand(host, cmd.id).ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([])
    expect(restoreDefaultChatQuickCommands(host).commands.length).toBeGreaterThanOrEqual(3)

    const full = Array.from({ length: MAX_QUICK_COMMANDS }, (_, i) => ({ id: `cmd-${i}`, name: `指令 ${i}`, content: `内容 ${i}`, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }))
    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify({ version: 1, commands: full }))
    expect(saveChatQuickCommand(host, { name: "超限", content: "内容" })).toMatchObject({ ok: false, error: expect.stringContaining(String(MAX_QUICK_COMMANDS)) })

    saveChatQuickCommandsExpanded(host, "manager", true)
    expect(readChatQuickCommandsExpanded(host, "manager")).toBe(true)
    expect(readChatQuickCommandsExpanded(host, "reader")).toBe(false)
    expect(store.get(CHAT_QUICK_COMMANDS_EXPANDED_MANAGER_PREF_KEY)).toBe(true)
    expect(store.get(CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY)).toBeUndefined()
  })

  it("reorders commands safely, rolls back write errors, and assigns unique IDs to legacy records", () => {
    const { host, store } = createPrefHost()
    const [first, second, third, fourth] = readChatQuickCommands(host)
    const added = saveChatQuickCommand(host, { name: "图表", content: "解释图表。" }).command!

    expect(moveChatQuickCommand(host, first.id, second.id, "before").ok).toBe(true)
    const snapshot = store.get(CHAT_QUICK_COMMANDS_PREF_KEY)
    expect(moveChatQuickCommand(host, fourth.id, "deleted", "after").ok).toBe(false)
    expect(store.get(CHAT_QUICK_COMMANDS_PREF_KEY)).toBe(snapshot)
    expect(moveChatQuickCommand(host, first.id, fourth.id, "after").ok).toBe(true)
    expect(moveChatQuickCommand(host, added.id, second.id, "before").ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([added, second, third, fourth, first])

    const origSet = host.Prefs!.set
    host.Prefs!.set = () => { throw new Error("Preferences unavailable") }
    expect(moveChatQuickCommand(host, first.id, added.id, "before")).toMatchObject({ ok: false, commands: [added, second, third, fourth, first] })
    host.Prefs!.set = origSet

    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify([
      { name: "第一条", content: "旧版指令" },
      { id: "qcmd-recovered-1", name: "第二条", content: "旧版指令" },
      { id: "qcmd-recovered-1", name: "第三条", content: "旧版指令" },
    ]))
    const [r1, r2, r3] = readChatQuickCommands(host)
    expect(new Set([r1.id, r2.id, r3.id]).size).toBe(3)
    expect(moveChatQuickCommand(host, r1.id, r3.id, "after").ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([r2, r3, r1])
  })
})
