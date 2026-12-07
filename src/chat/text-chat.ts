/** 与供应商协议无关的本地文本对话投影。 */
import type { RequestDiagnostic } from "@/zotero/diagnostics"
import { buildSourceContext, type ChatSource } from "./research-context"
import type { ChatImageInput } from "./image-input"
import type { RequestProgressListener } from "./request-feedback"
import type { ChatResponseFormat } from "./response-format"

export type { ChatImageInput } from "./image-input"

export type TextChatMessage = {
  id: string
  role: "user" | "assistant"
  text: string
}

export type TextChatSendInput = {
  /** 本次内部预算，只能缩小模型上限；不构成第二个用户设置。 */
  maxOutputTokens?: number
  responseFormat?: ChatResponseFormat
  clientOperation?: "full_translation" | "selection_translation" | "reference_identification"
  chunkIndex?: number
  chunkTotal?: number
  diagnostic?: RequestDiagnostic
  taskId?: string
  operationId?: string
  clientFeature?: "chat" | "translation" | "analysis" | "figure"
  clientRequestId: string
  conversationId: string
  messages: TextChatMessage[]
  onProgress?: RequestProgressListener
  onTextDelta?: (delta: string, accumulatedText: string) => void
  signal?: AbortSignal
  sources?: readonly ChatSource[]
  images?: readonly ChatImageInput[]
  requireComplete?: boolean
}

/** 本地来源只包装当前用户消息，不写入持久历史。 */
export function localChatMessages(messages: TextChatMessage[], sources: readonly ChatSource[] = []) {
  const context = buildSourceContext(sources)
  const lastUser = messages.map((message) => message.role).lastIndexOf("user")
  return messages.map((message, index) => ({
    role: message.role,
    content: index === lastUser && context ? `${message.text}\n\n${context}` : message.text,
  }))
}
