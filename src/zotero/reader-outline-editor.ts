import { OutlineTranslationEditError, type OutlineTitle } from './pdf-outline-translation'
import { action, element, notice } from './ui/controls'
import { uiText } from './ui-preferences'

export const OUTLINE_EDITOR_STYLE = `
[data-jadense-outline-editor] {
  box-sizing: border-box; width: min(520px, calc(100% - 24px)); max-height: calc(100% - 24px);
  position: fixed; inset: 0; margin: auto; height: fit-content;
  padding: 0; border: var(--material-border, 1px solid ButtonBorder); border-radius: 8px;
  color: var(--fill-primary, CanvasText); background: var(--material-background, Canvas);
  font-size: calc(13px * var(--jdx-font-scale, 1)); line-height: 1.45;
}
[data-jadense-outline-editor]::backdrop { background: rgb(0 0 0 / .3) }
[data-jadense-outline-editor][open] { display: grid; grid-template-rows: auto minmax(0, 1fr) }
[data-jadense-outline-editor] h2 { margin: 0; padding: 14px 16px 10px; font-size: 1.15em; overflow-wrap: anywhere }
[data-jadense-outline-editor] form { min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr) auto auto }
.jdx-outline-editor-focus-guard { position: absolute; width: 1px; height: 1px; overflow: hidden; pointer-events: none }
.jdx-outline-editor-rows { display: grid; align-content: start; gap: 12px; padding: 4px 16px 14px; overflow: auto }
.jdx-outline-editor-rows label { display: grid; gap: 4px; overflow-wrap: anywhere }
.jdx-outline-editor-rows input {
  box-sizing: border-box; width: 100%; min-width: 0; padding: 5px 8px; font: inherit;
  border: var(--material-border, 1px solid ButtonBorder); border-radius: 5px;
  background: var(--material-background, Canvas); color: inherit;
}
[data-jadense-outline-editor] .jdx-notice { margin: 0 16px 8px; overflow-wrap: anywhere }
[data-jadense-outline-editor] .jdx-notice:empty { display: none }
.jdx-outline-editor-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: 6px; padding: 8px 16px; border-top: var(--material-border-quinary, 1px solid ButtonBorder) }
.jdx-outline-editor-actions .jdx-button { padding: 5px 10px; border: 1px solid transparent; border-radius: 5px; font: inherit; color: inherit }
.jdx-outline-editor-actions .jdx-button:enabled:hover { background: var(--fill-quinary, ButtonFace) }
.jdx-outline-editor-actions .jdx-button-primary {
  appearance: none; border: 0; background: var(--jdx-green); color: var(--material-background, Canvas); font-weight: normal;
}
.jdx-outline-editor-actions .jdx-button-primary:enabled:hover { background: color-mix(in srgb, var(--jdx-green) 93%, var(--fill-primary, CanvasText)) }
.jdx-outline-editor-actions .jdx-button:disabled { opacity: .55 }
[data-jadense-outline-editor] :is(input, button):focus-visible { outline: 2px solid var(--color-focus-search, Highlight); outline-offset: 1px }
`

