/** 本机附件解析与 UUID 存储；文档永不作为 HTML 插入宿主，外部资源不加载。 */
import { unzipSync } from 'fflate'
import { MAX_CHAT_FILE_BYTES, normalizeLocalChatFile, type ChatFileInput, type ChatUploadInput, type LocalChatFile } from '@/chat/file-input'
import { normalizeFigureImage } from './reader-figure-tools'
import { uiText } from './ui-preferences'

const memory = new Map<string, ChatFileInput>()
type Storage = { IOUtils: { makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>; writeUTF8(path: string, text: string): Promise<unknown>; readUTF8(path: string): Promise<string>; read(path: string): Promise<Uint8Array>; write(path: string, bytes: Uint8Array): Promise<unknown>; getChildren(path: string): Promise<string[]>; remove(path: string): Promise<void> }; PathUtils: { profileDir: string; join(...parts: string[]): string; filename(path: string): string } }
let cleanup = Promise.resolve()
function storage() {
  const { IOUtils: io, PathUtils: paths } = globalThis as unknown as Storage
  return { io, paths, directory: paths.join(paths.profileDir, 'jadense-chat-files') }
}

/** 只展开 Word 正文条目，在解压前限制声明体积，避免解压无关媒体。 */
export function wordXml(buffer: ArrayBuffer) {
  const files = unzipSync(new Uint8Array(buffer), { filter: entry => {
    if (entry.name !== 'word/document.xml') return false
    if (entry.originalSize > MAX_CHAT_FILE_BYTES) throw new Error(uiText('Word 解压内容过大，请拆分文件。', 'The Word content is too large. Split the file.'))
    return true
  } })
  const bytes = files['word/document.xml']
  if (!bytes) throw new Error(uiText('Word 文档损坏或格式不正确。', 'The Word document is damaged or invalid.'))
  return new TextDecoder().decode(bytes)
}

/** 从本地文件读取；只支持可解释的格式，失败不替换调用者原草稿。 */
export async function readChatUpload(file: File, doc: Document): Promise<ChatUploadInput> {
  if (file.size > MAX_CHAT_FILE_BYTES) throw new Error(uiText('单个文件最大 20 MB，请拆分后上传。', 'Files can be up to 20 MB. Split the file and try again.'))
  const win = doc.defaultView as Window & typeof globalThis
  const read = (mode: 'data' | 'buffer') => new Promise<string | ArrayBuffer>((resolve, reject) => {
    const reader = new win.FileReader()
    reader.onload = () => resolve(reader.result as string | ArrayBuffer)
    reader.onerror = () => reject(new Error(uiText('无法读取文件，请重新选择。', 'Cannot read the file. Select it again.')))
    if (mode === 'data') reader.readAsDataURL(file); else reader.readAsArrayBuffer(file)
  })
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (/^image\/(png|jpeg)$/.test(file.type) || /^(png|jpe?g)$/.test(extension)) return normalizeFigureImage(await read('data') as string, doc, file.name)
  if (extension === 'doc') throw new Error(uiText('请在 Word 中将 .doc 另存为 .docx 后上传。', 'Save the .doc file as .docx in Word and upload it again.'))
  if (!/^(pdf|docx|html?|md|markdown|txt|csv|tsv|json|bib|tex|xml|yaml|yml|ris)$/.test(extension)) throw new Error(uiText('请选择 PDF、Word (.docx)、HTML、Markdown 或常用文本文件。', 'Choose PDF, Word (.docx), HTML, Markdown or a supported text file.'))
  const buffer = await read('buffer') as ArrayBuffer
  let text = '', warning = '', mimeType = file.type || 'text/plain'
  if (extension === 'pdf') {
    mimeType = 'application/pdf'
    return { name: file.name, size: file.size, mimeType, text: '', bytes: new Uint8Array(buffer) }
  } else if (extension === 'docx') {
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const xml = new win.DOMParser().parseFromString(wordXml(buffer), 'application/xml')
    if (xml.querySelector('parsererror')) throw new Error(uiText('无法解析 Word 文档。', 'Cannot parse the Word document.'))
    text = Array.from(xml.getElementsByTagNameNS('*', 'p')).map(p => Array.from(p.getElementsByTagNameNS('*', 't')).map(t => t.textContent).join('')).join('\n')
    warning = uiText('已提取正文文字；不含嵌入图片、批注及页眉页脚。', 'Body text extracted; embedded images, comments, headers and footers are excluded.')
  } else {
    const bytes = new Uint8Array(buffer)
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
    text = new TextDecoder(encoding).decode(buffer)
    if (/^html?$/.test(extension)) {
      mimeType = 'text/html'
      // template 的内容位于惰性文档，解析时也不执行脚本或请求图片/iframe。
      const template = doc.createElementNS('http://www.w3.org/1999/xhtml', 'template') as HTMLTemplateElement
      template.innerHTML = text
      const html = template.content
      html.querySelectorAll('script,style,template,noscript,iframe,object,embed,img,link').forEach(node => node.remove())
      html.querySelectorAll('p,div,br,li,tr,h1,h2,h3,h4,section,article').forEach(node => node.append('\n'))
      text = html.textContent || ''
    }
  }
  if (!text.trim()) warning = uiText('文件没有可提取文字，请检查内容或先执行 OCR。', 'No extractable text. Check the content or run OCR first.')
  return { name: file.name, size: file.size, mimeType, text, ...(warning ? { warning: warning.trim() } : {}) }
}

