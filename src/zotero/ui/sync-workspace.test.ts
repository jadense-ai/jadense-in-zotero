/** Manager「文献同步」工作台控制器视图与交互测试。 */
import { readFileSync } from "node:fs"
import { JSDOM } from "jsdom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { localizeManagerStaticContent } from "../manager-localization"
import { initializeUiLocale } from "../ui-preferences"
import { createSyncWorkspaceController, type SyncWorkspaceSnapshot } from "./sync-workspace"

afterEach(() => {
  initializeUiLocale({ locale: "zh-CN" })
})

function loadSyncSectionDom(locale: "zh-CN" | "en-US" = "zh-CN") {
  initializeUiLocale({ locale })
  const xhtml = readFileSync(new URL("../../../content/manager.xhtml", import.meta.url), "utf8")
  const dom = new JSDOM(xhtml, { contentType: "application/xhtml+xml" })
  localizeManagerStaticContent(dom.window.document)
  const section = dom.window.document.getElementById("jadense-manager-section-migrate")!
  return { dom, section }
}

function baseSnapshot(overrides: Partial<SyncWorkspaceSnapshot> = {}): SyncWorkspaceSnapshot {
  return {
    authState: "connected",
    hostLabel: "jadense.cn",
    links: [],
    zoteroCollections: [
      {
        storageKey: "1:COLPHD01",
        libraryID: 1,
        libraryName: "我的文库",
        collectionID: 1,
        collectionKey: "COLPHD01",
        name: "博士课题",
        path: "博士课题",
      },
      {
        storageKey: "1:COLVLM02",
        libraryID: 1,
        libraryName: "我的文库",
        collectionID: 2,
        collectionKey: "COLVLM02",
        name: "视觉语言模型",
        path: "博士课题 / 视觉语言模型",
      },
    ],
    jadenseFolders: [
      { id: "f-default", name: "默认收藏夹", isDefault: true, itemCount: 4, path: ["默认收藏夹"] },
      { id: "f-vlm", name: "视觉语言模型", isDefault: false, itemCount: 12, path: ["博士研究", "视觉语言模型"] },
    ],
    foldersLoaded: true,
    foldersLoading: false,
    defaultFolderId: "f-default",
    includePdfDefault: true,
    currentZoteroCollectionKey: "1:COLVLM02",
    pendingPdfCountsByFolder: {},
    totalPendingPdfCount: 0,
    activeRun: null,
    ...overrides,
  }
}

