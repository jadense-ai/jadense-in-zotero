/**
 * AI 对话快捷指令存储层：工作台与阅读器侧边栏共享同一份指令库，
 * 展开/收起状态按界面独立持久化，偏好不可用时降级为内置示例且不阻断对话。
 */
import type { ZoteroLike } from "./runtime"
import { uiText } from "./ui-preferences"

export const CHAT_QUICK_COMMANDS_PREF_KEY = "extensions.jadenseInZotero.chatQuickCommands"
export const CHAT_QUICK_COMMANDS_EXPANDED_MANAGER_PREF_KEY = "extensions.jadenseInZotero.chatQuickCommandsExpandedManager"
export const CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY = "extensions.jadenseInZotero.chatQuickCommandsExpandedReader"

export const MAX_QUICK_COMMANDS = 50
export const MAX_QUICK_COMMAND_NAME_LENGTH = 60
export const MAX_QUICK_COMMAND_CONTENT_LENGTH = 4000
const CHAT_COMPOSER_MAX_LENGTH = 20_000
const STORE_VERSION = 1 as const

export type ChatQuickCommandSurface = "manager" | "reader"

export type ChatQuickCommand = {
  id: string
  name: string
  content: string
  createdAt: string
  updatedAt: string
}

export type ChatQuickCommandDraft = {
  id?: string
  name: string
  content: string
}

export type ChatQuickCommandMutationResult = {
  ok: boolean
  commands: ChatQuickCommand[]
  command?: ChatQuickCommand
  error?: string
}

type StoredQuickCommandsPayload = {
  version: typeof STORE_VERSION
  commands: ChatQuickCommand[]
}

const DEFAULT_TIMESTAMP = "2026-01-01T00:00:00.000Z"

function prefKeyForExpanded(surface: ChatQuickCommandSurface): string {
  return surface === "reader"
    ? CHAT_QUICK_COMMANDS_EXPANDED_READER_PREF_KEY
    : CHAT_QUICK_COMMANDS_EXPANDED_MANAGER_PREF_KEY
}

function readPref(host: ZoteroLike | null | undefined, key: string): unknown {
  try {
    return host?.Prefs?.get(key, true)
  } catch {
    return undefined
  }
}

function writePref(host: ZoteroLike | null | undefined, key: string, value: string | boolean): boolean {
  if (!host?.Prefs?.set) return false
  try {
    host.Prefs.set(key, value, true)
    return true
  } catch {
    return false
  }
}

function createCommandId(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return random ? `qcmd-${random}` : `qcmd-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`
}

function normalizeText(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
}

function normalizeTimestamp(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback
  const trimmed = value.trim()
  return trimmed && Number.isFinite(Date.parse(trimmed)) ? trimmed : fallback
}

/** 未曾保存自定义偏好时提供的科研阅读示例指令；随当前启动语言展示。 */
export function defaultChatQuickCommands(): ChatQuickCommand[] {
  return [
    {
      id: "preset-core-contributions",
      name: uiText("总结核心贡献", "Core contributions"),
      content: uiText(
        "请简明总结这篇论文的研究问题、核心方法、主要实验发现与核心贡献。",
        "Summarize this paper's research problem, core methodology, key empirical findings, and main contributions concisely.",
      ),
      createdAt: DEFAULT_TIMESTAMP,
      updatedAt: DEFAULT_TIMESTAMP,
    },
    {
      id: "preset-method-limitations",
      name: uiText("方法与局限", "Methods & limitations"),
      content: uiText(
        "请梳理这篇论文的实验设计与评估指标，并指出其主要假设、边界条件和局限性。",
        "Outline this paper's experimental design and evaluation metrics, and identify its key assumptions, boundaries, and limitations.",
      ),
      createdAt: DEFAULT_TIMESTAMP,
      updatedAt: DEFAULT_TIMESTAMP,
    },
    {
      id: "preset-explain-plain",
      name: uiText("通俗解释", "Explain simply"),
      content: uiText(
        "请用通俗易懂的语言解释这篇文献的核心思想和关键概念，尽量结合具体例子说明。",
        "Explain the central ideas and key concepts of this paper in plain language, using concrete examples where helpful.",
      ),
      createdAt: DEFAULT_TIMESTAMP,
      updatedAt: DEFAULT_TIMESTAMP,
    },
    {
      id: "preset-critique-ideas",
      name: uiText("批判与延伸", "Critique & next steps"),
      content: uiText(
        "请从审稿人视角评估这篇论文的创新性与论证严密性，并提出 3 个可行的后续研究思路。",
        "Evaluate this paper's novelty and rigor from a reviewer's perspective, and suggest 3 promising follow-up research directions.",
      ),
      createdAt: DEFAULT_TIMESTAMP,
      updatedAt: DEFAULT_TIMESTAMP,
    },
  ]
}

