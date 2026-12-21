/** 工作台和侧栏的同一输入区模板；只解析静态自有 XHTML，不插入用户内容。 */
import { CHAT_FILE_ACCEPT } from '@/chat/file-input'
import { localizeStaticContent } from './manager-localization'
export const CHAT_COMPOSER_MARKUP = `<div class="jdx-chat-quick-commands" data-chat-quick-commands="true"></div>
                  <div class="jdx-chat-status-panel"><div id="jadense-chat-status" class="jdx-manager-inline-status" role="status"></div></div>
                  <form id="jadense-chat-form" class="jdx-chat-composer">
                    <div class="jdx-chat-compose-field">
                      <div id="jadense-chat-image-preview" class="jdx-chat-image-preview" aria-label="待发送附件" data-msg-aria-label="chat-composer-ui.attachment-ready-to-send" hidden="hidden"></div>
                      <input id="jadense-chat-image-input" type="file" accept="${CHAT_FILE_ACCEPT}" hidden="hidden" aria-label="选择文件" data-msg-aria-label="chat-composer-ui.choose-a-file"/>
                      <textarea id="jadense-chat-input" rows="2" maxlength="20000" aria-label="对话消息" data-msg-aria-label="chat-composer-ui.chat-message" aria-describedby="jadense-chat-compose-hint" placeholder="向攻玉提问…" data-msg-placeholder="chat-composer-ui.ask-jadense"></textarea>
                      <div class="jdx-chat-composer-footer">
                        <div class="jdx-chat-composer-meta">
                          <button id="jadense-chat-attach-image" class="jdx-chat-icon-button" type="button" title="上传文件（PDF、Word、文本或图片，最大 20 MB），也可粘贴或拖入" data-msg-title="chat-composer-ui.upload-a-file-pdf-word-text-or" aria-label="上传文件" data-msg-aria-label="chat-composer-ui.upload-file"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/></svg></button>
                          <div id="jadense-chat-model-select" class="jdx-chat-model-select"></div>
                          <button type="button" class="jdx-chat-evidence-toggle" data-chat-evidence-toggle="true" aria-pressed="false" aria-label="证据溯源" data-msg-aria-label="chat-composer-ui.evidence-tracing"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H5v18h14v-9M9 8h2M9 12h2M9 16h6m0-11 2 2 4-4"/></svg><span data-msg="chat-composer-ui.evidence">证据溯源</span></button>
                        </div>
                        <div class="jdx-chat-composer-actions">
                          <button id="jadense-chat-stop" class="jdx-chat-icon-button" type="button" hidden="hidden" title="停止" data-msg-title="ui.stop" aria-label="停止" data-msg-aria-label="ui.stop"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg></button>
                          <button id="jadense-chat-send" class="jdx-manager-primary jdx-chat-icon-button" type="submit" title="发送" data-msg-title="chat-composer-ui.send" aria-label="发送" data-msg-aria-label="chat-composer-ui.send"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button>
                        </div>
                      </div>
                    </div>
                  </form>
                  <small id="jadense-chat-compose-hint" data-msg="chat-composer-ui.ctrl-enter-to-send-enter-for-a">Ctrl / ⌘ + Enter 发送 · Enter 换行</small>`
export function mountChatComposer(root: HTMLElement, prefix = 'jadense') {
  const doc = root.ownerDocument
  const parser = new (doc.defaultView as Window & typeof globalThis).DOMParser()
  const parsed = parser.parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml">${CHAT_COMPOSER_MARKUP.replaceAll('jadense-chat-', `${prefix}-chat-`)}</div>`, 'application/xhtml+xml')
  root.replaceChildren(...Array.from(parsed.documentElement.childNodes).map(node => doc.importNode(node, true)))
  localizeStaticContent(root)
}
