/**
 * 本文件验证 Zotero 本地对话状态的持久化契约，确保会话不依赖攻玉服务端历史。
 */
import { describe, expect, it } from "vitest"

import {
  addLocalChatSources,
  appendLocalChatMessage,
  createLocalChatSession,
  deleteLocalChatSession,
  readLocalChatState,
  removeLocalChatSource,
  renameLocalChatSession,
  selectLocalChatSession,
  updateLocalChatMessage,
  type LocalChatPreferenceStore,
} from "./local-chat-store"
import { createQuoteSource, normalizeChatSources } from "./research-context"
import { resolveResearchPage } from "./research-presentation"

function preferences(initial?: string): LocalChatPreferenceStore & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>()
  if (initial !== undefined) values.set("extensions.jadenseInZotero.localChatState", initial)
  return {
    values,
    get: (key) => values.get(key),
    set: (key, value) => values.set(key, value),
    clear: (key) => values.delete(key),
  }
}

describe("local Zotero chat store", () => {
  it("supports session CRUD, rename, deletion without stale active id, and guards corrupt storage", () => {
    const prefs = preferences()
    const session = createLocalChatSession(prefs, { id: "session-1", now: "2026-07-12T12:00:00.000Z", title: "论文讨论" })
    appendLocalChatMessage(prefs, session.id, { id: "message-user", role: "user", text: "问题", createdAt: "2026-07-12T12:00:01.000Z" })
    appendLocalChatMessage(prefs, session.id, { id: "message-assistant", role: "assistant", text: "", status: "streaming", createdAt: "2026-07-12T12:00:02.000Z" })
    updateLocalChatMessage(prefs, session.id, "message-assistant", { text: "主要贡献", status: "complete" })
    renameLocalChatSession(prefs, "session-1", "  有界对话标题  ")
    expect(readLocalChatState(prefs)).toMatchObject({
      activeSessionId: "session-1",
      sessions: [{ id: "session-1", title: "有界对话标题", messages: [{ id: "message-user" }, { id: "message-assistant", text: "主要贡献", status: "complete" }] }],
    })
    createLocalChatSession(prefs, { id: "session-2", now: "2026-07-12T12:01:00.000Z" })
    selectLocalChatSession(prefs, "session-1"); deleteLocalChatSession(prefs, "session-1")
    expect(readLocalChatState(prefs)).toMatchObject({ activeSessionId: null, sessions: [{ id: "session-2" }] })

    const corrupt = preferences("not-json")
    expect(readLocalChatState(corrupt)).toEqual({ version: 1, activeSessionId: null, sessions: [] })
    expect(() => createLocalChatSession(corrupt)).toThrow()
    expect(corrupt.values.get("extensions.jadenseInZotero.localChatState")).toBe("not-json")
  })

  it("preserves full long message bodies and oversized v1 history without clipping", () => {
    const prefs = preferences()
    const session = createLocalChatSession(prefs, { id: "truncated" })
    const longText = "首段内容。\n\n".padEnd(20_001, "正文")
    appendLocalChatMessage(prefs, session.id, { id: "answer", role: "assistant", text: longText, status: "streaming", createdAt: "2026-08-31T00:00:00.000Z" })
    const completed = updateLocalChatMessage(prefs, session.id, "answer", { text: longText + "后续流式", status: "complete" })
    expect(completed.sessions[0].messages[0].text).toBe(longText + "后续流式")
    expect(prefs.values.has("extensions.jadenseInZotero.localChatState")).toBe(false)
    expect(readLocalChatState(prefs).sessions[0].messages[0]).toEqual(completed.sessions[0].messages[0])

    const largePrefs = preferences(JSON.stringify({
      version: 1, activeSessionId: "session-0",
      sessions: Array.from({ length: 10 }, (_, s) => ({
        id: `session-${s}`, title: `会话 ${s}`, createdAt: "2026-07-12T12:00:00.000Z", updatedAt: "2026-07-12T12:00:00.000Z",
        messages: Array.from({ length: 60 }, (_, m) => ({ id: `m-${s}-${m}`, role: "user", text: "x", status: "complete", createdAt: "2026-07-12T12:00:00.000Z" })),
      })),
    }))
    selectLocalChatSession(largePrefs, "session-0")
    expect(readLocalChatState(largePrefs).sessions).toHaveLength(10)
    expect(readLocalChatState(largePrefs).sessions[0].messages).toHaveLength(60)
  })

  it("persists, refreshes, and removes sanitized sources per session while keeping v1 compatibility", () => {
    const prefs = preferences()
    createLocalChatSession(prefs, { id: "session-1" }); createLocalChatSession(prefs, { id: "session-2" })
    const [source] = normalizeChatSources([{ kind: "file", itemID: 2, libraryID: 1, itemKey: "PAPER001", title: "Paper", text: "old text", path: "C:\\private\\paper.pdf", token: "not-stored" }])
    addLocalChatSources(prefs, "session-1", [source])
    addLocalChatSources(prefs, "session-1", [{ ...source, text: "new text" }, createQuoteSource(source, { text: "Quote", pageIndex: 4 })])
    const reloaded = readLocalChatState(prefs)
    expect(reloaded.sessions.find(s => s.id === "session-2")?.sources).toEqual([])
    expect(reloaded.sessions.find(s => s.id === "session-1")?.sources).toHaveLength(2)
    expect(JSON.stringify(reloaded)).not.toMatch(/private|not-stored/)
    expect(removeLocalChatSource(prefs, "session-1", source.id).sessions.find(s => s.id === "session-1")?.sources).toMatchObject([{ kind: "quote", text: "Quote" }])

    const legacy = preferences(JSON.stringify({ version: 1, future: true, sessions: [{ id: "legacy", createdAt: "2026-08-01T00:00:00.000Z", messages: [{ id: "old", role: "user", text: "旧对话", createdAt: "2026-08-01T00:00:00.000Z" }] }] }))
    expect(readLocalChatState(legacy).sessions[0]).toMatchObject({ id: "legacy", sources: [], messages: [{ id: "old", text: "旧对话" }] })
  })

  it("persists and sanitizes optional research context while tolerating corrupt or ambiguous legacy records", () => {
    const prefs = preferences()
    createLocalChatSession(prefs, { id: "research-session" })
    const context = { source: { itemID: 2, libraryID: 1, itemKey: "PDF00002", title: "文献", path: "C:\\private\\paper.pdf", token: "not-saved" }, pages: [{ pageIndex: 3, pageLabel: "i", href: "javascript:unexpected()" }] }
    appendLocalChatMessage(prefs, "research-session", { id: "analysis", role: "assistant", text: "解析内容", status: "streaming", createdAt: "2026-08-31T00:00:00.000Z", research: context })
    updateLocalChatMessage(prefs, "research-session", "analysis", { text: "完整解析内容", status: "complete" })
    const first = readLocalChatState(prefs).sessions[0].messages[0]
    expect(resolveResearchPage(first.research, "i")?.pageIndex).toBe(3)
    expect(JSON.stringify(first.research)).not.toMatch(/private|not-saved|href|path|token/)

    const ambiguous = { source: { itemID: 2, libraryID: 1, itemKey: "PDF00002", title: "文献" }, pages: [{ pageIndex: 0, pageLabel: "1" }, { pageIndex: 9, pageLabel: "1" }] }
    const legacy = preferences(JSON.stringify({
      version: 1, sessions: [{ id: "legacy", createdAt: "2026-08-31T00:00:00.000Z", messages: [
        { id: "bad", role: "assistant", text: "正文1", createdAt: "2026-08-31T00:00:00.000Z", research: { source: null, pages: "bad" } },
        { id: "amb", role: "assistant", text: "正文2", createdAt: "2026-08-31T00:00:00.000Z", research: ambiguous },
      ] }],
    }))
    const state = readLocalChatState(legacy)
    expect(state.sessions[0].messages[0].research).toBeUndefined()
    expect(resolveResearchPage(state.sessions[0].messages[1].research, "1")).toBeUndefined()
  })

  it("persists tool call traces, coverage, and ordered timeline parts", () => {
    const prefs = preferences()
    createLocalChatSession(prefs, { id: "tools-session" })
    appendLocalChatMessage(prefs, "tools-session", {
      id: "assistant-1", role: "assistant", text: "Answer", status: "streaming", createdAt: "2026-12-09T00:00:00.000Z",
      toolCalls: [{ id: "c1", tool: "inspect_source", sourceId: "S1", sourceTitle: "Paper", status: "complete", label: "查看", detail: "8 页" }, { id: "", tool: "bad", status: "complete", label: "Invalid" }],
      literatureCoverage: { notice: "覆盖", searchedPages: [], readPages: [{ sourceId: "S1", sourceNumber: 1, title: "Paper", pageIndex: 0, pageLabel: "8785", status: "selection" }], imagePages: [], evidenceTokens: 20, modelRequests: 2, exhausted: false },
    })
    updateLocalChatMessage(prefs, "tools-session", "assistant-1", {
      parts: [{ type: "reasoning", id: "reason", text: "Reasoning", status: "streaming" }, { type: "text", id: "visible", text: "Answer" }],
      evidence: { entries: [] },
    })
    const saved = readLocalChatState(prefs).sessions[0].messages[0]
    expect(saved.toolCalls).toHaveLength(1)
    expect(saved.literatureCoverage?.readPages).toHaveLength(1)
    expect(saved.parts).toHaveLength(2)
    updateLocalChatMessage(prefs, "tools-session", "assistant-1", { status: "complete" })
    expect(readLocalChatState(prefs).sessions[0].messages[0].parts?.[0]).toMatchObject({ status: "interrupted" })
  })
})
