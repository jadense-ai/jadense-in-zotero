/** 订阅模型本地执行日志：不随令牌刷新失效，不确定结果禁止自动重派。 */
import { traceRequest } from "@/zotero/diagnostics"
import { uiText } from "@/zotero/ui-preferences"
import { ByokResponseError } from "./byok-chat"
import { executionResult, reportProgress, RequestExecutionError, requestIssue } from "./request-feedback"
import {
  SubscriptionChatClient,
  type SubscriptionAuthResolver,
  type SubscriptionChatConfig,
  type SubscriptionSendInput,
} from "./subscription-chat"
import { requestHash, TemporaryRequestStore, type LocalTemporaryRequest } from "./temporary-request-store"

export class ReliableSubscriptionChatClient extends SubscriptionChatClient {
  constructor(
    private options: {
      config: SubscriptionChatConfig
      resolveAuth: SubscriptionAuthResolver
      accountScope?: string
      fetchImpl?: typeof fetch
    },
    private store = new TemporaryRequestStore(),
  ) {
    super(options)
  }

  async send(input: SubscriptionSendInput): Promise<string> {
    return traceRequest(
      input,
      {
        provider: "subscription",
        subscriptionProvider: this.options.config.provider,
        protocol: "openai-codex-responses",
        model: this.options.config.model,
      },
      (value) => this.sendReliable(value),
    )
  }

  private async sendReliable(input: SubscriptionSendInput): Promise<string> {
    if (input.acceptTruncated) return super.send(input)
    const account = await requestHash(`jadense-profile-subscription-executions:${this.options.config.provider}:${this.options.accountScope || "default"}`)
    const semanticConfig = {
      provider: this.options.config.provider,
      model: this.options.config.model,
      ...(this.options.config.thinkingEffort ? { thinkingEffort: this.options.config.thinkingEffort } : {}),
    }
    const content = {
      conversation: input.conversationId,
      messages: input.messages.map(({ role, text }) => ({ role, text })),
      sources: input.sources,
      images: input.images,
      ...(input.responseFormat ? { responseFormat: input.responseFormat } : {}),
    }
    const budgetedContent = { ...content, ...(input.maxOutputTokens ? { maxOutputTokens: input.maxOutputTokens } : {}) }
    const fingerprint = await requestHash(JSON.stringify({ config: semanticConfig, ...budgetedContent }))
    const rows = await this.store.list({ account, conversation: input.conversationId })
    const completed = input.reuseCompletedOperation && input.operationId
      ? rows.find((row) => row.account === account && row.body.operationId === input.operationId && row.status === "completed" && row.fingerprint === fingerprint)
      : undefined
    if (completed) {
      reportProgress(input.onProgress, { stage: "receiving", receivedCharacters: completed.text?.length ?? 0 })
      return completed.text ?? ""
    }
    const terminal = input.reuseCompletedOperation && input.operationId
      ? rows.find((row) => row.account === account && row.body.operationId === input.operationId && row.status === "failed" && row.resultState && row.issue?.status !== 429 && row.fingerprint === fingerprint)
      : undefined
    if (terminal) {
      throw new RequestExecutionError(terminal.error ?? "Previously confirmed output retained", terminal.resultState!, terminal.text ?? "", terminal.issue)
    }
    let previous = rows.find((row) => row.account === account && input.operationId && row.body.operationId === input.operationId && row.status === "pending")
      ?? rows.find((row) => row.account === account && row.body.clientRequestId === input.clientRequestId)
    if (previous && previous.fingerprint !== fingerprint) {
      throw new Error("Subscription request identity belongs to different input")
    }
    if (previous?.status === "completed") {
      input.onTextDelta?.(previous.text ?? "", previous.text ?? "")
      return previous.text ?? ""
    }
    let replacement: string | undefined
    let predecessor: unknown
    if (previous && (previous.status === "failed" && previous.issue?.status === 429 || previous.status === "pending" && input.allowUnconfirmedRetry)) {
      replacement = crypto.randomUUID()
      predecessor = previous.body.clientRequestId
      previous.status = "failed"
      previous.body.supersededBy = replacement
      await this.store.save(previous)
      previous = undefined
    }
    if (previous) {
      throw new RequestExecutionError(
        previous.error ?? uiText("订阅模型上次执行结果未确认。已有内容保留，不会自动重发。", "The previous subscription execution is unconfirmed. Existing text is retained and will not be resent automatically."),
        previous.resultState ?? "unknown",
        previous.text ?? "",
        previous.issue ?? { code: "SUBSCRIPTION_EXECUTION_UNCONFIRMED" },
      )
    }
    const prior = input.operationId
      ? rows.find((row) => row.account === account && row.body.operationId === (input.previousOperationId ?? input.operationId) && row.status !== "pending")
      : undefined
    const row: LocalTemporaryRequest = {
      id: crypto.randomUUID(),
      account,
      fingerprint,
      createdAt: new Date().toISOString(),
      status: "pending",
      body: {
        clientRequestId: replacement ?? input.clientRequestId,
        temporaryConversationId: input.conversationId,
        taskId: input.taskId,
        operationId: input.operationId,
        previousRequestId: predecessor ?? input.previousRequestId ?? prior?.body.clientRequestId,
        subscription: true,
      },
    }
    await this.store.save(row)

    let result: string
    let lastSaved = 0
    const saveReceipt = async () => {
      try {
        await this.store.save(row)
      } catch {
        input.diagnostic?.event("result_persistence_pending", { code: "LOCAL_REQUEST_PERSISTENCE_FAILED" })
        reportProgress(input.onProgress, { stage: "saving", receivedCharacters: row.text?.length ?? 0 })
      }
    }
    try {
      result = await super.send({
        ...input,
        requireComplete: true,
        onTextDelta: (delta, text) => {
          input.onTextDelta?.(delta, text)
          if (Date.now() - lastSaved >= 1000) {
            lastSaved = Date.now()
            row.text = text
            void saveReceipt()
          }
        },
      })
    } catch (error) {
      const execution = executionResult(error)
      if (execution.text.length >= (row.text?.length ?? 0)) row.text = execution.text
      row.issue = requestIssue(error)
      if (execution.state === "partial" || execution.state === "failed") {
        row.status = "failed"
        row.resultState = execution.state
      }
      if (error instanceof ByokResponseError && [400, 401, 402, 403, 422, 429].includes(error.status)) {
        row.status = "failed"
        row.error = error.message
      }
      if (execution.state === "unknown" && row.status === "pending") {
        row.issue = { ...row.issue, causeCode: row.issue?.code, code: "SUBSCRIPTION_EXECUTION_UNCONFIRMED" }
      }
      await saveReceipt()
      if (execution.state === "unknown" && row.status === "pending" && input.clientFeature === "translation" && !input.signal?.aborted) {
        throw new RequestExecutionError(
          uiText("订阅模型执行结果未确认；可稍后手动重试未完成段落。", "Subscription execution is unconfirmed. Retry missing passages manually if needed."),
          "unknown",
          row.text ?? "",
          row.issue,
        )
      }
      throw error
    }
    row.status = "completed"
    row.text = result
    await saveReceipt()
    return result
  }
}
