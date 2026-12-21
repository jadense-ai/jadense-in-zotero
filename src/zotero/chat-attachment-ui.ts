/** 工作台和 Reader 共用附件卡片：文件名、类型、体积和文字预览使用安全 DOM。 */
import { fileSizeLabel, isChatFile, type ChatFileInput, type ChatUploadInput, type LocalChatFile } from '@/chat/file-input'
import { element } from './ui/controls'
import { uiText } from './ui-preferences'
import { readChatFile } from './chat-files'

export function fileCard(doc: Document, file: Pick<ChatFileInput, 'name' | 'size' | 'warning'>, state: string) {
  const card = element(doc, 'div', 'jdx-chat-file-card')
  const type = file.name.split('.').pop()?.toUpperCase().slice(0, 8) || 'FILE'
  const icon = element(doc, 'span', 'jdx-chat-file-icon', type); icon.setAttribute('aria-hidden', 'true')
  const info = element(doc, 'div', 'jdx-chat-file-info')
  const name = element(doc, 'strong', 'jdx-chat-file-name', file.name); name.title = file.name
  info.append(name, element(doc, 'small', 'jdx-chat-file-meta', `${type} · ${fileSizeLabel(file.size)} · ${state}`))
  card.append(icon, info)
  if (file.warning) { card.dataset.warning = 'true'; info.append(element(doc, 'small', 'jdx-chat-file-warning', file.warning)) }
  return card
}

export function renderUploadDraft(container: HTMLElement, upload: ChatUploadInput | undefined, remove: () => void) {
  const doc = container.ownerDocument
  container.replaceChildren(); container.hidden = !upload
  if (!upload) return
  let card: HTMLElement
  if (isChatFile(upload)) card = fileCard(doc, upload, uiText('chat-attachment-ui.ready'))
  else {
    card = element(doc, 'div', 'jdx-chat-file-card')
    const img = element(doc, 'img'); img.src = upload.dataUrl; img.alt = upload.name || uiText('chat-attachment-ui.image')
    card.append(img, element(doc, 'strong', 'jdx-chat-file-name', upload.name || uiText('chat-attachment-ui.image')))
  }
  const button = element(doc, 'button', 'jdx-chat-file-remove', '×'); button.type = 'button'
  button.title = uiText('chat-attachment-ui.remove-attachment'); button.setAttribute('aria-label', `${button.title}: ${upload.name || ''}`)
  button.onclick = remove
  card.append(button); container.append(card)
}

export function renderFileMessage(container: HTMLElement, attachment: LocalChatFile) {
  const doc = container.ownerDocument
  const pdf = attachment.mimeType === 'application/pdf'
  const details = element(doc, 'details', 'jdx-chat-file-message')
  const summary = element(doc, 'summary'); summary.append(fileCard(doc, attachment, pdf
    ? uiText('chat-attachment-ui.read-on-demand')
    : uiText('chat-attachment-ui.view-text')))
  const preview = element(doc, 'pre', 'jdx-chat-file-text', uiText('chat-attachment-ui.loading-attachment'))
  details.append(summary, preview); container.append(details)
  let loaded = false
  details.addEventListener('toggle', () => {
    if (!details.open || loaded) return
    loaded = true
    void readChatFile(attachment).then(file => {
      preview.textContent = file
        ? file.text || (pdf ? uiText('chat-attachment-ui.the-pdf-is-stored-locally-relevant-pages') : uiText('chat-attachment-ui.no-extractable-text'))
        : uiText('chat-attachment-ui.local-attachment-unavailable-upload-it-again')
    })
  })
}
