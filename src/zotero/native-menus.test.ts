import { describe, expect, it, vi } from "vitest"

import {
  buildJadenseMenuRegistrations,
  registerNativeMenus,
  unregisterNativeMenus,
  type MenuCallbacks,
} from "./native-menus"
import type { ZoteroLike, ZoteroMenuItem, ZoteroMenuRegistration } from "./runtime"
import { initializeUiLocale, saveDisplayLanguage } from "./ui-preferences"

function callbacks(): MenuCallbacks {
  return {
    openManager: vi.fn(),
    configureConnection: vi.fn(),
    exportSelectedItems: vi.fn(),
    exportSelectedCollection: vi.fn(),
    disconnect: vi.fn(),
  }
}

describe("native Zotero menus", () => {
  it('registers a selection-aware item classification command', () => {
    const classifySelectedItems = vi.fn(), setEnabled = vi.fn()
    const registration = buildJadenseMenuRegistrations('plugin', { ...callbacks(), classifySelectedItems, canClassifySelectedItems: () => false }).find(row => row.target === 'main/library/item')!
    registration.menus[0].onShowing?.({} as Event, { setEnabled })
    expect(setEnabled).toHaveBeenCalledWith(false)
    registration.menus[0].onCommand?.({} as Event, {})
    expect(classifySelectedItems).toHaveBeenCalledTimes(1)
  })
  it('forwards the invoking window and captured items for both inspection entries', () => {
    const event = {} as Event, context = { items: [{ id: 1 }], setEnabled: vi.fn() }
    const inspectItems = { onShowing: vi.fn(), onCommand: vi.fn() }
    const registrations = buildJadenseMenuRegistrations('plugin', { ...callbacks(), inspectItems })
    const rightClick = registrations.find(row => row.target === 'main/library/item')!.menus[0]
    const tools = registrations.find(row => row.target === 'main/menubar/tools')!.menus[0].menus!
    const toolsItem = tools.find(row => row.l10nID === rightClick.l10nID)!
    expect(rightClick.l10nID).toBe('jadense-in-zotero-menu-inspect-items')
    for (const menu of [rightClick, toolsItem]) {
      menu.onShowing?.(event, context)
      menu.onCommand?.(event, context)
    }
    expect(inspectItems.onShowing.mock.calls).toEqual([[event, context], [event, context]])
    expect(inspectItems.onCommand.mock.calls).toEqual([[event, context], [event, context]])
  })
  it('exposes diagnostic export independently of the Manager when supplied', () => {
    const exportDiagnostics = vi.fn(), handlers = { ...callbacks(), exportDiagnostics }
    const item = buildJadenseMenuRegistrations('plugin', handlers)[0].menus[0].menus?.find(row => row.l10nID === 'jadense-in-zotero-menu-export-diagnostics')
    expect(item).toBeDefined(); item?.onCommand?.({} as never)
    expect(exportDiagnostics).toHaveBeenCalledTimes(1); expect(handlers.openManager).not.toHaveBeenCalled()
  })
  it("passes the startup language to Fluent independently of the host locale or pending language", () => {
    const values = new Map<string, unknown>([["extensions.jadenseInZotero.displayLanguage", "en-US"]])
    const zotero = { locale: "zh-CN", Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value) } } }
    initializeUiLocale(zotero)
    saveDisplayLanguage(zotero, "zh-CN")
    const menu = buildJadenseMenuRegistrations("test", callbacks())[0].menus[0]
    expect(menu.l10nArgs).toBe(JSON.stringify({ language: "en-US" }))
    expect(menu.menus?.filter(item => item.menuType !== "separator").every(item => item.l10nArgs === menu.l10nArgs)).toBe(true)
    initializeUiLocale({ locale: "zh-CN" })
  })
  it("builds Tools and collection context menu registrations", () => {
    const registrations = buildJadenseMenuRegistrations("plugin@example.com", callbacks())

    expect(registrations.map((registration) => registration.target)).toEqual([
      "main/menubar/tools",
      "main/library/collection",
    ])
    expect(registrations[0]).toMatchObject({
      menuID: "jadense-in-zotero-tools-menu",
      pluginID: "plugin@example.com",
    })
    expect(registrations[0]?.menus[0]).toMatchObject({
      menuType: "submenu",
      l10nID: "jadense-in-zotero-menu-main",
    })
    expect(registrations[0]?.menus[0]?.menus?.map((menu) => menu.l10nID)).toEqual([
      "jadense-in-zotero-menu-open-manager",
      "jadense-in-zotero-menu-configure",
      undefined,
      "jadense-in-zotero-menu-export-collection",
      "jadense-in-zotero-menu-export-items",
      undefined,
      "jadense-in-zotero-menu-disconnect",
    ])
    expect(JSON.stringify(registrations)).not.toContain('"label"')
    expect(registrations[1]?.menus).toHaveLength(1)
    expect(registrations[1]?.menus[0]).toMatchObject({
      menuType: "submenu",
      l10nID: "jadense-in-zotero-menu-main",
    })
    expect(registrations[1]?.menus[0]?.menus?.map((menu) => menu.l10nID)).toEqual([
      "jadense-in-zotero-menu-open-manager",
      undefined,
      "jadense-in-zotero-menu-export-collection",
    ])
  })

  it("registers and unregisters through Zotero MenuManager", () => {
    const registerMenu = vi.fn()
      .mockReturnValueOnce("registered-tools")
      .mockReturnValueOnce("registered-collection")
    const unregisterMenu = vi.fn()
    const zotero: ZoteroLike = {
      MenuManager: {
        registerMenu,
        unregisterMenu,
      },
    }

    const registered = registerNativeMenus(zotero, "plugin@example.com", callbacks())
    expect(registered).toEqual(["registered-tools", "registered-collection"])
    expect(registerMenu).toHaveBeenCalledTimes(2)

    unregisterNativeMenus(zotero, registered)
    expect(unregisterMenu).toHaveBeenCalledWith("registered-tools")
    expect(unregisterMenu).toHaveBeenCalledWith("registered-collection")
  })

  it.each(['8.0.4', '9.0.6', '10.0.10'])('matches the native Fluent argument type used by Zotero %s', version => {
    initializeUiLocale({ locale: 'zh-CN' })
    const registrations: ZoteroMenuRegistration[] = []
    const zotero: ZoteroLike = { version, MenuManager: { registerMenu: registration => { registrations.push(registration) }, unregisterMenu: () => true } }
    registerNativeMenus(zotero, 'plugin', { ...callbacks(), inspectItems: { onCommand: vi.fn() }, inspectCollections: { onCommand: vi.fn() } })
    const flatten = (items: ZoteroMenuItem[]): ZoteroMenuItem[] => items.flatMap(item => [item, ...flatten(item.menus ?? [])])
    const labels = registrations.flatMap(registration => flatten(registration.menus)).filter(item => item.l10nID)
    expect(labels.some(item => item.l10nID === 'jadense-in-zotero-menu-inspect-collections')).toBe(true)
    const args = { language: 'zh-CN' }
    for (const label of labels) expect(label.l10nArgs).toEqual(version.startsWith('8.') ? args : JSON.stringify(args))
  })

  it("tracks menu ids when Zotero registerMenu returns undefined", () => {
    const registerMenu = vi.fn().mockReturnValue(undefined)
    const unregisterMenu = vi.fn()
    const zotero: ZoteroLike = {
      MenuManager: {
        registerMenu,
        unregisterMenu,
      },
    }

    const registered = registerNativeMenus(zotero, "plugin@example.com", callbacks())
    expect(registered).toEqual([
      "plugin@example.com-jadense-in-zotero-tools-menu",
      "plugin@example.com-jadense-in-zotero-collection-menu",
    ])

    unregisterNativeMenus(zotero, registered, "plugin@example.com")
    expect(unregisterMenu).toHaveBeenCalledWith("plugin@example.com-jadense-in-zotero-tools-menu")
    expect(unregisterMenu).not.toHaveBeenCalledWith("jadense-in-zotero-tools-menu")
  })
})