export async function saveChatFile(file: ChatFileInput) {
  const attachment = normalizeLocalChatFile({ ...file, id: crypto.randomUUID() })!
  const { bytes, ...metadata } = file
  const canonical = { ...attachment, text: metadata.text }
  try {
    await cleanup
    const { io, paths, directory } = storage()
    await io.makeDirectory(directory, { ignoreExisting: true })
    await io.writeUTF8(paths.join(directory, `${attachment.id}.json`), JSON.stringify(canonical))
    if (bytes?.byteLength) await io.write(paths.join(directory, `${attachment.id}.bin`), bytes)
    return { attachment, saved: true }
  } catch { memory.set(attachment.id, { ...canonical, ...(bytes?.byteLength ? { bytes } : {}) }); return { attachment, saved: false } }
}

export async function readChatFile(value: LocalChatFile): Promise<ChatFileInput | null> {
  const attachment = normalizeLocalChatFile(value)
  if (!attachment) return null
  if (memory.has(attachment.id)) return memory.get(attachment.id)!
  try {
    const { io, paths, directory } = storage()
    const row = JSON.parse(await io.readUTF8(paths.join(directory, `${attachment.id}.json`)))
    if (typeof row.text !== 'string') return null
    let bytes: Uint8Array | undefined
    try {
      const value = await io.read(paths.join(directory, `${attachment.id}.bin`))
      if (value.byteLength) bytes = value
    } catch { /* Older text-only records remain searchable. */ }
    return { ...attachment, text: row.text, ...(bytes ? { bytes } : {}) }
  } catch { return null }
}

/** 文件路径仅接受本插件生成的 UUID，保留同一目录中的其他附件。 */
export async function removeChatFile(id: string) {
  if (!normalizeLocalChatFile({ id })) return
  memory.delete(id)
  const { io, paths, directory } = storage()
  await Promise.allSettled([io.remove(paths.join(directory, `${id}.json`)), io.remove(paths.join(directory, `${id}.bin`))])
}

export function pruneChatFiles(attachments: readonly LocalChatFile[]) {
  cleanup = cleanup.then(async () => {
    const retained = new Set(attachments.map(file => file.id))
    for (const id of memory.keys()) if (!retained.has(id)) memory.delete(id)
    try {
      const { io, paths, directory } = storage()
      for (const path of await io.getChildren(directory)) {
        const name = paths.filename(path)
        if (!/\.(?:json|bin)$/u.test(name)) continue
        const id = name.replace(/\.(?:json|bin)$/u, '')
        if (normalizeLocalChatFile({ id }) && !retained.has(id)) await io.remove(paths.join(directory, name))
      }
    } catch { /* 可选清理失败不阻断对话。 */ }
  })
  return cleanup
}