function parseStoredCommands(raw: unknown): ChatQuickCommand[] | null {
  if (typeof raw !== "string" || !raw.trim()) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { commands?: unknown }).commands)
      ? (parsed as { commands: unknown[] }).commands
      : null
  if (!list) return null

  const records = list.filter((item): item is Record<string, unknown> =>
    !!item && typeof item === "object" && !Array.isArray(item),
  )
  const reservedIds = new Set(records.map(record => normalizeText(record.id, 120)))
  let recoveredId = 0
  const seen = new Set<string>()
  const commands: ChatQuickCommand[] = []
  for (const record of records) {
    const name = normalizeText(record.name, MAX_QUICK_COMMAND_NAME_LENGTH)
    const content = normalizeText(record.content, MAX_QUICK_COMMAND_CONTENT_LENGTH)
    if (!name || !content) continue
    let id = normalizeText(record.id, 120)
    if (!id || seen.has(id)) {
      // Older records need stable IDs between rendering and the next mutation.
      do {
        id = `qcmd-recovered-${++recoveredId}`
      } while (reservedIds.has(id))
    }
    seen.add(id)
    const createdAt = normalizeTimestamp(record.createdAt, DEFAULT_TIMESTAMP)
    const updatedAt = normalizeTimestamp(record.updatedAt, createdAt)
    commands.push({ id, name, content, createdAt, updatedAt })
    if (commands.length >= MAX_QUICK_COMMANDS) break
  }
  return commands
}

/** 读取共享快捷指令；用户已保存过（含清空全部）时不再复活内置示例。 */
export function readChatQuickCommands(host: ZoteroLike | null | undefined): ChatQuickCommand[] {
  const stored = parseStoredCommands(readPref(host, CHAT_QUICK_COMMANDS_PREF_KEY))
  return stored ?? defaultChatQuickCommands()
}

function persistCommands(host: ZoteroLike | null | undefined, commands: ChatQuickCommand[]): boolean {
  const payload: StoredQuickCommandsPayload = {
    version: STORE_VERSION,
    commands: commands.slice(0, MAX_QUICK_COMMANDS),
  }
  return writePref(host, CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify(payload))
}

/** 新建或更新快捷指令并立即写入共享偏好。 */
export function saveChatQuickCommand(
  host: ZoteroLike | null | undefined,
  draft: ChatQuickCommandDraft,
  now = new Date().toISOString(),
): ChatQuickCommandMutationResult {
  const current = readChatQuickCommands(host)
  const name = normalizeText(draft.name, MAX_QUICK_COMMAND_NAME_LENGTH)
  const content = normalizeText(draft.content, MAX_QUICK_COMMAND_CONTENT_LENGTH)
  if (!name) {
    return { ok: false, commands: current, error: uiText("请填写快捷指令名称。", "Enter a name for the quick command.") }
  }
  if (!content) {
    return { ok: false, commands: current, error: uiText("请填写快捷指令内容。", "Enter the prompt content for the quick command.") }
  }

  const targetId = draft.id?.trim() || ""
  const existingIndex = targetId ? current.findIndex(item => item.id === targetId) : -1
  let next: ChatQuickCommand[]
  let savedCommand: ChatQuickCommand

  if (existingIndex >= 0) {
    const previous = current[existingIndex]
    savedCommand = {
      ...previous,
      name,
      content,
      updatedAt: now,
    }
    next = [...current]
    next[existingIndex] = savedCommand
  } else {
    if (current.length >= MAX_QUICK_COMMANDS) {
      return {
        ok: false,
        commands: current,
        error: uiText(`最多可保存 ${MAX_QUICK_COMMANDS} 条快捷指令。`, `You can save up to ${MAX_QUICK_COMMANDS} quick commands.`),
      }
    }
    savedCommand = {
      id: createCommandId(),
      name,
      content,
      createdAt: now,
      updatedAt: now,
    }
    next = [...current, savedCommand]
  }

  if (!persistCommands(host, next)) {
    return {
      ok: false,
      commands: current,
      error: uiText("暂时无法保存快捷指令，请重试。", "Could not save quick commands. Please try again."),
    }
  }
  return { ok: true, commands: next, command: savedCommand }
}

