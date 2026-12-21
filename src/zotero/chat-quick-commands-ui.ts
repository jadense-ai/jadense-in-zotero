/**
 * 工作台、阅读器侧边栏和功能配置共用的 AI 对话快捷指令 UI。
 * 对话中可点击填入草稿，功能配置中可调整顺序和批量管理。
 */
import {
  applyQuickCommandToDraft,
  deleteChatQuickCommand,
  deleteChatQuickCommands,
  MAX_QUICK_COMMAND_CONTENT_LENGTH,
  MAX_QUICK_COMMAND_NAME_LENGTH,
  MAX_QUICK_COMMANDS,
  moveChatQuickCommand,
  observeChatQuickCommandLibrary,
  observeChatQuickCommands,
  readChatQuickCommands,
  readChatQuickCommandsExpanded,
  restoreDefaultChatQuickCommands,
  saveChatQuickCommand,
  saveChatQuickCommandsExpanded,
  type ChatQuickCommand,
  type ChatQuickCommandSurface,
} from "./chat-quick-commands"
import { copyTextToClipboard } from "./connection-display"
import type { ZoteroLike } from "./runtime"
import { uiText } from "./ui-preferences"
import { createChevron } from "./ui/chevron"
import { action, element } from "./ui/controls"

export type BindChatQuickCommandsOptions = {
  surface: ChatQuickCommandSurface
  input?: HTMLTextAreaElement | null
  onApply?: (command: ChatQuickCommand) => void
  onLayoutChange?: () => void
}

type EditorMode = { kind: "new" } | { kind: "edit"; id: string }
type DropPlacement = "before" | "after"

const SVG_NS = "http://www.w3.org/2000/svg"
const ICON_PATHS = {
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  plus: "M12 5v14M5 12h14",
  edit: "M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",
  trash: "M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6M10 11v6M14 11v6",
  close: "M6 6l12 12M18 6 6 18",
  grip: "M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01",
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
  return bindQuickCommands(container, host, {
    ...options,
    input: options.input ?? root.querySelector<HTMLTextAreaElement>('[id$="-chat-input"]'),
  })
}

export function bindChatQuickCommandSettings(container: HTMLElement, host: ZoteroLike): () => void {
  container.dataset.chatQuickCommandsSettings = "true"
  return bindQuickCommands(container, host, { surface: "settings" })
}

