/**
 * 工作台与阅读器侧边栏共用的 AI 对话快捷指令 UI。
 * 位于输入框上方，支持收起/展开、点击填入输入框、以及内联新建、编辑与删除；
 * 严格使用 XHTML/SVG 命名空间与共用 SVG chevron，兼容 Zotero Chrome 与 XUL 宿主。
 */
import {
  applyQuickCommandToDraft,
  deleteChatQuickCommand,
  MAX_QUICK_COMMAND_CONTENT_LENGTH,
  MAX_QUICK_COMMAND_NAME_LENGTH,
  MAX_QUICK_COMMANDS,
  observeChatQuickCommands,
  readChatQuickCommands,
  readChatQuickCommandsExpanded,
  restoreDefaultChatQuickCommands,
  saveChatQuickCommand,
  saveChatQuickCommandsExpanded,
  type ChatQuickCommand,
  type ChatQuickCommandSurface,
} from "./chat-quick-commands"
import type { ZoteroLike } from "./runtime"
import { uiText } from "./ui-preferences"
import { createChevron } from "./ui/chevron"
import { element } from "./ui/controls"

export type BindChatQuickCommandsOptions = {
  surface: ChatQuickCommandSurface
  input?: HTMLTextAreaElement | null
  onApply?: (command: ChatQuickCommand) => void
  onLayoutChange?: () => void
}

type EditorMode = { kind: "new" } | { kind: "edit"; id: string }

const SVG_NS = "http://www.w3.org/2000/svg"
const ICON_PATHS = {
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  plus: "M12 5v14M5 12h14",
  edit: "M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",
  trash: "M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6M10 11v6M14 11v6",
  close: "M6 6l12 12M18 6 6 18",
} as const

const DIALOG_THEME_TOKENS = [
  "surface",
  "surface-sunken",
  "text",
  "muted",
  "line",
  "line-strong",
  "hover-line",
  "green",
  "green-deep",
  "red",
  "subtle",
  "press-bg",
  "active-bg",
  "active-text",
  "placeholder",
  "popup-shadow",
  "font-scale",
] as const

function copyDialogTheme(source: HTMLElement, target: HTMLElement) {
  const win = source.ownerDocument.defaultView
  if (!win?.getComputedStyle) return
  const computed = win.getComputedStyle(source)
  for (const token of DIALOG_THEME_TOKENS) {
    const value = computed.getPropertyValue(`--jdx-${token}`).trim()
    if (value) target.style.setProperty(`--jdx-${token}`, value)
  }
  if (computed.colorScheme) target.style.colorScheme = computed.colorScheme
  if (computed.fontFamily) target.style.fontFamily = computed.fontFamily
}

function createSvgIcon(doc: Document, name: keyof typeof ICON_PATHS, size = 14): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg")
  svg.setAttribute("class", "jdx-quick-commands-icon")
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("width", String(size))
  svg.setAttribute("height", String(size))
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("focusable", "false")
  svg.setAttribute("fill", "none")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", "1.75")
  svg.setAttribute("stroke-linecap", "round")
  svg.setAttribute("stroke-linejoin", "round")
  const path = doc.createElementNS(SVG_NS, "path")
  path.setAttribute("d", ICON_PATHS[name])
  svg.append(path)
  return svg
}

function summarizeContent(content: string): string {
  return content.replace(/\s+/g, " ").trim()
}