export function moveChatQuickCommand(
  host: ZoteroLike | null | undefined,
  commandId: string,
  targetId: string,
  placement: "before" | "after",
): ChatQuickCommandMutationResult {
  const current = readChatQuickCommands(host)
  const sourceIndex = current.findIndex(command => command.id === commandId)
  const targetIndex = current.findIndex(command => command.id === targetId)
  if (sourceIndex < 0 || targetIndex < 0) {
    return {
      ok: false,
      commands: current,
      error: uiText("快捷指令列表已更新，请重新排序。", "The quick command list changed. Try moving the command again."),
    }
  }

  const command = current[sourceIndex]
  const insertionIndex = targetIndex + (placement === "after" ? 1 : 0) - (sourceIndex < targetIndex ? 1 : 0)
  if (sourceIndex === targetIndex || sourceIndex === insertionIndex) return { ok: true, commands: current, command }

  const next = [...current]
  next.splice(sourceIndex, 1)
  next.splice(insertionIndex, 0, command)
  if (!persistCommands(host, next)) {
    return {
      ok: false,
      commands: current,
      error: uiText("暂时无法保存指令顺序，请重试。", "Could not save the command order. Please try again."),
    }
  }
  return { ok: true, commands: next, command }
}

/** 删除单条快捷指令；即使删空也保留空集合，避免重载后恢复示例。 */
export function deleteChatQuickCommand(
  host: ZoteroLike | null | undefined,
  id: string,
): ChatQuickCommandMutationResult {
  return deleteCommands(host, [id], uiText("暂时无法删除快捷指令，请重试。", "Could not delete the quick command. Please try again."))
}

/** 一次写入删除所选指令，保留其余指令的顺序。 */
export function deleteChatQuickCommands(
  host: ZoteroLike | null | undefined,
  ids: Iterable<string>,
): ChatQuickCommandMutationResult {
  return deleteCommands(host, ids, uiText("暂时无法删除所选快捷指令，请重试。", "Could not delete the selected commands. Please try again."))
}

function deleteCommands(
  host: ZoteroLike | null | undefined,
  ids: Iterable<string>,
  error: string,
): ChatQuickCommandMutationResult {
  const selected = new Set(ids)
  const current = readChatQuickCommands(host)
  const next = current.filter(item => !selected.has(item.id))
  if (next.length === current.length) return { ok: true, commands: current }
  if (!persistCommands(host, next)) {
    return { ok: false, commands: current, error }
  }
  return { ok: true, commands: next }
}

/** 恢复内置示例指令并写入偏好，同步到所有已打开的对话界面。 */
export function restoreDefaultChatQuickCommands(host: ZoteroLike | null | undefined): ChatQuickCommandMutationResult {
  const defaults = defaultChatQuickCommands()
  if (!persistCommands(host, defaults)) {
    return {
      ok: false,
      commands: readChatQuickCommands(host),
      error: uiText("暂时无法恢复示例指令，请重试。", "Could not restore example commands. Please try again."),
    }
  }
  return { ok: true, commands: defaults }
}

export function readChatQuickCommandsExpanded(
  host: ZoteroLike | null | undefined,
  surface: ChatQuickCommandSurface,
): boolean {
  return readPref(host, prefKeyForExpanded(surface)) === true
}

export function saveChatQuickCommandsExpanded(
  host: ZoteroLike | null | undefined,
  surface: ChatQuickCommandSurface,
  expanded: boolean,
): boolean {
  return writePref(host, prefKeyForExpanded(surface), expanded)
}

/** 订阅指令库及当前表面展开状态变更；返回幂等清理函数。 */
export function observeChatQuickCommands(
  host: ZoteroLike | null | undefined,
  surface: ChatQuickCommandSurface,
  onChange: () => void,
): () => void {
  return observeQuickCommandPrefs(host, [CHAT_QUICK_COMMANDS_PREF_KEY, prefKeyForExpanded(surface)], onChange)
}

export function observeChatQuickCommandLibrary(
  host: ZoteroLike | null | undefined,
  onChange: () => void,
): () => void {
  return observeQuickCommandPrefs(host, [CHAT_QUICK_COMMANDS_PREF_KEY], onChange)
}

function observeQuickCommandPrefs(
  host: ZoteroLike | null | undefined,
  keys: string[],
  onChange: () => void,
): () => void {
  const prefs = host?.Prefs
  if (!prefs?.registerObserver || !prefs.unregisterObserver) return () => {}
  const observers: unknown[] = []
  for (const key of keys) {
    try {
      const id = prefs.registerObserver(key, onChange, true)
      if (id !== undefined) observers.push(id)
    } catch {
      // 单窗口展示仍可用，不阻断对话输入。
    }
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    for (const id of observers) {
      try {
        prefs.unregisterObserver?.(id)
      } catch {
        // 宿主已关闭时忽略清理异常。
      }
    }
  }
}

/** 将快捷指令内容填入当前草稿：空白时直接填充，已有文本时换行追加并遵守输入框长度上限。 */
export function applyQuickCommandToDraft(
  currentValue: string,
  commandContent: string,
  maxLength = CHAT_COMPOSER_MAX_LENGTH,
): string {
  const content = commandContent.trim()
  if (!content) return currentValue
  const trimmedEnd = currentValue.trimEnd()
  const combined = trimmedEnd ? `${trimmedEnd}\n\n${content}` : content
  return combined.slice(0, maxLength)
}