function bindQuickCommands(
  container: HTMLElement,
  host: ZoteroLike | null | undefined,
  options: BindChatQuickCommandsOptions | { surface: "settings" },
): () => void {
  const doc = container.ownerDocument
  const chat = options.surface === "settings" ? null : options
  const input = chat?.input
  const instanceId = `jdx-qcmd-${Math.random().toString(36).slice(2, 10)}`
  const panelId = `${instanceId}-panel`
  const dialogTitleId = `${instanceId}-dialog-title`
  const nameInputId = `${instanceId}-name`
  const contentInputId = `${instanceId}-content`

  let disposed = false
  let commands = readChatQuickCommands(host)
  let expanded = chat ? readChatQuickCommandsExpanded(host, chat.surface) : true
  let editorMode: EditorMode | null = null
  let pendingDeleteId: string | null = null
  let ignorePrefSync = false
  let dragSource: HTMLElement | null = null
  let dropTarget: HTMLElement | null = null
  const selectedIds = new Set<string>()
  let pendingBulkDelete: Set<string> | null = null
  let copyingSelection = false

  // 头部栏：不展开时 toggle、横向可滚轮滚动的标题胶囊与新建按钮位于同一行；展开时显示完整管理列表。
  const header = element(doc, "div", chat ? "jdx-quick-commands-header" : "jdx-manager-actions jdx-pref-actions")
  const toggleButton = element(doc, "button", "jdx-quick-commands-toggle")
  toggleButton.type = "button"
  toggleButton.dataset.quickCommandsToggle = "true"
  toggleButton.setAttribute("aria-controls", panelId)
  const toggleLabel = element(doc, "span", "jdx-quick-commands-toggle-label", uiText('chat-quick-commands-ui.quick-commands'))
  const countBadge = element(doc, "span", "jdx-quick-commands-count")
  const chevron = createChevron(doc, "jdx-quick-commands-chevron", "down", 14)
  toggleButton.append(createSvgIcon(doc, "bolt", 14), toggleLabel, countBadge, chevron)

  const stripDivider = element(doc, "span", "jdx-quick-commands-divider")
  stripDivider.setAttribute("aria-hidden", "true")

  const collapsedStrip = element(doc, "div", "jdx-quick-commands-strip")
  collapsedStrip.setAttribute("role", "list")
  collapsedStrip.setAttribute("aria-label", uiText('chat-quick-commands-ui.quick-commands'))

  const headerActions = element(doc, "div", "jdx-quick-commands-header-actions")
  const newButton = element(doc, "button", chat ? "jdx-quick-commands-header-btn" : "jdx-manager-primary jdx-pref-primary")
  newButton.type = "button"
  newButton.dataset.quickCommandsNew = "true"
  newButton.setAttribute("aria-label", uiText('chat-quick-commands-ui.new-quick-command'))
  if (chat) newButton.append(createSvgIcon(doc, "plus", 13), element(doc, "span", "", uiText('chat-quick-commands-ui.new')))
  else newButton.textContent = uiText('chat-quick-commands-ui.new-command')

  if (chat) {
    headerActions.append(newButton)
    header.append(toggleButton, stripDivider, collapsedStrip, headerActions)
  } else {
    header.append(newButton)
  }

  // 可折叠内容区
  const panel = element(doc, "section", "jdx-quick-commands-panel")
  panel.id = panelId
  panel.setAttribute("aria-label", uiText('chat-quick-commands-ui.quick-commands-2'))

  const statusNode = element(doc, "div", chat ? "jdx-quick-commands-status" : "jdx-manager-inline-status")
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
  closeDialogButton.title = uiText('dialog.close')
  closeDialogButton.setAttribute("aria-label", uiText('chat-quick-commands-ui.close-dialog'))
  closeDialogButton.append(createSvgIcon(doc, "close", 16))
  dialogHeader.append(editorHeading, closeDialogButton)

  const dialogBody = element(doc, "div", "jdx-quick-command-dialog-body")
  const dialogStatusNode = element(doc, "div", "jdx-quick-command-dialog-status")
  dialogStatusNode.setAttribute("role", "status")
  dialogStatusNode.setAttribute("aria-live", "polite")

  const nameField = element(doc, "div", "jdx-quick-command-field")
  const nameLabel = element(doc, "label", "", uiText('chat-quick-commands-ui.name'))
  nameLabel.setAttribute("for", nameInputId)
  const nameInput = element(doc, "input")
  nameInput.id = nameInputId
  nameInput.type = "text"
  nameInput.maxLength = MAX_QUICK_COMMAND_NAME_LENGTH
  nameInput.placeholder = uiText('chat-quick-commands-ui.e-g-core-contributions')
  nameField.append(nameLabel, nameInput)

  const contentField = element(doc, "div", "jdx-quick-command-field")
  const contentLabel = element(doc, "label", "", uiText('chat-quick-commands-ui.prompt'))
  contentLabel.setAttribute("for", contentInputId)
  const contentInput = element(doc, "textarea")
  contentInput.id = contentInputId
  contentInput.rows = 5
  contentInput.maxLength = MAX_QUICK_COMMAND_CONTENT_LENGTH
  contentInput.placeholder = uiText('chat-quick-commands-ui.enter-the-prompt-to-insert-into-the')
  contentField.append(contentLabel, contentInput)
  dialogBody.append(dialogStatusNode, nameField, contentField)

  const editorActions = element(doc, "footer", "jdx-quick-command-dialog-actions")
  const cancelButton = element(doc, "button", "jdx-quick-command-cancel", uiText('dialog.cancel'))
  cancelButton.type = "button"
  const saveButton = element(doc, "button", "jdx-manager-primary jdx-quick-command-save", uiText('chat-history-ui.save'))
  saveButton.type = "submit"
  editorActions.append(cancelButton, saveButton)

  editorForm.append(dialogHeader, dialogBody, editorActions)
  dialogOverlay.append(dialogBackdrop, editorForm)

  const listHost = element(doc, "div", "jdx-quick-commands-body")
  const reorderHelp = element(doc, "p", "jdx-manager-settings-note jdx-pref-card-note", uiText('chat-quick-commands-ui.drag-a-handle-or-focus-it-and'))
  reorderHelp.id = `${instanceId}-reorder-help`

  const copySelected = action(doc, uiText('chat-quick-commands-ui.copy-selected'), () => { void copySelection() })
  copySelected.dataset.action = "copy-selected"
  const deleteSelected = action(doc, uiText('chat-quick-commands-ui.delete-selected'), openBulkDelete)
  deleteSelected.dataset.action = "delete-selected"
  deleteSelected.classList.add("jdx-manager-danger", "jdx-pref-danger")
  const clearSelected = action(doc, uiText('chat-quick-commands-ui.clear-selection'), () => {
    setAllSelected(false)
    selectAll.focus()
  })
  clearSelected.dataset.action = "clear-selection"
  clearSelected.classList.add("jdx-settings-link")
  const selectionCount = element(doc, "span", "jdx-quick-command-selection-count")
  selectionCount.setAttribute("aria-live", "polite")
  const selectionSummary = element(doc, "div", "jdx-quick-command-selection-summary")
  selectionSummary.append(selectionCount, clearSelected)

  const bulkConfirmation = element(doc, "div", "jdx-quick-command-bulk-confirm")
  const bulkPrompt = element(doc, "span", "jdx-quick-command-confirm-text")
  bulkPrompt.id = `${instanceId}-bulk-delete-prompt`
  bulkConfirmation.setAttribute("role", "group")
  bulkConfirmation.setAttribute("aria-labelledby", bulkPrompt.id)
  const bulkActions = element(doc, "div", "jdx-manager-actions jdx-pref-actions")
  const cancelBulk = action(doc, uiText('dialog.cancel'), cancelBulkDelete)
  cancelBulk.dataset.action = "cancel-delete-selected"
  const confirmBulk = action(doc, uiText('chat-quick-commands-ui.delete'), applyBulkDelete)
  confirmBulk.dataset.action = "confirm-delete-selected"
  confirmBulk.classList.add("jdx-manager-danger", "jdx-pref-danger")
  bulkActions.append(cancelBulk, confirmBulk)
  bulkConfirmation.append(bulkPrompt, bulkActions)
  bulkConfirmation.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      cancelBulkDelete()
    }
  })

  const selectAll = createSelectionCheckbox("select-all", uiText('chat-quick-commands-ui.select-all-quick-commands'))
  selectAll.addEventListener("change", () => setAllSelected(selectAll.checked))
  const listHeading = element(doc, "div", "jdx-quick-command-list-heading")
  const columnNames = element(doc, "div", "jdx-quick-command-row-text")
  columnNames.append(
    element(doc, "span", "", uiText('chat-quick-commands-ui.name')),
    element(doc, "span", "", uiText('chat-quick-commands-ui.prompt')),
  )
  listHeading.append(wrapCheckbox(selectAll), columnNames)

  if (!chat) {
    header.append(copySelected, deleteSelected, selectionSummary)
    panel.append(listHeading)
  }
  panel.append(listHost)
  if (chat) container.replaceChildren(header, statusNode, panel)
  else container.replaceChildren(header, bulkConfirmation, statusNode, reorderHelp, panel)

  function createSelectionCheckbox(actionName: string, label: string) {
    const checkbox = element(doc, "input")
    checkbox.type = "checkbox"
    checkbox.dataset.action = actionName
    checkbox.setAttribute("aria-label", label)
    return checkbox
  }

  function wrapCheckbox(checkbox: HTMLInputElement) {
    const label = element(doc, "label", "jdx-quick-command-checkbox")
    label.append(checkbox)
    return label
  }

  function updateSelection() {
    const count = selectedIds.size
    const confirming = pendingBulkDelete !== null
    selectAll.checked = count > 0 && count === commands.length
    selectAll.indeterminate = count > 0 && count < commands.length
    copySelected.disabled = count === 0 || confirming
    deleteSelected.disabled = count === 0 || confirming
    selectionSummary.hidden = count === 0
    const summary = count ? uiText('chat-quick-commands-ui.selected', { count }) : ""
    if (selectionCount.textContent !== summary) selectionCount.textContent = summary
    bulkConfirmation.hidden = !confirming
    if (pendingBulkDelete) {
      const total = pendingBulkDelete.size
      bulkPrompt.textContent = uiText(
        `删除选中的 ${total} 条快捷指令？`,
        total === 1 ? "Delete the selected quick command?" : `Delete the ${total} selected quick commands?`,
      )
    }
    listHost.querySelectorAll<HTMLInputElement>('input[data-action="select-command"]').forEach(checkbox => {
      checkbox.checked = selectedIds.has(checkbox.dataset.commandId ?? "")
    })
  }

  function setAllSelected(checked: boolean) {
    selectedIds.clear()
    if (checked) for (const command of commands) selectedIds.add(command.id)
    pendingBulkDelete = null
    setStatus("")
    updateSelection()
  }

  async function copySelection() {
    const selected = commands.filter(command => selectedIds.has(command.id))
    if (!selected.length || copyingSelection) return
    const count = selected.length
    copyingSelection = true
    copySelected.setAttribute("aria-busy", "true")
    const copied = await copyTextToClipboard(host ?? null, selected.map(command => `${command.name}\n${command.content}`).join("\n\n"))
      .catch(() => false)
    copyingSelection = false
    if (disposed) return
    copySelected.removeAttribute("aria-busy")
    setStatus(copied
      ? uiText('chat-quick-commands-ui.copied', { count })
      : uiText('chat-quick-commands-ui.could-not-copy-the-quick-commands-please'),
    copied ? "success" : "error")
  }

  function openBulkDelete() {
    if (!selectedIds.size) return
    pendingBulkDelete = new Set(selectedIds)
    pendingDeleteId = null
    setStatus("")
    render()
    cancelBulk.focus()
  }

  function cancelBulkDelete() {
    pendingBulkDelete = null
    updateSelection()
    deleteSelected.focus()
  }

  function applyBulkDelete() {
    const ids = pendingBulkDelete
    if (!ids) return
    handlePreferenceChange(() => deleteChatQuickCommands(host, ids), result => {
      const count = commands.filter(command => ids.has(command.id)).length
      commands = result.commands
      if (result.ok) {
        pendingBulkDelete = null
        setStatus(uiText(
          `已删除 ${count} 条快捷指令。`,
          count === 1 ? "Deleted 1 quick command." : `Deleted ${count} quick commands.`,
        ), "success")
      } else {
        setStatus(result.error ?? "", "error")
      }
      render()
      if (pendingBulkDelete) confirmBulk.focus()
      else (commands.length ? selectAll : newButton).focus()
    })
  }

  function handlePreferenceChange<T>(change: () => T | Promise<T>, done: (result: T) => void) {
    if (disposed || ignorePrefSync) return
    ignorePrefSync = true
    const finish = (result: T) => {
      ignorePrefSync = false
      if (disposed) return
      saveButton.disabled = false
      done(result)
    }
    const result = change()
    if (result instanceof Promise) {
      saveButton.disabled = true
      void result.then(finish)
    } else finish(result)
  }

  function setStatus(message: string, kind: "idle" | "error" | "success" = "idle") {
    statusNode.textContent = message
    if (message) statusNode.dataset.kind = kind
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
      ? uiText('chat-quick-commands-ui.edit-quick-command')
      : uiText('chat-quick-commands-ui.new-quick-command')
    copyDialogTheme(container, dialogOverlay)
    const portalRoot = doc.body || doc.documentElement
    if (portalRoot && dialogOverlay.parentElement !== portalRoot) {
      portalRoot.append(dialogOverlay)
    }
  }

  function applyCommand(command: ChatQuickCommand) {
    if (chat?.onApply) {
      setStatus("")
      chat.onApply(command)
      return
    }
    if (!input) return
    if (input.disabled) {
      setStatus(
        uiText('chat-quick-commands-ui.configure-or-connect-a-chat-model-before'),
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
    if (ignorePrefSync) return
    setStatus("")
    setDialogStatus("")
    pendingDeleteId = null
    pendingBulkDelete = null
    editorMode = { kind: "new" }
    nameInput.value = ""
    contentInput.value = ""
    render()
    nameInput.focus()
  }

  function openEditEditor(command: ChatQuickCommand) {
    if (ignorePrefSync) return
    setStatus("")
    setDialogStatus("")
    pendingDeleteId = null
    pendingBulkDelete = null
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

  function findCommandControl(commandId: string, actionName?: string): HTMLElement | null {
    const selector = actionName ? `[data-action="${actionName}"][data-command-id]` : "button[data-command-id]"
    return Array.from(container.querySelectorAll<HTMLElement>(selector)).find(control => control.dataset.commandId === commandId) ?? null
  }

  function closeEditor(restoreFocus = false) {
    if (ignorePrefSync) return
    const previous = editorMode
    editorMode = null
    setDialogStatus("")
    render()
    if (!restoreFocus) return
    if (previous?.kind === "edit") {
      const editBtn = findCommandControl(previous.id, "edit")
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
    const button = findCommandControl(target.id, "delete")
      ?? findCommandControl(target.id)
      ?? newButton
    button.focus()
  }

  function renderEmptyState() {
    const empty = element(doc, "div", "jdx-quick-commands-empty")
    const note = element(
      doc,
      "p",
      "jdx-quick-commands-empty-note",
      uiText('chat-quick-commands-ui.no-quick-commands-yet-create-one-for'),
    )
    const actions = element(doc, "div", "jdx-quick-commands-empty-actions")
    const createBtn = element(doc, "button", "jdx-quick-commands-empty-btn", uiText('chat-quick-commands-ui.new-command'))
    createBtn.type = "button"
    createBtn.addEventListener("click", openNewEditor)
    const restoreBtn = element(doc, "button", "jdx-quick-commands-empty-btn", uiText('chat-quick-commands-ui.restore-examples'))
    restoreBtn.type = "button"
    restoreBtn.dataset.quickCommandsRestore = "true"
    restoreBtn.addEventListener("click", () => {
      handlePreferenceChange(() => restoreDefaultChatQuickCommands(host), result => {
        commands = result.commands
        if (!result.ok) setStatus(result.error ?? "", "error")
        else setStatus("")
        render()
      })
    })
    if (chat) actions.append(createBtn)
    actions.append(restoreBtn)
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

  function setDropTarget(row: HTMLElement | null, placement?: DropPlacement) {
    if (row && dropTarget === row && row.dataset.dropPlacement === placement) return
    if (dropTarget) delete dropTarget.dataset.dropPlacement
    dropTarget = row
    if (row && placement) row.dataset.dropPlacement = placement
  }

  function clearDrag() {
    if (dragSource) delete dragSource.dataset.dragging
    dragSource = null
    setDropTarget(null)
  }

  function moveCommand(commandId: string, targetId: string, placement: DropPlacement, restoreFocus: boolean) {
    handlePreferenceChange(() => moveChatQuickCommand(host, commandId, targetId, placement), result => {
      const oldIndex = commands.findIndex(command => command.id === commandId)
      commands = result.commands
      if (!result.ok) {
        setStatus(result.error ?? "", "error")
      } else {
        const newIndex = commands.findIndex(command => command.id === commandId)
        const name = commands[newIndex]?.name
        if (newIndex !== oldIndex && name) {
          setStatus(uiText('chat-quick-commands-ui.saved-moved-to-position', { name, value: newIndex + 1 }), "success")
        }
      }
      render()
      if (restoreFocus) (findCommandControl(commandId, "reorder") ?? newButton).focus()
    })
  }

  function bindReorderHandle(row: HTMLElement, command: ChatQuickCommand, index: number) {
    const handle = element(doc, "button", "jdx-quick-command-icon-btn jdx-quick-command-reorder")
    handle.type = "button"
    handle.dataset.action = "reorder"
    handle.dataset.commandId = command.id
    handle.disabled = commands.length < 2
    handle.draggable = !handle.disabled
    handle.title = uiText('chat-quick-commands-ui.drag-to-reorder')
    handle.setAttribute("aria-label", uiText('chat-quick-commands-ui.reorder', { name: command.name }))
    handle.setAttribute("aria-describedby", reorderHelp.id)
    handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown")
    handle.append(createSvgIcon(doc, "grip", 16))
    handle.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
      event.preventDefault()
      const direction = event.key === "ArrowUp" ? -1 : 1
      const target = commands[index + direction]
      if (target) moveCommand(command.id, target.id, direction < 0 ? "before" : "after", true)
    })
    handle.addEventListener("dragstart", event => {
      if (handle.disabled || !event.dataTransfer) {
        event.preventDefault()
        return
      }
      clearDrag()
      event.dataTransfer.setData("application/x-jadense-quick-command", command.id)
      event.dataTransfer.effectAllowed = "move"
      dragSource = row
      row.dataset.dragging = "true"
    })
    handle.addEventListener("dragend", clearDrag)
    return handle
  }

  function bindDropTarget(row: HTMLElement, command: ChatQuickCommand) {
    function placementAt(y: number): DropPlacement {
      const bounds = row.getBoundingClientRect()
      return y < bounds.top + bounds.height / 2 ? "before" : "after"
    }
    row.addEventListener("dragover", event => {
      if (!dragSource || dragSource === row || !event.dataTransfer) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "move"
      setDropTarget(row, placementAt(event.clientY))
    })
    row.addEventListener("dragleave", event => {
      const related = event.relatedTarget
      if (dropTarget === row && (!related || !("nodeType" in related) || !row.contains(related as Node))) {
        setDropTarget(null)
      }
    })
    row.addEventListener("drop", event => {
      const sourceId = dragSource?.dataset.commandId
      if (!sourceId || sourceId === command.id) return
      event.preventDefault()
      const restoreFocus = dragSource?.contains(doc.activeElement) ?? false
      clearDrag()
      moveCommand(sourceId, command.id, placementAt(event.clientY), restoreFocus)
    })
  }

  function renderExpandedList() {
    const rows = element(doc, "div", "jdx-quick-commands-rows")
    rows.setAttribute("role", "list")
    commands.forEach((command, index) => {
      const row = element(doc, "div", "jdx-quick-command-row")
      row.setAttribute("role", "listitem")
      row.dataset.commandId = command.id
      if (!chat) bindDropTarget(row, command)
      if (editorMode?.kind === "edit" && editorMode.id === command.id) {
        row.dataset.editing = "true"
      }

      if (pendingDeleteId === command.id) {
        row.classList.add("jdx-quick-command-row-confirm")
        const prompt = element(
          doc,
          "span",
          "jdx-quick-command-confirm-text",
          uiText('chat-quick-commands-ui.delete-2', { name: command.name }),
        )
        const confirmActions = element(doc, "div", "jdx-quick-command-confirm-actions")
        const cancelDelete = element(doc, "button", "jdx-quick-command-confirm-cancel", uiText('dialog.cancel'))
        cancelDelete.type = "button"
        cancelDelete.dataset.action = "cancel-delete"
        cancelDelete.addEventListener("click", () => {
          pendingDeleteId = null
          render()
          findCommandControl(command.id, "delete")?.focus()
        })
        const confirmDelete = element(doc, "button", "jdx-quick-command-confirm-danger", uiText('chat-quick-commands-ui.delete'))
        confirmDelete.type = "button"
        confirmDelete.dataset.action = "confirm-delete"
        confirmDelete.addEventListener("click", () => {
          handlePreferenceChange(() => deleteChatQuickCommand(host, command.id), result => {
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
        const text = chat
          ? element(doc, "button", "jdx-quick-command-row-use")
          : element(doc, "div", "jdx-quick-command-row-text")
        text.title = chat
          ? `${command.name}\n${uiText('chat-quick-commands-ui.click-to-insert-into-input', { content: command.content })}`
          : `${command.name}\n${command.content}`
        if (chat) {
          const useButton = text as HTMLButtonElement
          useButton.type = "button"
          useButton.dataset.commandId = command.id
          useButton.addEventListener("click", () => applyCommand(command))
        } else {
          const checkbox = createSelectionCheckbox("select-command", uiText('chat-quick-commands-ui.select', { name: command.name }))
          checkbox.dataset.commandId = command.id
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) selectedIds.add(command.id)
            else selectedIds.delete(command.id)
            pendingBulkDelete = null
            setStatus("")
            updateSelection()
          })
          row.append(wrapCheckbox(checkbox), bindReorderHandle(row, command, index))
        }
        const nameNode = element(doc, "strong", "jdx-quick-command-row-name", command.name)
        const previewNode = element(doc, "span", "jdx-quick-command-row-preview", summarizeContent(command.content))
        text.append(nameNode, previewNode)

        const rowActions = element(doc, "div", "jdx-quick-command-row-actions")
        const editBtn = element(doc, "button", "jdx-quick-command-icon-btn")
        editBtn.type = "button"
        editBtn.dataset.action = "edit"
        editBtn.dataset.commandId = command.id
        const editLabel = uiText('chat-quick-commands-ui.edit', { name: command.name })
        editBtn.title = uiText('chat-quick-commands-ui.edit-2')
        editBtn.setAttribute("aria-label", editLabel)
        editBtn.append(createSvgIcon(doc, "edit", 14))
        editBtn.addEventListener("click", () => openEditEditor(command))

        const deleteBtn = element(doc, "button", "jdx-quick-command-icon-btn jdx-quick-command-delete-btn")
        deleteBtn.type = "button"
        deleteBtn.dataset.action = "delete"
        deleteBtn.dataset.commandId = command.id
        const deleteLabel = uiText('chat-quick-commands-ui.delete-3', { name: command.name })
        deleteBtn.title = uiText('chat-history-ui.delete')
        deleteBtn.setAttribute("aria-label", deleteLabel)
        deleteBtn.append(createSvgIcon(doc, "trash", 14))
        deleteBtn.addEventListener("click", () => {
          setStatus("")
          pendingBulkDelete = null
          pendingDeleteId = command.id
          render()
          listHost.querySelector<HTMLButtonElement>('button[data-action="cancel-delete"]')?.focus()
        })

        rowActions.append(editBtn, deleteBtn)
        row.append(text, rowActions)
      }
      rows.append(row)
    })
    listHost.replaceChildren(rows)
  }

  function render() {
    if (disposed) return
    clearDrag()
    const showCollapsedStrip = !expanded && commands.length > 0
    if (chat) {
      container.dataset.expanded = String(expanded)
      container.dataset.hasStrip = String(showCollapsedStrip)
    }
    toggleButton.setAttribute("aria-expanded", String(expanded))
    toggleButton.title = expanded
      ? uiText('chat-quick-commands-ui.collapse-quick-command-list')
      : uiText('chat-quick-commands-ui.expand-quick-command-list')
    countBadge.textContent = String(commands.length)
    countBadge.hidden = commands.length === 0

    const atLimit = commands.length >= MAX_QUICK_COMMANDS && editorMode?.kind !== "new"
    newButton.disabled = atLimit
    newButton.setAttribute("aria-haspopup", "dialog")
    newButton.setAttribute("aria-expanded", String(editorMode?.kind === "new"))
    newButton.title = atLimit
      ? uiText('chat-quick-commands-ui.up-to-quick-commands', { MAX_QUICK_COMMANDS })
      : uiText('chat-quick-commands-ui.new-quick-command')

    stripDivider.hidden = !showCollapsedStrip
    collapsedStrip.hidden = !showCollapsedStrip
    panel.hidden = !expanded
    reorderHelp.hidden = commands.length < 2

    syncDialogMount()

    if (!expanded) {
      if (showCollapsedStrip) renderCollapsedStrip()
      else collapsedStrip.replaceChildren()
      listHost.replaceChildren()
      chat?.onLayoutChange?.()
      return
    }

    collapsedStrip.replaceChildren()

    if (commands.length === 0) {
      renderEmptyState()
    } else {
      renderExpandedList()
    }

    if (!chat) {
      const existingIds = new Set(commands.map(command => command.id))
      for (const id of selectedIds) {
        if (!existingIds.has(id)) {
          selectedIds.delete(id)
          if (pendingBulkDelete?.has(id)) pendingBulkDelete = null
        }
      }
      listHeading.hidden = commands.length === 0
      updateSelection()
    }
    chat?.onLayoutChange?.()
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
    if (!chat) return
    const next = !expanded
    handlePreferenceChange(() => saveChatQuickCommandsExpanded(host, chat.surface, next), saved => {
      expanded = next
      if (!expanded) {
        pendingDeleteId = null
        setStatus("")
      }
      if (!saved && host) setStatus(uiText('chat-quick-commands-ui.could-not-save-the-expanded-state-please'), "error")
      commands = readChatQuickCommands(host)
      render()
    })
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
    const id = editorMode.kind === "edit" ? editorMode.id : undefined
    handlePreferenceChange(() => saveChatQuickCommand(host, { id, name: nameInput.value, content: contentInput.value }), result => {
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
        const target = findCommandControl(savedId, chat ? undefined : "edit")
        target?.focus()
      }
    })
  })

  function syncPreferences() {
    if (disposed || ignorePrefSync) return
    const active = doc.activeElement?.closest<HTMLElement>("[data-command-id][data-action]")
    const keepFocus = !chat && active && container.contains(active) ? active.dataset : null
    const hadConfirmationFocus = !chat && bulkConfirmation.contains(doc.activeElement)
    const wasExpanded = expanded
    commands = readChatQuickCommands(host)
    if (chat) expanded = readChatQuickCommandsExpanded(host, chat.surface)
    const editingId = editorMode?.kind === "edit" ? editorMode.id : null
    if (wasExpanded && !expanded) {
      pendingDeleteId = null
      setStatus("")
    }
    if (editingId && !commands.some(item => item.id === editingId)) {
      editorMode = null
      setDialogStatus("")
      setStatus(
        uiText('chat-quick-commands-ui.the-quick-command-you-were-editing-was'),
        "error",
      )
    }
    if (pendingDeleteId && !commands.some(item => item.id === pendingDeleteId)) {
      pendingDeleteId = null
    }
    render()
    if (keepFocus?.commandId) {
      (findCommandControl(keepFocus.commandId, keepFocus.action) ?? newButton).focus({ preventScroll: true })
    } else if (hadConfirmationFocus && !pendingBulkDelete) {
      (commands.length ? selectAll : newButton).focus({ preventScroll: true })
    }
  }

  const stopObserving = chat
    ? observeChatQuickCommands(host, chat.surface, syncPreferences)
    : observeChatQuickCommandLibrary(host, syncPreferences)

  render()

  return () => {
    disposed = true
    stopObserving()
    if (dialogOverlay.isConnected) dialogOverlay.remove()
    container.replaceChildren()
  }
}
