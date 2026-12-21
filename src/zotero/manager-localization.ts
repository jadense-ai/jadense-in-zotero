/** 工作台静态文案适配：仅处理 XHTML 中明确标记的界面文本，启动后不接触文献或历史。 */
import { getUiLocale } from "@/i18n/locale"
import { isMessageId, uiText } from "@/i18n/messages"

/** 语言为本次 Zotero 启动快照；配置变更不会在重开工作台时提前替换文案。 */
export function localizeManagerStaticContent(document: Document) {
  document.documentElement.lang = getUiLocale()
  localizeStaticContent(document)
}

export function localizeStaticContent(root: ParentNode) {
  for (const node of Array.from(root.querySelectorAll<HTMLElement>("[data-msg]"))) {
    const id = node.dataset.msg
    if (id && isMessageId(id)) node.textContent = uiText(id)
  }
  for (const attribute of ["aria-label", "title", "placeholder", "alt"] as const) {
    for (const node of Array.from(root.querySelectorAll<HTMLElement>(`[data-msg-${attribute}]`))) {
      const id = node.getAttribute(`data-msg-${attribute}`)
      if (id && isMessageId(id)) node.setAttribute(attribute, uiText(id))
    }
  }
}
