/** 独立 chrome 页面绑定原窗口回调，卸载时取消监听和仍在等待的搜索。 */
import { localizeManagerStaticContent } from './manager-localization'
import { initializeUiLocale, observeTheme } from './ui-preferences'
import { mountChatHistory } from './chat-history-ui'
import type { ChatHistoryWindow } from './chat-history-window'

const page = window as ChatHistoryWindow
function initialize() {
  const context = page.JadenseChatHistory ?? page.arguments?.[0]
  if (!context) return
  // 加载 chrome 文档会替换 openDialog 最先返回的内层窗口；新旧宿主从这里复用已经就绪的页面。
  context.host.__jadenseChatHistoryWindow = page
  initializeUiLocale(context.host)
  localizeManagerStaticContent(document)
  const stopTheme = observeTheme(context.host, document.documentElement)
  const view = mountChatHistory(document, context)
  page.receiveChatHistory = view.receive
  page.addEventListener('unload', () => {
    page.receiveChatHistory = undefined
    if (context.host.__jadenseChatHistoryWindow === page) delete context.host.__jadenseChatHistoryWindow
    view.dispose()
    stopTheme()
  }, { once: true })
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true })
else initialize()