describe("sync workspace controller", () => {
  it("renders contextual auth banners for disconnected, locked, and invalid states and hides them when connected", () => {
    const { dom, section } = loadSyncSectionDom()
    try {
      const actions = {
        onOpenConnection: vi.fn(),
        onOpenJadenseFavorites: vi.fn(),
        onSaveLink: vi.fn(),
        onDeleteLink: vi.fn(),
        onSyncLink: vi.fn(),
        onSyncAll: vi.fn(),
        onStopSync: vi.fn(),
        onPreviewLink: vi.fn(),
      }
      const controller = createSyncWorkspaceController(section, actions)
      const banner = section.querySelector<HTMLElement>("#jadense-sync-auth-banner")!
      const goConnect = section.querySelector<HTMLButtonElement>("#jadense-sync-open-connection")!

      controller.render(baseSnapshot({ authState: "disconnected", foldersLoaded: false, jadenseFolders: [] }))
      expect(banner.hidden).toBe(false)
      expect(banner.dataset.tone).toBe("info")
      goConnect.click()
      expect(actions.onOpenConnection).toHaveBeenCalledTimes(1)

      controller.render(baseSnapshot({ authState: "locked" }))
      expect(banner.hidden).toBe(false)
      expect(banner.dataset.tone).toBe("warning")

      controller.render(baseSnapshot({ authState: "invalid" }))
      expect(banner.hidden).toBe(false)
      expect(banner.dataset.tone).toBe("error")

      controller.render(baseSnapshot({ authState: "connected" }))
      expect(banner.hidden).toBe(true)
    } finally {
      dom.window.close()
    }
  })

  it("supports empty-state quick bind, inline create/edit/cancel/delete, and row actions", () => {
    const { dom, section } = loadSyncSectionDom()
    try {
      const actions = {
        onOpenConnection: vi.fn(),
        onOpenJadenseFavorites: vi.fn(),
        onSaveLink: vi.fn(),
        onDeleteLink: vi.fn(),
        onSyncLink: vi.fn(),
        onSyncAll: vi.fn(),
        onStopSync: vi.fn(),
        onPreviewLink: vi.fn(),
      }
      const controller = createSyncWorkspaceController(section, actions)

      // 空态一键绑定当前选中分类
      controller.render(baseSnapshot())
      const emptyBind = section.querySelector<HTMLButtonElement>("#jadense-sync-empty-bind-current")!
      expect(emptyBind.hidden).toBe(false)
      expect(emptyBind.textContent).toContain("视觉语言模型")
      emptyBind.click()
      expect(actions.onSaveLink).toHaveBeenCalledWith(expect.objectContaining({
        zoteroCollectionKey: "COLVLM02",
        jadenseFolderId: "f-default",
        includePdf: true,
      }))

      // 打开内联编辑器新建并按 Escape 取消（验证文档级 Escape 在任意焦点下都能关闭编辑器）
      section.hidden = false
      section.querySelector<HTMLButtonElement>("#jadense-sync-add-link")!.click()
      const editor = section.querySelector<HTMLElement>("#jadense-sync-link-editor")!
      expect(editor.hidden).toBe(false)
      expect(section.querySelector<HTMLButtonElement>("#jadense-sync-link-save")!.disabled).toBe(false)
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      expect(editor.hidden).toBe(true)

      // 渲染已有连接：展示健康与待关联 PDF 提醒、支持编辑与解除绑定
      const link = {
        id: "link-1",
        zoteroLibraryID: 1,
        zoteroLibraryName: "我的文库",
        zoteroCollectionKey: "COLVLM02",
        zoteroCollectionID: 2,
        zoteroCollectionName: "视觉语言模型",
        zoteroCollectionPath: "博士课题 / 视觉语言模型",
        jadenseFolderId: "f-vlm",
        jadenseFolderName: "视觉语言模型",
        jadenseFolderPath: "博士研究 / 视觉语言模型",
        includePdf: true,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-25T00:00:00.000Z",
      }
      controller.render(baseSnapshot({
        links: [link],
        pendingPdfCountsByFolder: { "f-vlm": 2 },
        totalPendingPdfCount: 2,
      }))

      expect(section.querySelector("#jadense-sync-metric-links")?.textContent).toContain("1")
      expect(section.querySelector("#jadense-sync-metric-folders")?.textContent).toContain("2")
      const row = section.querySelector<HTMLElement>('.jdx-sync-link-row[data-link-id="link-1"]')!
      expect(row.textContent).toContain("2 份 PDF 待关联")

      row.querySelector<HTMLButtonElement>('button[data-link-action="sync"]')!.click()
      expect(actions.onSyncLink).toHaveBeenCalledWith("link-1")

      row.querySelector<HTMLButtonElement>('button[data-link-action="preview"]')!.click()
      expect(actions.onPreviewLink).toHaveBeenCalledWith("link-1")

      row.querySelector<HTMLButtonElement>('button[data-link-action="open"]')!.click()
      expect(actions.onOpenJadenseFavorites).toHaveBeenCalledWith("f-vlm")

      row.querySelector<HTMLButtonElement>('button[data-link-action="edit"]')!.click()
      expect(editor.hidden).toBe(false)
      const deleteBtn = section.querySelector<HTMLButtonElement>("#jadense-sync-link-delete")!
      expect(deleteBtn.hidden).toBe(false)
      deleteBtn.click()
      expect(actions.onDeleteLink).toHaveBeenCalledWith("link-1")
    } finally {
      dom.window.close()
    }
  })

  it("renders structured preview and prioritized upload results with expand toggle and SVG chevron", () => {
    const { dom, section } = loadSyncSectionDom("en-US")
    try {
      const controller = createSyncWorkspaceController(section, {
        onOpenConnection: vi.fn(),
        onOpenJadenseFavorites: vi.fn(),
        onSaveLink: vi.fn(),
        onDeleteLink: vi.fn(),
        onSyncLink: vi.fn(),
        onSyncAll: vi.fn(),
        onStopSync: vi.fn(),
        onPreviewLink: vi.fn(),
      })
      controller.render(baseSnapshot())

      // 预览 10 条文献，默认折叠为 8 条，可展开全部
      controller.showPreview({
        collectionName: "Vision",
        totalCount: 10,
        skippedCount: 1,
        pdfCount: 6,
        subcollectionCount: 2,
        items: Array.from({ length: 10 }, (_, index) => ({
          title: `Paper ${index + 1}`,
          collectionPath: "Vision",
          hasPdf: index < 6,
        })),
      }, { title: "Collection preview", sourceLabel: "Vision", targetLabel: "Research / VLM", targetFolderId: "f-vlm" })

      const resultCard = section.querySelector<HTMLElement>("#jadense-sync-result-card")!
      expect(resultCard.hidden).toBe(false)
      expect(section.querySelectorAll(".jdx-sync-result-row")).toHaveLength(8)
      const toggleBtn = section.querySelector<HTMLButtonElement>("#jadense-sync-result-toggle-all")!
      expect(toggleBtn.hidden).toBe(false)
      toggleBtn.click()
      expect(section.querySelectorAll(".jdx-sync-result-row")).toHaveLength(10)

      // 上传结果：失败与待关联项置顶，原始摘要保留在 #jadense-manager-migration-status
      controller.showUploadResult({
        collectionName: "Vision",
        totalCount: 3,
        importedCount: 1,
        skippedCount: 1,
        failedCount: 1,
        pdfUploadedCount: 1,
        pdfSkippedCount: 1,
        pdfFailedCount: 1,
        pdfAssociationPendingCount: 1,
        items: [
          {
            clientItemId: "c1",
            title: "Already Imported Paper",
            itemKey: "K1",
            collectionPaths: ["Vision"],
            metadataStatus: "skipped",
            pdf: { status: "skipped", reason: "none" },
          },
          {
            clientItemId: "c2",
            title: "Good New Paper",
            itemKey: "K2",
            collectionPaths: ["Vision"],
            metadataStatus: "imported",
            pdf: { status: "uploaded", result: {} },
          },
          {
            clientItemId: "c3",
            title: "Pending Association Paper",
            itemKey: "K3",
            collectionPaths: ["Vision"],
            metadataStatus: "failed",
            metadataError: "association timeout",
            pdf: { status: "failed", error: "association timeout", assetFileId: "asset-1", retryAssociationOnly: true },
          },
        ],
      }, { title: "Sync result", sourceLabel: "Vision", targetLabel: "Research / VLM", targetFolderId: "f-vlm" })

      const renderedTitles = Array.from(section.querySelectorAll(".jdx-sync-result-row-title")).map(node => node.textContent)
      expect(renderedTitles[0]).toBe("Pending Association Paper")
      expect(renderedTitles[1]).toBe("Good New Paper")
      expect(renderedTitles[2]).toBe("Already Imported Paper")
      expect(section.querySelector<HTMLElement>("#jadense-sync-result-pending-note")?.hidden).toBe(false)
      expect(section.querySelector("#jadense-manager-migration-status")?.textContent).toContain("PDFs saved, awaiting association: 1")

      // 披露 chevron 必须是 SVG，且禁止任何文本替代 chevron
      const rawChevronSvg = section.querySelector("#jadense-sync-result-raw-chevron svg")
      expect(rawChevronSvg?.namespaceURI).toBe("http://www.w3.org/2000/svg")
      expect(section.textContent).not.toMatch(/[<>›‹»«⌄▾▸]/)

      // 断开账号重置会话态：清空结果卡、行内提示与概览里的本会话同步摘要
      controller.setLinksStatus("Removed connection", "success")
      controller.resetSessionState()
      controller.render(baseSnapshot({ authState: "disconnected", foldersLoaded: false, jadenseFolders: [], defaultFolderId: "" }))
      expect(resultCard.hidden).toBe(true)
      expect(section.querySelector("#jadense-sync-links-status")?.textContent).toBe("")
      expect(section.querySelector("#jadense-sync-metric-last")?.textContent).toBe("Not synced yet")
      controller.destroy()
    } finally {
      dom.window.close()
    }
  })
})