export function openOutlineEditor(
  doc: Document, outline: OutlineTitle[], previousTitles: string[], fontScale: number,
  onSave: (titles: string[]) => Promise<void>, onClose: () => void,
): () => void {
  const title = element(doc, 'h2', '', uiText('reader-outline-editor.edit-outline-translation'))
  title.id = 'jdx-outline-editor-title'
  const dialog = element(doc, 'dialog', 'overlay')
  dialog.setAttribute('data-jadense-outline-editor', '')
  dialog.setAttribute('aria-labelledby', title.id)
  dialog.style.setProperty('--jdx-font-scale', String(fontScale / 100))
  const form = element(doc, 'form')
  const rows = element(doc, 'div', 'jdx-outline-editor-rows')
  const fields: Array<{ input: HTMLInputElement; index: number; initial: string }> = []
  let index = 0
  const appendRows = (items: OutlineTitle[], depth: number) => {
    for (const item of items) {
      const row = index++
      if (item.title.trim()) {
        const label = element(doc, 'label')
        label.style.marginInlineStart = `${Math.min(depth, 4) * 12}px`
        const source = element(doc, 'span', '', item.title)
        source.dir = 'auto'
        const input = element(doc, 'input')
        input.type = 'text'
        input.tabIndex = 0
        input.setAttribute('data-tabstop', '1')
        input.dir = 'auto'
        input.required = true
        input.value = previousTitles[row]
        input.setAttribute('autocomplete', 'off')
        label.append(source, input)
        rows.append(label)
        fields.push({ input, index: row, initial: input.value })
      }
      appendRows(item.items, depth + 1)
    }
  }
  appendRows(outline, 0)

  let disposed = false
  let saving = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    if (dialog.open) dialog.close()
    dialog.remove()
    onClose()
  }
  const cancel = action(doc, uiText('dialog.cancel'), dispose)
  cancel.tabIndex = 0
  cancel.setAttribute('data-tabstop', '1')
  cancel.setAttribute('data-jadense-outline-cancel', '')
  const saveLabel = uiText('chat-history-ui.save')
  const save = element(doc, 'button', 'jdx-button jdx-button-primary', saveLabel)
  save.type = 'submit'
  save.tabIndex = 0
  save.disabled = true
  save.setAttribute('data-jadense-outline-save', '')
  const actions = element(doc, 'div', 'jdx-outline-editor-actions')
  actions.append(cancel, save)
  const error = notice(doc)
  error.setAttribute('role', 'alert')
  form.append(rows, error, actions)
  // Zotero advances between data-tabstop groups and hands off to its chrome at the edges.
  // Keep that traversal in the modal by redirecting the two boundary stops.
  const focusGuard = (before: boolean) => {
    const guard = element(doc, 'span', 'jdx-outline-editor-focus-guard')
    guard.tabIndex = -1
    guard.setAttribute('aria-hidden', 'true')
    guard.setAttribute('data-tabstop', '1')
    guard.addEventListener('focus', () => {
      let target = fields[0]?.input as HTMLElement | undefined
      if (before) {
        target = fields.at(-1)?.input
        if (!cancel.disabled) target = cancel
        if (!save.disabled) target = save
      }
      target?.focus()
    })
    return guard
  }
  dialog.append(focusGuard(true), title, form, focusGuard(false))

  form.addEventListener('input', () => {
    error.textContent = ''
    save.disabled = saving || !fields.some(({ input, initial }) => input.value !== initial)
    if (save.disabled) save.removeAttribute('data-tabstop')
    else save.setAttribute('data-tabstop', '1')
  })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (disposed || saving || save.disabled) return
    const titles = previousTitles.slice()
    for (const { input, index, initial } of fields) {
      if (input.value === initial) continue
      const value = input.value.trim()
      if (!value) {
        error.textContent = uiText('reader-outline-editor.a-translated-heading-cannot-be-empty')
        input.focus()
        return
      }
      titles[index] = value
    }
    saving = true
    save.disabled = cancel.disabled = true
    save.removeAttribute('data-tabstop')
    cancel.removeAttribute('data-tabstop')
    save.textContent = uiText('reader-outline-editor.saving')
    for (const { input } of fields) input.readOnly = true
    error.textContent = ''
    try {
      await onSave(titles)
      dispose()
    } catch (cause) {
      if (disposed) return
      error.textContent = cause instanceof OutlineTranslationEditError ? cause.message
        : uiText('pdf-outline-translation.could-not-save-the-outline-translation-try')
      saving = false
      save.disabled = cancel.disabled = false
      save.setAttribute('data-tabstop', '1')
      cancel.setAttribute('data-tabstop', '1')
      save.textContent = saveLabel
      for (const { input } of fields) input.readOnly = false
    }
  })
  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    if (!saving) dispose()
  })
  dialog.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault()
      // Keep the modal in place during the Reader's deferred Escape focus change.
      if (!saving) doc.defaultView?.setTimeout(dispose, 0)
    }
  })
  dialog.addEventListener('keyup', event => event.stopPropagation())
  doc.body.append(dialog)
  try {
    dialog.showModal()
    fields[0]?.input.focus()
  } catch (cause) {
    dialog.remove()
    throw cause
  }
  return dispose
}
