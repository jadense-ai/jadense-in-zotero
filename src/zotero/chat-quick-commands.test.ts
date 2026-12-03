// @vitest-environment jsdom
/** 快捷指令存储与共享 UI 行为测试：覆盖内置示例、增删改、草稿填入、跨界面同步与独立展开状态。 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mountChatComposer } from "./chat-composer-ui"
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
import { bindChatQuickCommands, bindChatQuickCommandSettings } from "./chat-quick-commands-ui"
import type { ZoteroLike } from "./runtime"
import { initializeUiLocale } from "./ui-preferences"

function createPrefHost() {
  const store = new Map<string, unknown>()
  const observers = new Map<number, { key: string; fn: () => void }>()
  let nextId = 0
  const host: ZoteroLike = {
    locale: "zh-CN",
    Prefs: {
      get: (key: string) => store.get(key),
      set: (key: string, value: unknown) => {
        store.set(key, value)
        for (const observer of [...observers.values()]) {
          if (observer.key === key) observer.fn()
        }
      },
      registerObserver: (key: string, fn: () => void) => {
        const id = ++nextId
        observers.set(id, { key, fn })
        return id
      },
      unregisterObserver: (id: unknown) => {
        observers.delete(id as number)
      },
    },
  }
  return { host, store, observers }
}

function mountSurface(host: ZoteroLike, surface: "manager" | "reader", prefix: string) {
  const dock = document.createElement("div")
  dock.className = "jdx-chat-dock"
  document.body.append(dock)
  mountChatComposer(dock, prefix)
  const input = dock.querySelector<HTMLTextAreaElement>(`#${prefix}-chat-input`)!
  const cleanup = bindChatQuickCommands(dock, host, { surface, input })
  return { dock, input, cleanup }
}

beforeEach(() => {
  initializeUiLocale({ locale: "zh-CN" })
  document.body.replaceChildren()
})

afterEach(() => {
  document.body.replaceChildren()
  initializeUiLocale({ locale: "zh-CN" })
})

describe("chat quick commands storage", () => {
  it("provides localized academic presets by default and falls back safely on invalid JSON", () => {
    const { host, store } = createPrefHost()
    const zhDefaults = readChatQuickCommands(host)
    expect(zhDefaults.length).toBeGreaterThanOrEqual(3)
    expect(zhDefaults[0].name).toBe("总结核心贡献")

    initializeUiLocale({ locale: "en-US" })
    const enDefaults = readChatQuickCommands(host)
    expect(enDefaults[0].name).toBe("Core contributions")

    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, "{broken json")
    expect(readChatQuickCommands(host)).toHaveLength(enDefaults.length)
  })

  it("supports creating, updating, deleting all without resurrecting presets, and restoring defaults", () => {
    const { host } = createPrefHost()
    const invalidName = saveChatQuickCommand(host, { name: "   ", content: "正文" })
    expect(invalidName.ok).toBe(false)
    const invalidContent = saveChatQuickCommand(host, { name: "标题", content: "  " })
    expect(invalidContent.ok).toBe(false)

    const created = saveChatQuickCommand(host, { name: "  翻译摘要  ", content: "  请翻译为中文。  " })
    expect(created.ok).toBe(true)
    expect(created.command?.name).toBe("翻译摘要")
    expect(created.command?.content).toBe("请翻译为中文。")

    const updated = saveChatQuickCommand(host, {
      id: created.command!.id,
      name: "精译摘要",
      content: "请逐句翻译摘要并保留术语。",
    })
    expect(updated.ok).toBe(true)
    expect(updated.commands.find(item => item.id === created.command!.id)?.name).toBe("精译摘要")

    for (const command of readChatQuickCommands(host)) {
      const removed = deleteChatQuickCommand(host, command.id)
      expect(removed.ok).toBe(true)
    }
    expect(readChatQuickCommands(host)).toEqual([])

    const restored = restoreDefaultChatQuickCommands(host)
    expect(restored.ok).toBe(true)
    expect(restored.commands.length).toBeGreaterThanOrEqual(3)
  })

  it("enforces the maximum quick command count and keeps manager/reader expanded states independent", () => {
    const { host, store } = createPrefHost()
    const full = Array.from({ length: MAX_QUICK_COMMANDS }, (_, index) => ({
      id: `cmd-${index}`,
      name: `指令 ${index}`,
      content: `内容 ${index}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }))
    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify({ version: 1, commands: full }))
    const overflow = saveChatQuickCommand(host, { name: "超限", content: "内容" })
    expect(overflow.ok).toBe(false)
    expect(overflow.error).toContain(String(MAX_QUICK_COMMANDS))

    expect(readChatQuickCommandsExpanded(host, "manager")).toBe(false)
    expect(readChatQuickCommandsExpanded(host, "reader")).toBe(false)
    saveChatQuickCommandsExpanded(host, "manager", true)
    expect(readChatQuickCommandsExpanded(host, "manager")).toBe(true)
    expect(readChatQuickCommandsExpanded(host, "reader")).toBe(false)
    expect(store.get(CHAT_QUICK_COMMANDS_EXPANDED_MANAGER_PREF_KEY)).toBe(true)
    expect(store.get(CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY)).toBeUndefined()
  })

  it("preserves command data and the latest collection when writing a relative move", () => {
    const { host, store } = createPrefHost()
    const [first, second, third, fourth] = readChatQuickCommands(host)
    const added = saveChatQuickCommand(host, { name: "图表", content: "解释图表。" }).command!

    expect(moveChatQuickCommand(host, first.id, second.id, "before").ok).toBe(true)
    const originalPayload = store.get(CHAT_QUICK_COMMANDS_PREF_KEY)
    expect(moveChatQuickCommand(host, fourth.id, "deleted", "after")).toMatchObject({ ok: false })
    expect(store.get(CHAT_QUICK_COMMANDS_PREF_KEY)).toBe(originalPayload)

    expect(moveChatQuickCommand(host, first.id, fourth.id, "after").ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([second, third, fourth, first, added])
    expect(moveChatQuickCommand(host, added.id, second.id, "before").ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([added, second, third, fourth, first])

    host.Prefs!.set = () => { throw new Error("Preferences unavailable") }
    expect(moveChatQuickCommand(host, first.id, added.id, "before")).toMatchObject({
      ok: false,
      commands: [added, second, third, fourth, first],
    })
    expect(readChatQuickCommands(host)).toEqual([added, second, third, fourth, first])
  })

  it("assigns stable, unique IDs to older records so they can be reordered", () => {
    const { host, store } = createPrefHost()
    store.set(CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify([
      { name: "第一条", content: "旧版指令" },
      { id: "qcmd-recovered-1", name: "第二条", content: "旧版指令" },
      { id: "qcmd-recovered-1", name: "第三条", content: "旧版指令" },
    ]))
    const [first, second, third] = readChatQuickCommands(host)
    expect(new Set([first.id, second.id, third.id])).toHaveProperty("size", 3)
    expect(second.id).toBe("qcmd-recovered-1")
    expect(moveChatQuickCommand(host, first.id, third.id, "after").ok).toBe(true)
    expect(readChatQuickCommands(host)).toEqual([second, third, first])
  })

  it("fills empty drafts and appends to existing drafts with a blank line", () => {
    expect(applyQuickCommandToDraft("", "总结核心贡献")).toBe("总结核心贡献")
    expect(applyQuickCommandToDraft("   \n ", "总结核心贡献")).toBe("总结核心贡献")
    expect(applyQuickCommandToDraft("已有的草稿", "总结核心贡献")).toBe("已有的草稿\n\n总结核心贡献")
    expect(applyQuickCommandToDraft("已有的草稿\n\n", "总结核心贡献")).toBe("已有的草稿\n\n总结核心贡献")
  })
})

describe("chat quick commands shared UI", () => {
  it("updates collapsed and expanded command order together when the shared library is reordered", () => {
    const { host } = createPrefHost()
    const manager = mountSurface(host, "manager", "jadense")
    const reader = mountSurface(host, "reader", "reader")
    reader.dock.querySelector<HTMLButtonElement>("[data-quick-commands-toggle]")!.click()
    const [first, second, third, fourth] = readChatQuickCommands(host)

    expect(moveChatQuickCommand(host, first.id, fourth.id, "after").ok).toBe(true)
    const expected = [second.id, third.id, fourth.id, first.id]
    expect(Array.from(manager.dock.querySelectorAll<HTMLElement>(".jdx-quick-command-chip"), node => node.dataset.commandId)).toEqual(expected)
    expect(Array.from(reader.dock.querySelectorAll<HTMLElement>(".jdx-quick-command-row"), node => node.dataset.commandId)).toEqual(expected)

    manager.cleanup()
    reader.cleanup()
  })

  it("starts collapsed above composer, expands independently per surface, and inserts/appends prompts on click", () => {
    const { host } = createPrefHost()
    const manager = mountSurface(host, "manager", "jadense")
    const reader = mountSurface(host, "reader", "reader-1")

    const managerWrap = manager.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!
    const readerWrap = reader.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!
    const managerForm = manager.dock.querySelector<HTMLElement>("#jadense-chat-form")!
    expect(managerWrap.compareDocumentPosition(managerForm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(managerWrap.dataset.expanded).toBe("false")
    expect(readerWrap.dataset.expanded).toBe("false")

    // 使用 SVG chevron，不包含任何文本 chevron 字符
    expect(managerWrap.querySelector("svg.jdx-quick-commands-chevron")).not.toBeNull()
    expect(managerWrap.textContent).not.toMatch(/[><›‹»«⌄▾▸]/)

    // 收起状态直接横向展示标题胶囊，可点击填入且支持鼠标滚轮横向滚动
    expect(managerWrap.dataset.hasStrip).toBe("true")
    const strip = managerWrap.querySelector<HTMLElement>(".jdx-quick-commands-strip")!
    expect(strip.hidden).toBe(false)
    expect(strip.querySelectorAll(".jdx-quick-command-chip").length).toBeGreaterThanOrEqual(4)
    expect(managerWrap.querySelector(".jdx-quick-commands-body")?.children).toHaveLength(0)

    let inputEvents = 0
    manager.input.addEventListener("input", () => { inputEvents += 1 })
    strip.querySelector<HTMLButtonElement>(".jdx-quick-command-chip")!.click()
    expect(manager.input.value).toContain("核心贡献")
    expect(inputEvents).toBe(1)
    expect(document.activeElement).toBe(manager.input)

    // 模拟横向溢出时的纵向滚轮事件 -> 转为横向滚动 scrollLeft
    Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 480 })
    Object.defineProperty(strip, "clientWidth", { configurable: true, value: 200 })
    const scrollEvent = new WheelEvent("wheel", { deltaY: 80, cancelable: true })
    strip.dispatchEvent(scrollEvent)
    expect(scrollEvent.defaultPrevented).toBe(true)
    expect(strip.scrollLeft).toBe(80)

    // 仅展开工作台，阅读器侧边栏保持收起；展开后隐藏收起胶囊条并直接展示完整指令列表
    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-toggle]")!.click()
    expect(managerWrap.dataset.expanded).toBe("true")
    expect(readerWrap.dataset.expanded).toBe("false")
    expect(strip.hidden).toBe(true)
    expect(strip.children).toHaveLength(0)

    // 已有草稿时在展开列表点击第二条指令会换行追加
    const secondRowUse = managerWrap.querySelectorAll<HTMLButtonElement>(".jdx-quick-command-row-use")[1]!
    secondRowUse.click()
    expect(manager.input.value).toContain("\n\n")
    expect(manager.input.value).toContain("局限性")
    expect(inputEvents).toBe(2)

    manager.cleanup()
    reader.cleanup()
  })

  it("supports creating, editing, inline-confirmed deleting, and cross-surface real-time sync", () => {
    const { host, observers } = createPrefHost()
    const manager = mountSurface(host, "manager", "jadense")
    const reader = mountSurface(host, "reader", "reader-2")

    const managerWrap = manager.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!
    const readerWrap = reader.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!

    // 在工作台收起态直接点同一行的「新建」打开独立模态弹窗 -> 保存后实时同步到阅读器收起胶囊条
    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-new]")!.click()
    const createDialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    expect(createDialog).not.toBeNull()
    expect(createDialog.getAttribute("role")).toBe("dialog")
    expect(createDialog.getAttribute("aria-modal")).toBe("true")
    expect(managerWrap.contains(createDialog)).toBe(false)
    const nameInput = createDialog.querySelector<HTMLInputElement>("input")!
    const contentInput = createDialog.querySelector<HTMLTextAreaElement>("textarea")!
    nameInput.value = "提炼图表结论"
    contentInput.value = "请提取文中所有主要图表对应的关键数据结论。"
    createDialog.querySelector<HTMLFormElement>("form")!.requestSubmit()
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()

    expect(Array.from(managerWrap.querySelectorAll(".jdx-quick-command-chip")).map(n => n.textContent)).toContain("提炼图表结论")
    expect(Array.from(readerWrap.querySelectorAll(".jdx-quick-command-chip")).map(n => n.textContent)).toContain("提炼图表结论")

    // 在阅读器展开列表后直接通过独立弹窗编辑该指令 -> 同步回工作台
    readerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-toggle]")!.click()
    const editButtons = Array.from(readerWrap.querySelectorAll<HTMLButtonElement>('button[data-action="edit"]'))
    const targetEdit = editButtons[editButtons.length - 1]!
    targetEdit.click()
    const editDialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    expect(editDialog).not.toBeNull()
    expect(readerWrap.contains(editDialog)).toBe(false)
    const readerName = editDialog.querySelector<HTMLInputElement>("input")!
    const readerContent = editDialog.querySelector<HTMLTextAreaElement>("textarea")!
    expect(readerName.value).toBe("提炼图表结论")
    readerName.value = "提取图表数据"
    readerContent.value = "请用表格汇总文中核心图表与数值。"
    editDialog.querySelector<HTMLFormElement>("form")!.requestSubmit()
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()

    expect(Array.from(managerWrap.querySelectorAll(".jdx-quick-command-chip")).map(n => n.textContent)).toContain("提取图表数据")

    // 删除需内联确认，默认聚焦取消，Escape 取消删除，确认删除后同步双方
    const deleteButtons = Array.from(readerWrap.querySelectorAll<HTMLButtonElement>('button[data-action="delete"]'))
    const targetDelete = deleteButtons[deleteButtons.length - 1]!
    targetDelete.click()
    const cancelBtn = readerWrap.querySelector<HTMLButtonElement>('button[data-action="cancel-delete"]')!
    expect(document.activeElement).toBe(cancelBtn)
    cancelBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(readerWrap.querySelector('button[data-action="confirm-delete"]')).toBeNull()

    Array.from(readerWrap.querySelectorAll<HTMLButtonElement>('button[data-action="delete"]')).at(-1)!.click()
    readerWrap.querySelector<HTMLButtonElement>('button[data-action="confirm-delete"]')!.click()
    expect(Array.from(managerWrap.querySelectorAll(".jdx-quick-command-chip")).map(n => n.textContent)).not.toContain("提取图表数据")

    manager.cleanup()
    reader.cleanup()
    expect(observers.size).toBe(0)
  })

  it("reports a clear notice when chat input is disabled and localizes UI in English", () => {
    initializeUiLocale({ locale: "en-US" })
    const { host } = createPrefHost()
    const manager = mountSurface(host, "manager", "jadense")
    const wrap = manager.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!
    expect(wrap.querySelector(".jdx-quick-commands-toggle-label")?.textContent).toBe("Quick commands")

    manager.input.disabled = true
    wrap.querySelector<HTMLButtonElement>(".jdx-quick-command-chip")!.click()
    expect(manager.input.value).toBe("")
    expect(wrap.querySelector(".jdx-quick-commands-status")?.textContent).toContain("Configure or connect a chat model")

    manager.cleanup()
  })

  it("handles empty state restore, Escape cancel, Ctrl+Enter submit, and remote deletion while editing", () => {
    const { host } = createPrefHost()
    const manager = mountSurface(host, "manager", "jadense")
    const reader = mountSurface(host, "reader", "reader-3")
    const managerWrap = manager.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!
    const readerWrap = reader.dock.querySelector<HTMLElement>("[data-chat-quick-commands]")!

    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-toggle]")!.click()
    readerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-toggle]")!.click()

    // 弹窗内校验空输入、Ctrl+Enter 保存新指令，Escape 及点击遮罩关闭弹窗
    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-new]")!.click()
    let dialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    dialog.querySelector<HTMLFormElement>("form")!.requestSubmit()
    expect(dialog.querySelector(".jdx-quick-command-dialog-status")?.textContent).toContain("名称")
    const nameInput = dialog.querySelector<HTMLInputElement>("input")!
    const contentInput = dialog.querySelector<HTMLTextAreaElement>("textarea")!
    nameInput.value = "速览公式"
    contentInput.value = "请解释本文核心公式的符号含义。"
    contentInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()
    expect(Array.from(managerWrap.querySelectorAll(".jdx-quick-command-row-name")).map(n => n.textContent)).toContain("速览公式")

    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-new]")!.click()
    dialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    dialog.querySelector<HTMLInputElement>("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()

    managerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-new]")!.click()
    dialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    dialog.querySelector<HTMLElement>(".jdx-quick-command-dialog-backdrop")!.click()
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()

    // 在工作台弹窗进入编辑态时，另一窗口删除该指令应关闭弹窗并提示
    const lastEdit = Array.from(managerWrap.querySelectorAll<HTMLButtonElement>('button[data-action="edit"]')).at(-1)!
    const targetId = lastEdit.dataset.commandId!
    lastEdit.click()
    expect(document.querySelector("[data-quick-command-dialog]")).not.toBeNull()
    deleteChatQuickCommand(host, targetId)
    expect(document.querySelector("[data-quick-command-dialog]")).toBeNull()
    expect(managerWrap.querySelector(".jdx-quick-commands-status")?.textContent).toContain("已被删除")

    // 清空所有指令后展示空状态，并可一键恢复示例指令
    for (const item of readChatQuickCommands(host)) deleteChatQuickCommand(host, item.id)
    expect(readerWrap.querySelector(".jdx-quick-commands-empty")).not.toBeNull()
    readerWrap.querySelector<HTMLButtonElement>("[data-quick-commands-restore]")!.click()
    expect(readerWrap.querySelectorAll(".jdx-quick-command-row").length).toBeGreaterThanOrEqual(3)

    manager.cleanup()
    reader.cleanup()
  })
})

describe("quick command settings", () => {
  function mountSettings(host: ZoteroLike) {
    const settings = document.createElement("div")
    document.body.append(settings)
    const cleanup = bindChatQuickCommandSettings(settings, host)
    const rows = () => Array.from(settings.querySelectorAll<HTMLElement>(".jdx-quick-command-row"))
    return { settings, cleanup, rows }
  }

  it("handles mixed selection, select all, clear and confirmed deletion with one synchronized write", () => {
    const { host } = createPrefHost()
    const { settings, rows, cleanup } = mountSettings(host)
    const other = mountSettings(host)
    const reader = mountSurface(host, "reader", "bulk-reader")
    const [first, second, third, fourth] = readChatQuickCommands(host)
    const writes = vi.fn()
    host.Prefs!.registerObserver!(CHAT_QUICK_COMMANDS_PREF_KEY, writes, true)
    const selectAll = settings.querySelector<HTMLInputElement>('[data-action="select-all"]')!
    const button = (name: string) => settings.querySelector<HTMLButtonElement>(`button[data-action="${name}"]`)!
    const selectRow = (index: number) => rows()[index].querySelector<HTMLInputElement>('[data-action="select-command"]')!

    expect(button("delete-selected").disabled).toBe(true)
    selectRow(0).click()
    expect(selectAll.indeterminate).toBe(true)
    selectAll.click()
    expect(selectAll.checked).toBe(true)
    expect(rows().every(row => row.querySelector<HTMLInputElement>("input")!.checked)).toBe(true)
    button("clear-selection").click()
    expect(selectAll.checked).toBe(false)
    expect(document.activeElement).toBe(selectAll)

    selectRow(0).click()
    selectRow(2).click()
    button("delete-selected").click()
    expect(document.activeElement).toBe(button("cancel-delete-selected"))
    button("cancel-delete-selected").click()
    expect(document.activeElement).toBe(button("delete-selected"))
    expect(selectAll.indeterminate).toBe(true)
    expect(writes).not.toHaveBeenCalled()
    expect(readChatQuickCommands(host)).toEqual([first, second, third, fourth])

    button("delete-selected").click()
    button("confirm-delete-selected").click()
    expect(writes).toHaveBeenCalledTimes(1)
    expect(readChatQuickCommands(host)).toEqual([second, fourth])
    expect(other.rows().map(row => row.dataset.commandId)).toEqual([second.id, fourth.id])
    expect(Array.from(reader.dock.querySelectorAll<HTMLElement>(".jdx-quick-command-chip"), chip => chip.dataset.commandId)).toEqual([second.id, fourth.id])
    expect(button("delete-selected").disabled).toBe(true)
    expect(selectAll.indeterminate).toBe(false)
    expect(document.activeElement).toBe(selectAll)
    cleanup()
    other.cleanup()
    reader.cleanup()
  })

  it("copies selected commands in their current list order with the original line breaks", async () => {
    const { host } = createPrefHost()
    const [first, second] = readChatQuickCommands(host)
    const content = "第一行\n\n第二行"
    saveChatQuickCommand(host, { id: second.id, name: second.name, content })
    const { settings, rows, cleanup } = mountSettings(host)
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    try {
      for (const index of [1, 0]) {
        rows()[index].querySelector<HTMLInputElement>('[data-action="select-command"]')!.click()
      }
      moveChatQuickCommand(host, second.id, first.id, "before")
      settings.querySelector<HTMLButtonElement>('[data-action="copy-selected"]')!.click()
      expect(writeText.mock.calls).toEqual([[`${second.name}\n${content}\n\n${first.name}\n${first.content}`]])
      await vi.waitFor(() => expect(settings.querySelector('[role="status"]')?.textContent).toContain("已复制 2 条"))
    } finally {
      vi.unstubAllGlobals()
      cleanup()
    }
  })

  it("closes an outdated bulk confirmation when a selected command disappears elsewhere", () => {
    const { host } = createPrefHost()
    const [first, second] = readChatQuickCommands(host)
    const { settings, rows, cleanup } = mountSettings(host)
    rows()[0].querySelector<HTMLInputElement>('[data-action="select-command"]')!.click()
    rows()[1].querySelector<HTMLInputElement>('[data-action="select-command"]')!.click()
    settings.querySelector<HTMLButtonElement>('[data-action="delete-selected"]')!.click()
    const confirmation = settings.querySelector<HTMLElement>(".jdx-quick-command-bulk-confirm")!
    expect(confirmation.hidden).toBe(false)

    deleteChatQuickCommand(host, first.id)
    expect(confirmation.hidden).toBe(true)
    expect(document.activeElement).toBe(settings.querySelector('[data-action="select-all"]'))
    expect(rows()[0].querySelector<HTMLInputElement>('[data-action="select-command"]')!.checked).toBe(true)
    expect(readChatQuickCommands(host)[0]).toEqual(second)
    cleanup()
  })

  it("reorders with the keyboard, keeps handle focus, and updates the chat without changing its expansion", () => {
    const { host, store } = createPrefHost()
    const { dock, cleanup: cleanupReader } = mountSurface(host, "reader", "test-reader")
    const { settings, cleanup, rows } = mountSettings(host)
    const [first, second] = readChatQuickCommands(host)
    const handle = rows()[1].querySelector<HTMLButtonElement>('button[data-action="reorder"]')!
    handle.focus()
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }))

    expect(rows().map(row => row.dataset.commandId).slice(0, 2)).toEqual([second.id, first.id])
    expect(document.activeElement).toBe(rows()[0].querySelector('button[data-action="reorder"]'))
    expect(dock.querySelector(".jdx-quick-command-chip")?.textContent).toBe(second.name)
    expect(store.has(CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY)).toBe(false)
    expect(settings.querySelector('[role="status"]')?.textContent).toContain("移至第 1 项")
    cleanup()
    cleanupReader()
  })

  it("uses the drop position to reorder and clears indicators when a drag is cancelled", () => {
    const { host } = createPrefHost()
    const { settings, cleanup, rows } = mountSettings(host)
    const [first, second, third] = readChatQuickCommands(host)
    const [source, , target] = rows()
    target.getBoundingClientRect = () => new DOMRect(0, 100, 500, 40)
    const handle = source.querySelector<HTMLButtonElement>('button[data-action="reorder"]')!
    const dataTransfer = { setData() {}, effectAllowed: "", dropEffect: "" }
    function drag(element: HTMLElement, type: string, clientY = 0) {
      const event = new MouseEvent(type, { clientY, bubbles: true, cancelable: true })
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer })
      element.dispatchEvent(event)
    }

    drag(handle, "dragstart")
    drag(target, "dragover", 109)
    expect(target.dataset.dropPlacement).toBe("before")
    drag(handle, "dragend")
    expect(settings.querySelector("[data-drop-placement], [data-dragging]")).toBeNull()
    expect(readChatQuickCommands(host)[0].id).toBe(first.id)

    drag(handle, "dragstart")
    drag(target, "dragover", 131)
    expect(target.dataset.dropPlacement).toBe("after")
    drag(target, "drop", 131)
    expect(readChatQuickCommands(host).slice(0, 3).map(command => command.id)).toEqual([second.id, third.id, first.id])
    expect(settings.querySelector("[data-drop-placement], [data-dragging]")).toBeNull()
    cleanup()
  })

  it("preserves an open command draft when another view reorders the library", () => {
    const { host } = createPrefHost()
    const { cleanup, rows } = mountSettings(host)
    const [first, second] = readChatQuickCommands(host)
    rows()[0].querySelector<HTMLButtonElement>('button[data-action="edit"]')!.click()
    const dialog = document.querySelector<HTMLElement>("[data-quick-command-dialog]")!
    const input = dialog.querySelector<HTMLTextAreaElement>("textarea")!
    const draft = "Line one\nLine two"
    input.value = draft
    input.focus()
    moveChatQuickCommand(host, first.id, second.id, "after")
    expect(rows()[1].dataset.commandId).toBe(first.id)
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe(draft)
    dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    const preview = rows()[1].querySelector(".jdx-quick-command-row-preview")!
    expect(preview.previousElementSibling?.textContent).toBe(first.name)
    expect(preview.textContent).toBe("Line one Line two")
    expect(preview.parentElement?.title).toBe(`${first.name}\n${draft}`)
    cleanup()
  })
})