export function bindChatQuickCommands(
  root: HTMLElement,
  host: ZoteroLike | null | undefined,
  options: BindChatQuickCommandsOptions,
): () => void {
  const container = root.querySelector<HTMLElement>("[data-chat-quick-commands]")
  // 最小化桩 DOM 不会注入快捷指令占位节点；直接返回空清理，避免影响独立挂载测试。
  if (!container || container.dataset?.chatQuickCommands !== "true") return () => {}

  const doc = container.ownerDocument
  const input = options.input ?? root.querySelector<HTMLTextAreaElement>('[id$="-chat-input"]')
  const instanceId = `jdx-qcmd-${Math.random().toString(36).slice(2, 10)}`
  const panelId = `${instanceId}-panel`
  const dialogTitleId = `${instanceId}-dialog-title`
  const nameInputId = `${instanceId}-name`
  const contentInputId = `${instanceId}-content`

  let disposed = false
  let commands = readChatQuickCommands(host)
  let expanded = readChatQuickCommandsExpanded(host, options.surface)
  let editorMode: EditorMode | null = null
  let pendingDeleteId: string | null = null
  let statusText = ""
  let statusKind: "idle" | "error" | "success" = "idle"
  let ignorePrefSync = false

  // 头部栏：不展开时 toggle、横向可滚轮滚动的标题胶囊与新建按钮位于同一行；展开时显示完整管理列表。
  const header = element(doc, "div", "jdx-quick-commands-header")
  const toggleButton = element(doc, "button", "jdx-quick-commands-toggle")
  toggleButton.type = "button"
  toggleButton.dataset.quickCommandsToggle = "true"
  toggleButton.setAttribute("aria-controls", panelId)
  const toggleLabel = element(doc, "span", "jdx-quick-commands-toggle-label", uiText("快捷指令", "Quick commands"))
  const countBadge = element(doc, "span", "jdx-quick-commands-count")
  const chevron = createChevron(doc, "jdx-quick-commands-chevron", "down", 14)
  toggleButton.append(createSvgIcon(doc, "bolt", 14), toggleLabel, countBadge, chevron)

  const stripDivider = element(doc, "span", "jdx-quick-commands-divider")
  stripDivider.setAttribute("aria-hidden", "true")

  const collapsedStrip = element(doc, "div", "jdx-quick-commands-strip")
  collapsedStrip.setAttribute("role", "list")
  collapsedStrip.setAttribute("aria-label", uiText("快捷指令", "Quick commands"))

  const headerActions = element(doc, "div", "jdx-quick-commands-header-actions")
  const newButton = element(doc, "button", "jdx-quick-commands-header-btn")
  newButton.type = "button"
  newButton.dataset.quickCommandsNew = "true"
  newButton.setAttribute("aria-label", uiText("新建快捷指令", "New quick command"))
  newButton.append(createSvgIcon(doc, "plus", 13), element(doc, "span", "", uiText("新建", "New")))

  headerActions.append(newButton)
  header.append(toggleButton, stripDivider, collapsedStrip, headerActions)

  // 可折叠内容区
  const panel = element(doc, "section", "jdx-quick-commands-panel")
  panel.id = panelId
  panel.setAttribute("aria-label", uiText("快捷指令集", "Quick commands"))

  const statusNode = element(doc, "div", "jdx-quick-commands-status")
  statusNode.setAttribute("role", "status")
  statusNode.setAttribute("aria-live", "polite")

  // 独立新建 / 编辑模态弹窗（按需挂载到文档顶层 portal，避免挤压对话区并兼容窄阅读器侧栏）
  const dialogOverlay = element(doc, "div", "jdx-quick-command-dialog")
  dialogOverlay.dataset.quickCommandDialog = "true"
  dialogOverlay.setAttribute("role", "dialog")
  dialogOverlay.setAttribute("aria-modal", "true")
  dialogOverlay.setAttribute("aria-labelledby", dialogTitleId)

  const dialogBackdrop = element(doc, "div", "jdx-quick-command-dialog-backdrop")
  const editorForm = element(doc, "form", "jdx-quick-command-dialog-panel")
  const dialogHeader = element(doc, "header", "jdx-quick-command-dialog-header")
  const editorHeading = element(doc, "h2", "jdx-quick-command-dialog-title")
  editorHeading.id = dialogTitleId
  const closeDialogButton = element(doc, "button", "jdx-quick-command-dialog-close")
  closeDialogButton.type = "button"
  closeDialogButton.title = uiText("关闭", "Close")
  closeDialogButton.setAttribute("aria-label", uiText("关闭弹窗", "Close dialog"))
  closeDialogButton.append(createSvgIcon(doc, "close", 16))
  dialogHeader.append(editorHeading, closeDialogButton)

  const dialogBody = element(doc, "div", "jdx-quick-command-dialog-body")
  const dialogStatusNode = element(doc, "div", "jdx-quick-command-dialog-status")
  dialogStatusNode.setAttribute("role", "status")
  dialogStatusNode.setAttribute("aria-live", "polite")

  const nameField = element(doc, "div", "jdx-quick-command-field")
  const nameLabel = element(doc, "label", "", uiText("名称", "Name"))
  nameLabel.setAttribute("for", nameInputId)
  const nameInput = element(doc, "input")
  nameInput.id = nameInputId
  nameInput.type = "text"
  nameInput.maxLength = MAX_QUICK_COMMAND_NAME_LENGTH
  nameInput.placeholder = uiText("例如：总结核心贡献", "e.g. Core contributions")
  nameField.append(nameLabel, nameInput)

  const contentField = element(doc, "div", "jdx-quick-command-field")
  const contentLabel = element(doc, "label", "", uiText("指令内容", "Prompt"))
  contentLabel.setAttribute("for", contentInputId)
  const contentInput = element(doc, "textarea")
  contentInput.id = contentInputId
  contentInput.rows = 5
  contentInput.maxLength = MAX_QUICK_COMMAND_CONTENT_LENGTH
  contentInput.placeholder = uiText("输入点击后填入输入框的提示词…", "Enter the prompt to insert into the chat input…")
  contentField.append(contentLabel, contentInput)
  dialogBody.append(dialogStatusNode, nameField, contentField)

  const editorActions = element(doc, "footer", "jdx-quick-command-dialog-actions")
  const cancelButton = element(doc, "button", "jdx-quick-command-cancel", uiText("取消", "Cancel"))
  cancelButton.type = "button"
  const saveButton = element(doc, "button", "jdx-manager-primary jdx-quick-command-save", uiText("保存", "Save"))
  saveButton.type = "submit"
  editorActions.append(cancelButton, saveButton)

  editorForm.append(dialogHeader, dialogBody, editorActions)
  dialogOverlay.append(dialogBackdrop, editorForm)

  const listHost = element(doc, "div", "jdx-quick-commands-body")
  panel.append(listHost)
  container.replaceChildren(header, statusNode, panel)

  function setStatus(message: string, kind: "idle" | "error" | "success" = "idle") {
    statusText = message
    statusKind = message ? kind : "idle"
    statusNode.textContent = statusText
    if (statusText) statusNode.dataset.kind = statusKind
    else delete statusNode.dataset.kind
  }

  function setDialogStatus(message: string, kind: "idle" | "error" = "idle") {
    dialogStatusNode.textContent = message
    if (message) dialogStatusNode.dataset.kind = kind
    else delete dialogStatusNode.dataset.kind
  }

  function syncDialogMount() {
    if (!editorMode) {
      if (dialogOverlay.isConnected) dialogOverlay.remove()
      return
    }
    editorHeading.textContent = editorMode.kind === "edit"
      ? uiText("编辑快捷指令", "Edit quick command")
      : uiText("新建快捷指令", "New quick command")
    copyDialogTheme(container!, dialogOverlay)
    const portalRoot = doc.body || doc.documentElement
    if (portalRoot && dialogOverlay.parentElement !== portalRoot) {
      portalRoot.append(dialogOverlay)
    }
  }

  function applyCommand(command: ChatQuickCommand) {
    if (options.onApply) {
      setStatus("")
      options.onApply(command)
      return
    }
    if (!input) return
    if (input.disabled) {
      setStatus(
        uiText("请先配置或连接对话模型后再使用快捷指令。", "Configure or connect a chat model before using quick commands."),
        "error",
      )
      return
    }
    setStatus("")
    const nextValue = applyQuickCommandToDraft(input.value, command.content)
    input.value = nextValue
    const EventCtor = doc.defaultView?.Event ?? Event
    input.dispatchEvent(new EventCtor("input", { bubbles: true }))
    input.scrollTop = input.scrollHeight
    try {
      input.setSelectionRange(nextValue.length, nextValue.length)
    } catch {
      // 某些测试环境或不可选状态忽略选区设置。
    }
    input.focus()
  }

  function openNewEditor() {
    setStatus("")
    setDialogStatus("")
    pendingDeleteId = null
    editorMode = { kind: "new" }
    nameInput.value = ""
    contentInput.value = ""
    render()
    nameInput.focus()
  }

  function openEditEditor(command: ChatQuickCommand) {
    setStatus("")
    setDialogStatus("")
    pendingDeleteId = null
    editorMode = { kind: "edit", id: command.id }
    nameInput.value = command.name
    contentInput.value = command.content
    render()
    nameInput.focus()
    try {
      nameInput.setSelectionRange(nameInput.value.length, nameInput.value.length)
    } catch {
      // 忽略不支持选区的环境。
    }
  }

  function findCommandButton(commandId: string, action?: string): HTMLButtonElement | null {
    const selector = action ? `button[data-action="${action}"][data-command-id]` : "button[data-command-id]"
    return Array.from(container!.querySelectorAll<HTMLButtonElement>(selector)).find(btn => btn.dataset.commandId === commandId) ?? null
  }

  function closeEditor(restoreFocus = false) {
    const previous = editorMode
    editorMode = null
    setDialogStatus("")
    render()
    if (!restoreFocus) return
    if (previous?.kind === "edit") {
      const editBtn = findCommandButton(previous.id, "edit")
      if (editBtn) {
        editBtn.focus()
        return
      }
    }
    newButton.focus()
  }

  function focusAfterDelete(deletedIndex: number) {
    if (commands.length === 0) {
      newButton.focus()
      return
    }
    const target = commands[Math.min(deletedIndex, commands.length - 1)]
    const button = findCommandButton(target.id, "delete")
      ?? findCommandButton(target.id)
      ?? newButton
    button.focus()
  }

  function renderEmptyState() {
    const empty = element(doc, "div", "jdx-quick-commands-empty")
    const note = element(
      doc,
      "p",
      "jdx-quick-commands-empty-note",
      uiText("暂无快捷指令，可新建常用提示词。", "No quick commands yet. Create one for prompts you reuse."),
    )
    const actions = element(doc, "div", "jdx-quick-commands-empty-actions")
    const createBtn = element(doc, "button", "jdx-quick-commands-empty-btn", uiText("新建指令", "New command"))
    createBtn.type = "button"
    createBtn.addEventListener("click", openNewEditor)
    const restoreBtn = element(doc, "button", "jdx-quick-commands-empty-btn", uiText("恢复示例指令", "Restore examples"))
    restoreBtn.type = "button"
    restoreBtn.dataset.quickCommandsRestore = "true"
    restoreBtn.addEventListener("click", () => {
      ignorePrefSync = true
      try {
        const result = restoreDefaultChatQuickCommands(host)
        commands = result.commands
        if (!result.ok) setStatus(result.error ?? "", "error")
        else setStatus("")
      } finally {
        ignorePrefSync = false
      }
      render()
    })
    actions.append(createBtn, restoreBtn)
    empty.append(note, actions)
    listHost.replaceChildren(empty)
  }

  function createCommandChip(command: ChatQuickCommand): HTMLButtonElement {
    const chip = element(doc, "button", "jdx-quick-command-chip", command.name)
    chip.type = "button"
    chip.setAttribute("role", "listitem")
    chip.dataset.commandId = command.id
    chip.title = `${command.name}\n${command.content}`
    chip.addEventListener("click", () => applyCommand(command))
    return chip
  }

  function renderCollapsedStrip() {
    collapsedStrip.replaceChildren(...commands.map(createCommandChip))
  }

  function renderExpandedList() {
    const rows = element(doc, "div", "jdx-quick-commands-rows")
    rows.setAttribute("role", "list")
    commands.forEach((command, index) => {
      const row = element(doc, "div", "jdx-quick-command-row")
      row.setAttribute("role", "listitem")
      row.dataset.commandId = command.id
      if (editorMode?.kind === "edit" && editorMode.id === command.id) {
        row.dataset.editing = "true"
      }

      if (pendingDeleteId === command.id) {
        row.classList.add("jdx-quick-command-row-confirm")
        const prompt = element(
          doc,
          "span",
          "jdx-quick-command-confirm-text",
          uiText(`删除「${command.name}」？`, `Delete “${command.name}”?`),
        )
        const confirmActions = element(doc, "div", "jdx-quick-command-confirm-actions")
        const cancelDelete = element(doc, "button", "jdx-quick-command-confirm-cancel", uiText("取消", "Cancel"))
        cancelDelete.type = "button"
        cancelDelete.dataset.action = "cancel-delete"
        cancelDelete.addEventListener("click", () => {
          pendingDeleteId = null
          render()
          findCommandButton(command.id, "delete")?.focus()
        })
        const confirmDelete = element(doc, "button", "jdx-quick-command-confirm-danger", uiText("确认删除", "Delete"))
        confirmDelete.type = "button"
        confirmDelete.dataset.action = "confirm-delete"
        confirmDelete.addEventListener("click", () => {
          ignorePrefSync = true
          let result: ReturnType<typeof deleteChatQuickCommand>
          try {
            result = deleteChatQuickCommand(host, command.id)
          } finally {
            ignorePrefSync = false
          }
          commands = result.commands
          if (!result.ok) {
            setStatus(result.error ?? "", "error")
            render()
            return
          }
          pendingDeleteId = null
          if (editorMode?.kind === "edit" && editorMode.id === command.id) editorMode = null
          setStatus("")
          render()
          focusAfterDelete(index)
        })
        row.addEventListener("keydown", event => {
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            cancelDelete.click()
          }
        })
        confirmActions.append(cancelDelete, confirmDelete)
        row.append(prompt, confirmActions)
      } else {
        const useButton = element(doc, "button", "jdx-quick-command-row-use")
        useButton.type = "button"
        useButton.dataset.commandId = command.id
        useButton.title = uiText(`点击填入输入框：${command.content}`, `Click to insert into input: ${command.content}`)
        const nameNode = element(doc, "strong", "jdx-quick-command-row-name", command.name)
        const previewNode = element(doc, "span", "jdx-quick-command-row-preview", summarizeContent(command.content))
        useButton.append(nameNode, previewNode)
        useButton.addEventListener("click", () => applyCommand(command))

        const rowActions = element(doc, "div", "jdx-quick-command-row-actions")
        const editBtn = element(doc, "button", "jdx-quick-command-icon-btn")
        editBtn.type = "button"
        editBtn.dataset.action = "edit"
        editBtn.dataset.commandId = command.id
        const editLabel = uiText(`编辑：${command.name}`, `Edit: ${command.name}`)
        editBtn.title = uiText("编辑", "Edit")
        editBtn.setAttribute("aria-label", editLabel)
        editBtn.append(createSvgIcon(doc, "edit", 14))
        editBtn.addEventListener("click", () => openEditEditor(command))

        const deleteBtn = element(doc, "button", "jdx-quick-command-icon-btn jdx-quick-command-delete-btn")
        deleteBtn.type = "button"
        deleteBtn.dataset.action = "delete"
        deleteBtn.dataset.commandId = command.id
        const deleteLabel = uiText(`删除：${command.name}`, `Delete: ${command.name}`)
        deleteBtn.title = uiText("删除", "Delete")
        deleteBtn.setAttribute("aria-label", deleteLabel)
        deleteBtn.append(createSvgIcon(doc, "trash", 14))
        deleteBtn.addEventListener("click", () => {
          setStatus("")
          pendingDeleteId = command.id
          render()
          listHost.querySelector<HTMLButtonElement>('button[data-action="cancel-delete"]')?.focus()
        })

        rowActions.append(editBtn, deleteBtn)
        row.append(useButton, rowActions)
      }
      rows.append(row)
    })
    listHost.replaceChildren(rows)
  }

  function render() {
    if (disposed) return
    const showCollapsedStrip = !expanded && commands.length > 0
    container!.dataset.expanded = String(expanded)
    container!.dataset.hasStrip = String(showCollapsedStrip)
    toggleButton.setAttribute("aria-expanded", String(expanded))
    toggleButton.title = expanded
      ? uiText("收起快捷指令列表", "Collapse quick command list")
      : uiText("展开快捷指令列表", "Expand quick command list")
    countBadge.textContent = String(commands.length)
    countBadge.hidden = commands.length === 0

    const atLimit = commands.length >= MAX_QUICK_COMMANDS && editorMode?.kind !== "new"
    newButton.disabled = atLimit
    newButton.setAttribute("aria-haspopup", "dialog")
    newButton.setAttribute("aria-expanded", String(editorMode?.kind === "new"))
    newButton.title = atLimit
      ? uiText(`最多可保存 ${MAX_QUICK_COMMANDS} 条快捷指令`, `Up to ${MAX_QUICK_COMMANDS} quick commands`)
      : uiText("新建快捷指令", "New quick command")

    stripDivider.hidden = !showCollapsedStrip
    collapsedStrip.hidden = !showCollapsedStrip
    panel.hidden = !expanded

    syncDialogMount()

    if (!expanded) {
      if (showCollapsedStrip) renderCollapsedStrip()
      else collapsedStrip.replaceChildren()
      listHost.replaceChildren()
      options.onLayoutChange?.()
      return
    }

    collapsedStrip.replaceChildren()

    if (commands.length === 0) {
      renderEmptyState()
    } else {
      renderExpandedList()
    }

    options.onLayoutChange?.()
  }

  collapsedStrip.addEventListener("wheel", event => {
    const maxScroll = collapsedStrip.scrollWidth - collapsedStrip.clientWidth
    if (maxScroll <= 0) return
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    if (!delta) return
    const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? collapsedStrip.clientWidth : 1
    const nextScrollLeft = Math.max(0, Math.min(maxScroll, collapsedStrip.scrollLeft + delta * unit))
    if (nextScrollLeft !== collapsedStrip.scrollLeft || Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
      event.preventDefault()
      collapsedStrip.scrollLeft = nextScrollLeft
    }
  }, { passive: false })

  toggleButton.addEventListener("click", () => {
    expanded = !expanded
    if (!expanded) {
      pendingDeleteId = null
      setStatus("")
    }
    ignorePrefSync = true
    try {
      saveChatQuickCommandsExpanded(host, options.surface, expanded)
    } finally {
      ignorePrefSync = false
    }
    render()
  })

  newButton.addEventListener("click", () => {
    if (editorMode?.kind === "new") closeEditor(false)
    else openNewEditor()
  })

  cancelButton.addEventListener("click", () => closeEditor(true))
  closeDialogButton.addEventListener("click", () => closeEditor(true))
  dialogBackdrop.addEventListener("click", () => closeEditor(true))

  dialogOverlay.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      closeEditor(true)
      return
    }
    if (event.key === "Tab") {
      const focusable = Array.from(editorForm.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)"))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
  })

  contentInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault()
      editorForm.requestSubmit()
    }
  })

  editorForm.addEventListener("submit", event => {
    event.preventDefault()
    if (!editorMode) return
    ignorePrefSync = true
    let result: ReturnType<typeof saveChatQuickCommand>
    try {
      result = saveChatQuickCommand(host, {
        id: editorMode.kind === "edit" ? editorMode.id : undefined,
        name: nameInput.value,
        content: contentInput.value,
      })
    } finally {
      ignorePrefSync = false
    }
    commands = result.commands
    if (!result.ok) {
      setDialogStatus(result.error ?? "", "error")
      if (!nameInput.value.trim()) nameInput.focus()
      else contentInput.focus()
      return
    }
    const savedId = result.command?.id
    editorMode = null
    pendingDeleteId = null
    setDialogStatus("")
    setStatus("")
    render()
    if (savedId) {
      const target = findCommandButton(savedId)
      target?.focus()
    }
  })

  const stopObserving = observeChatQuickCommands(host, options.surface, () => {
    if (disposed || ignorePrefSync) return
    const wasExpanded = expanded
    commands = readChatQuickCommands(host)
    expanded = readChatQuickCommandsExpanded(host, options.surface)
    const editingId = editorMode?.kind === "edit" ? editorMode.id : null
    if (wasExpanded && !expanded) {
      pendingDeleteId = null
      setStatus("")
    }
    if (editingId && !commands.some(item => item.id === editingId)) {
      editorMode = null
      setDialogStatus("")
      setStatus(
        uiText("正在编辑的快捷指令已被删除。", "The quick command you were editing was deleted."),
        "error",
      )
    }
    if (pendingDeleteId && !commands.some(item => item.id === pendingDeleteId)) {
      pendingDeleteId = null
    }
    render()
  })

  render()

  return () => {
    disposed = true
    stopObserving()
    if (dialogOverlay.isConnected) dialogOverlay.remove()
    container.replaceChildren()
  }
}
