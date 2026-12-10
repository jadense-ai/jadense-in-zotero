import { describe, expect, it, vi } from "vitest"

import {
  managerWindowUrl,
  closeManagerWindow,
  openManagerWindow,
  type ZoteroManagerWindow,
} from "./manager-window"
import type { ZoteroLike } from "./runtime"

describe("manager window helpers", () => {
  it("recovers from dead cached/registry windows, reuses reloaded native windows, and clears cleanly on shutdown", () => {
    for (const property of ["document", "closed"] as const) {
      const dead = { closed: false, document: { readyState: "complete" }, focus: vi.fn(), receiveJadenseContext: vi.fn() }
      const replacement = { closed: false, focus: vi.fn() }
      const openDialog = vi.fn().mockReturnValueOnce(dead).mockReturnValue(replacement)
      const input = { zotero: {}, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } }
      openManagerWindow(input)
      Object.defineProperty(dead, property, { get() { throw new TypeError("Synthetic dead window property") } })
      dead.focus.mockImplementation(() => { throw new TypeError("Synthetic dead window") })
      const action = { kind: "analyze" as const, itemID: 2 }
      expect(openManagerWindow({ ...input, section: "analysis", action })).toBe(true)
      expect(openDialog).toHaveBeenCalledTimes(2)
      expect(openDialog.mock.calls[1][3].actions).toEqual([action])
      expect(dead.receiveJadenseContext).not.toHaveBeenCalled()
    }

    const stale = { closed: false, document: { readyState: "complete" }, focus: vi.fn(), receiveJadenseContext: vi.fn() }
    const current = { closed: false, location: { href: managerWindowUrl({ pluginID: "fixture", rootURI: "" }) }, focus: vi.fn(), receiveJadenseContext: vi.fn() }
    const deadEntry = { get closed(): boolean { throw new TypeError("Synthetic dead registry window") } }
    const openDialog = vi.fn().mockReturnValue(stale)
    const input = { zotero: {}, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } }
    openManagerWindow(input)
    vi.stubGlobal("Services", {
      wm: { getEnumerator: () => { const entries = [deadEntry, current]; return { hasMoreElements: () => entries.length > 0, getNext: () => entries.shift() } } },
    })
    try {
      expect(openManagerWindow({ ...input, action: { kind: "analyze", itemID: 2 } })).toBe(true)
      expect(current.receiveJadenseContext).toHaveBeenCalledOnce()
      expect(stale.receiveJadenseContext).not.toHaveBeenCalled()
      expect(openDialog).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }

    const reloaded = { closed: false, location: { href: "chrome://jadense-in-zotero/content/manager.xhtml?section=chat" }, focus: vi.fn(), receiveJadenseContext: vi.fn() }
    const noOpen = vi.fn(); let read = false
    vi.stubGlobal("Services", { wm: { getEnumerator: () => ({ hasMoreElements: () => !read, getNext: () => { read = true; return reloaded } }) } })
    try {
      openManagerWindow({ zotero: {}, win: { openDialog: noOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" }, section: "analysis", action: { kind: "references", itemID: 2 } })
      expect(noOpen).not.toHaveBeenCalled()
      expect(reloaded.receiveJadenseContext).toHaveBeenCalledWith(expect.objectContaining({ actions: [{ kind: "references", itemID: 2 }] }))
    } finally { vi.unstubAllGlobals() }

    const dying = { closed: false, focus: vi.fn() }, zotero = {}
    const shutdownOpen = vi.fn().mockReturnValueOnce(dying).mockReturnValue({ focus: vi.fn() })
    openManagerWindow({ zotero, win: { openDialog: shutdownOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } })
    Object.defineProperty(dying, "JadenseInZotero", { get() { throw new TypeError("Synthetic dead context") } })
    expect(() => closeManagerWindow(zotero)).not.toThrow()
    expect(openManagerWindow({ zotero, win: { openDialog: shutdownOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } })).toBe(true)
    expect(shutdownOpen).toHaveBeenCalledTimes(2)
  })

  it("recovers focus via host Services and contains focus, diagnostics, and callback failures without replay", () => {
    for (const fault of ["throws", "missing"] as const) {
      const manager = { closed: false, document: { readyState: "complete" }, focus: vi.fn(), receiveJadenseContext: vi.fn(), restore: vi.fn() }
      const openDialog = vi.fn().mockReturnValue(manager), nativeFocus = { focusedWindow: null as unknown }
      Object.defineProperty(nativeFocus, "activeWindow", { get: () => null })
      const input = { zotero: {}, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } }
      openManagerWindow(input)
      if (fault === "throws") manager.focus.mockImplementation(() => { throw new TypeError("Synthetic focus failure") })
      else Object.defineProperty(manager, "focus", { value: undefined })
      vi.stubGlobal("Services", { focus: nativeFocus })
      try {
        expect(openManagerWindow({ ...input, action: { kind: "analyze", itemID: 2 } })).toBe(true)
        expect(nativeFocus.focusedWindow).toBe(manager)
        expect(manager.receiveJadenseContext).toHaveBeenCalledOnce()
        expect(openDialog).toHaveBeenCalledOnce()
        expect(manager.restore).not.toHaveBeenCalled()
      } finally { vi.unstubAllGlobals() }
    }

    const newWin = { closed: false, focus: vi.fn(() => { throw new TypeError("Synthetic focus failure") }) }
    const openDialogNew = vi.fn().mockReturnValue(newWin), openFallback = vi.fn()
    expect(openManagerWindow({ zotero: {}, win: { openDialog: openDialogNew, open: openFallback } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" }, action: { kind: "analyze", itemID: 2 } })).toBe(true)
    expect(openDialogNew).toHaveBeenCalledOnce()
    expect(openFallback).not.toHaveBeenCalled()

    const diagManager = { closed: false, focus: vi.fn(), receiveJadenseContext: vi.fn() }
    const zotero = { __jadenseDiagnostics: { record: vi.fn(() => { throw new Error("Synthetic diagnostic failure") }) } }
    const diagOpen = vi.fn().mockReturnValue(diagManager)
    const diagInput = { zotero, win: { openDialog: diagOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } }
    openManagerWindow(diagInput)
    diagManager.focus.mockImplementation(() => { throw new TypeError("Synthetic focus failure") })
    const badFocus = Object.defineProperty({}, "focusedWindow", { set() { throw new TypeError("Synthetic host focus failure") } })
    vi.stubGlobal("Services", { focus: badFocus })
    try {
      expect(openManagerWindow({ ...diagInput, action: { kind: "analyze", itemID: 2 } })).toBe(true)
      expect(diagManager.receiveJadenseContext).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }

    const receiveJadenseContext = vi.fn(() => { throw new TypeError("Synthetic failure after handoff") })
    const cbManager = { closed: false, focus: vi.fn(), receiveJadenseContext }
    const cbOpen = vi.fn().mockReturnValue(cbManager)
    const cbInput = { zotero: {}, win: { openDialog: cbOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" } }
    openManagerWindow(cbInput)
    expect(openManagerWindow({ ...cbInput, action: { kind: "analyze", itemID: 2 } })).toBe(false)
    expect(receiveJadenseContext).toHaveBeenCalledOnce()
    expect(cbOpen).toHaveBeenCalledOnce()
  })

  it("builds chrome manager URLs across sections/XPI roots and delivers settings targets", () => {
    expect(managerWindowUrl({ pluginID: "plugin@example.com", rootURI: "chrome://jadense-in-zotero/" }, "settings"))
      .toBe("chrome://jadense-in-zotero/content/manager.xhtml?section=settings")
    expect(managerWindowUrl({ pluginID: "plugin@example.com", rootURI: "jar:file:///plugin.xpi!/" }, "settings"))
      .toBe("chrome://jadense-in-zotero/content/manager.xhtml?section=settings")
    expect(managerWindowUrl({ pluginID: "plugin@example.com", rootURI: "chrome://jadense-in-zotero/" }, "migrate"))
      .toBe("chrome://jadense-in-zotero/content/manager.xhtml?section=migrate")
    expect(managerWindowUrl({ pluginID: "plugin@example.com", rootURI: "chrome://jadense-in-zotero/" }, "analysis"))
      .toBe("chrome://jadense-in-zotero/content/manager.xhtml?section=analysis")

    const opened = { closed: false, focus: vi.fn(), receiveJadenseContext: vi.fn() }
    const openDialog = vi.fn().mockReturnValue(opened)
    const input = { zotero: {}, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "fixture", rootURI: "" }, section: "settings-features" as const, focusChatModel: true }
    openManagerWindow(input); openManagerWindow(input)
    const target = expect.objectContaining({ section: "settings-features", focusChatModel: true })
    expect(openDialog.mock.calls[0][3]).toEqual(target)
    expect(opened.receiveJadenseContext).toHaveBeenCalledWith(target)
  })

  it("opens resizable chrome dialogs or falls back to window.open and fits available screen bounds", () => {
    const focus = vi.fn(), openDialog = vi.fn().mockReturnValue({ focus }), zotero: ZoteroLike = {}
    expect(openManagerWindow({ zotero, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "plugin@example.com", rootURI: "chrome://jadense-in-zotero/" }, section: "settings" })).toBe(true)
    expect(openDialog).toHaveBeenCalledWith("chrome://jadense-in-zotero/content/manager.xhtml?section=settings", "jadense-in-zotero-manager", expect.stringContaining("width=1360"), { zotero, section: "settings", pluginID: "plugin@example.com" })
    expect(openDialog.mock.calls[0]?.[2].split(",")).toEqual(expect.arrayContaining(["chrome", "dialog=no", "titlebar", "resizable", "width=1360", "height=860"]))
    expect(focus).toHaveBeenCalled()

    const fallbackOpen = vi.fn().mockReturnValue({ focus: vi.fn() })
    expect(openManagerWindow({ zotero: {}, win: { open: fallbackOpen } as unknown as ZoteroManagerWindow, context: { pluginID: "plugin@example.com", rootURI: "" }, section: "chat" })).toBe(true)
    expect(fallbackOpen).toHaveBeenCalledWith("chrome://jadense-in-zotero/content/manager.xhtml?section=chat", "jadense-in-zotero-manager", expect.stringContaining("width=1360,height=860"))

    for (const method of ["openDialog", "open"] as const) {
      const fn = vi.fn().mockReturnValue({ focus: vi.fn() })
      openManagerWindow({ zotero: {}, win: { [method]: fn, screen: { availWidth: 1024, availHeight: 740 }, outerWidth: 1016, innerWidth: 1000, outerHeight: 608, innerHeight: 569 } as unknown as ZoteroManagerWindow, context: { pluginID: "test", rootURI: "" } })
      expect(fn.mock.calls[0][2]).toContain("width=1008,height=701")
    }

    const noChrome = vi.fn().mockReturnValue({ focus: vi.fn() })
    openManagerWindow({ zotero: {}, win: { openDialog: noChrome, screen: { availWidth: 1024, availHeight: 740 } } as unknown as ZoteroManagerWindow, context: { pluginID: "test", rootURI: "" } })
    expect(noChrome.mock.calls[0][2]).toContain("width=1008,height=700")

    const noScreen = vi.fn().mockReturnValue({ focus: vi.fn() })
    openManagerWindow({ zotero: {}, win: { openDialog: noScreen, screen: { availWidth: 0, availHeight: Number.NaN } } as unknown as ZoteroManagerWindow, context: { pluginID: "test", rootURI: "" } })
    expect(noScreen.mock.calls[0][2]).toContain("width=1360,height=860")
  })

  it("retains figure bytes across initial navigation and clears them only after manager unload", () => {
    const dataUrl = "data:image/png;base64,private-figure-bytes"
    let onLoad: (() => void) | undefined, onUnload: (() => void) | undefined
    const opened = {
      location: { href: "about:blank" },
      focus: vi.fn(),
      addEventListener: vi.fn((name: string, listener: () => void) => { if (name === "load") onLoad = listener; if (name === "unload") onUnload = listener }),
      removeEventListener: vi.fn(),
    }
    const openDialog = vi.fn().mockReturnValue(opened)
    openManagerWindow({
      zotero: {},
      win: { openDialog } as unknown as ZoteroManagerWindow,
      context: { pluginID: "test", rootURI: "" },
      action: { kind: "interpretFigure", conversationTarget: "new", itemID: 8, pageIndex: 2, image: { dataUrl, mimeType: "image/png", name: "figure.png" } },
    })
    expect(openDialog.mock.calls[0][0]).toBe("chrome://jadense-in-zotero/content/manager.xhtml?section=chat")
    expect(openDialog.mock.calls[0][0]).not.toContain(dataUrl)
    onUnload?.()
    expect(openDialog.mock.calls[0][3].actions).toMatchObject([{ kind: "interpretFigure", image: { dataUrl } }])
    opened.location.href = "chrome://jadense-in-zotero/content/manager.xhtml?section=chat"
    onLoad?.(); onUnload?.()
    expect(openDialog.mock.calls[0][3].actions).toBeUndefined()
    expect((opened as typeof opened & { JadenseInZotero?: unknown }).JadenseInZotero).toBeUndefined()
  })

  it("reuses the manager window for reader actions, queues pre-load actions, and closes cleanly", () => {
    const receiveJadenseContext = vi.fn()
    const opened = { closed: false, focus: vi.fn(), close: vi.fn(), resizeTo: vi.fn(), receiveJadenseContext }
    const openDialog = vi.fn().mockReturnValue(opened), zotero: ZoteroLike = {}
    const input = { zotero, win: { openDialog } as unknown as ZoteroManagerWindow, context: { pluginID: "test", rootURI: "" } }
    expect(openManagerWindow(input)).toBe(true)
    expect(openManagerWindow({ ...input, action: { kind: "quote", itemID: 17, text: "Selected sentence", pageIndex: 2 } })).toBe(true)
    expect(openDialog).toHaveBeenCalledTimes(1)
    expect(opened.resizeTo).not.toHaveBeenCalled()
    expect(receiveJadenseContext).toHaveBeenCalledWith(expect.objectContaining({ section: "chat", actions: [{ kind: "quote", itemID: 17, text: "Selected sentence", pageIndex: 2 }] }))
    closeManagerWindow(zotero)
    expect(opened.close).toHaveBeenCalledOnce()

    const preLoad = { closed: false, focus: vi.fn(), JadenseInZotero: undefined as unknown }
    const preInput = { zotero: {}, win: { openDialog: vi.fn().mockReturnValue(preLoad) } as unknown as ZoteroManagerWindow, context: { pluginID: "test", rootURI: "" } }
    openManagerWindow({ ...preInput, action: { kind: "quote", itemID: 1, text: "First selection" } })
    openManagerWindow({ ...preInput, action: { kind: "translate", itemID: 2, text: "Second selection" } })
    expect(preLoad.JadenseInZotero).toMatchObject({ actions: [{ kind: "quote", itemID: 1, text: "First selection" }, { kind: "translate", itemID: 2, text: "Second selection" }] })
  })
})
