/** 原生菜单保留宿主壳与 Fluent ID，只以启动语言参数选择插件文案。 */
import { getUiLocale } from "./ui-preferences"
import { chromeContentUrl } from "./chrome-registration"
import type {
  ZoteroLike,
  ZoteroMenuContext,
  ZoteroMenuItem,
  ZoteroMenuRegistration,
} from "./runtime"

export const JADENSE_TOOLS_MENU_ID = "jadense-in-zotero-tools-menu"
export const JADENSE_COLLECTION_MENU_ID = "jadense-in-zotero-collection-menu"

export type MenuCallbacks = {
  openLineage?: (source: 'item' | 'collection' | 'none', event: Event, context: ZoteroMenuContext) => void
  canOpenLineage?: (source: 'item' | 'collection', event: Event, context: ZoteroMenuContext) => boolean
  openManager: () => void
  configureConnection: () => void
  exportSelectedItems: (event: Event, context: ZoteroMenuContext) => void
  exportSelectedCollection: (event: Event, context: ZoteroMenuContext) => void
  disconnect: () => void
  exportDiagnostics?: () => void
  classifySelectedItems?: (event: Event, context: ZoteroMenuContext) => void
  canClassifySelectedItems?: (event: Event, context: ZoteroMenuContext) => boolean
  inspectItems?: Pick<ZoteroMenuItem, "onShowing" | "onCommand">
  inspectCollections?: Pick<ZoteroMenuItem, "onShowing" | "onCommand">
}

export function buildJadenseMenuRegistrations(
  pluginID: string,
  callbacks: MenuCallbacks,
  useObjectL10nArgs = false,
): ZoteroMenuRegistration[] {
  const args = { language: getUiLocale() }
  const l10nArgs = useObjectL10nArgs ? args : JSON.stringify(args)
  const inspectItems: ZoteroMenuItem | undefined = callbacks.inspectItems && {
    menuType: "menuitem",
    l10nArgs,
    l10nID: "jadense-in-zotero-menu-inspect-items",
    ...callbacks.inspectItems,
  }
  const inspectCollections: ZoteroMenuItem | undefined = callbacks.inspectCollections && {
    menuType: 'menuitem',
    l10nArgs,
    l10nID: 'jadense-in-zotero-menu-inspect-collections',
    ...callbacks.inspectCollections,
  }
  return [
    ...(callbacks.openLineage ? (['item', 'collection'] as const).map(source => ({
      menuID: `jadense-in-zotero-lineage-${source}`, pluginID, target: `main/library/${source}`,
      menus: [{
        menuType: 'menuitem' as const, l10nArgs, l10nID: `jadense-in-zotero-menu-lineage-${source}`,
        icon: chromeContentUrl('icons/logo-padded.png'),
        onCommand: (event: Event, context: ZoteroMenuContext) => callbacks.openLineage?.(source, event, context),
        onShowing: (event: Event, context: ZoteroMenuContext) => context.setEnabled?.(callbacks.canOpenLineage?.(source, event, context) ?? true),
      }],
    })) : []),
    ...(callbacks.classifySelectedItems ? [{
      menuID: 'jadense-in-zotero-classification-menu',
      pluginID,
      target: 'main/library/item',
      menus: [{
        menuType: 'menuitem' as const,
        l10nArgs,
        l10nID: 'jadense-in-zotero-menu-classify',
        icon: chromeContentUrl('icons/logo-padded.png'),
        onCommand: callbacks.classifySelectedItems,
        onShowing: (event: Event, context: ZoteroMenuContext) => context.setEnabled?.(callbacks.canClassifySelectedItems?.(event, context) ?? true),
      }],
    }] : []),
    ...(inspectItems ? [{
      menuID: "jadense-in-zotero-item-management-menu",
      pluginID,
      target: "main/library/item",
      menus: [{ ...inspectItems, icon: chromeContentUrl("icons/logo-padded.png") }],
    }] : []),
    {
      menuID: JADENSE_TOOLS_MENU_ID,
      pluginID,
      target: "main/menubar/tools",
      menus: [
        {
          menuType: "submenu",
          l10nArgs,
          l10nID: "jadense-in-zotero-menu-main",
          menus: [
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-open-manager",
              onCommand: callbacks.openManager,
            },
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-configure",
              onCommand: callbacks.configureConnection,
            },
            ...(callbacks.openLineage ? [{
              menuType: 'menuitem' as const, l10nArgs, l10nID: 'jadense-in-zotero-menu-lineage-tools',
              onCommand: (event: Event, context: ZoteroMenuContext) => callbacks.openLineage?.('none', event, context),
            }] : []),
            ...(inspectItems ? [inspectItems] : []),
            ...(inspectCollections ? [inspectCollections] : []),
            ...(callbacks.exportDiagnostics ? [{
              menuType: "menuitem" as const,
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-export-diagnostics",
              onCommand: callbacks.exportDiagnostics,
            }] : []),
            { menuType: "separator" },
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-export-collection",
              onCommand: callbacks.exportSelectedCollection,
            },
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-export-items",
              onCommand: callbacks.exportSelectedItems,
            },
            { menuType: "separator" },
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-disconnect",
              onCommand: callbacks.disconnect,
            },
          ],
        },
      ],
    },
    {
      menuID: JADENSE_COLLECTION_MENU_ID,
      pluginID,
      target: "main/library/collection",
      menus: [
        {
          menuType: "submenu",
          l10nArgs,
          l10nID: "jadense-in-zotero-menu-main",
          menus: [
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-open-manager",
              onCommand: callbacks.openManager,
            },
            ...(inspectCollections ? [inspectCollections] : []),
            { menuType: "separator" },
            {
              menuType: "menuitem",
              l10nArgs,
              l10nID: "jadense-in-zotero-menu-export-collection",
              onCommand: callbacks.exportSelectedCollection,
            },
          ],
        },
      ],
    },
  ]
}

function defaultMenuHandle(pluginID: string, menuID: string) {
  return `${pluginID}-${menuID}`
}

export function registerNativeMenus(
  zotero: ZoteroLike,
  pluginID: string,
  callbacks: MenuCallbacks,
) {
  if (!zotero.MenuManager?.registerMenu) return []
  const registeredIDs: string[] = []
  // Zotero 8 requires an object. Zotero 9 and later accept the serialized Fluent arguments.
  const useObjectL10nArgs = /^8(?:\.|$)/u.test(zotero.version ?? "")
  for (const registration of buildJadenseMenuRegistrations(pluginID, callbacks, useObjectL10nArgs)) {
    const registeredID = zotero.MenuManager.registerMenu(registration)
    if (registeredID === false) continue
    registeredIDs.push(typeof registeredID === "string" && registeredID.length > 0
      ? registeredID
      : defaultMenuHandle(pluginID, registration.menuID))
  }
  return registeredIDs
}

export function unregisterNativeMenus(zotero: ZoteroLike, menuIDs: string[], _pluginID = "") {
  for (const id of menuIDs) {
    try {
      zotero.MenuManager?.unregisterMenu?.(id)
    } catch {
      // Continue unregistering the remaining menu handles.
    }
  }
}
