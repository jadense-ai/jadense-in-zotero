/** 通用雷达的自备 Jev：固定 TypeSafe 端点、最小文献字段和持久化派发围栏。 */
import type { ZoteroLike } from '@/zotero/runtime'
import { readTypesafeKey, TYPESAFE_ENDPOINT } from '@/zotero/classification'
import { requestHash } from '@/chat/temporary-request-store'
import { paperIdentity } from './papers'
import { decisionQuestions, decisionPolicyVersion, jevScore } from './evaluation'
import { normalizeScore, type Judgment, type Paper, type Profile } from './model'
import type { TrackingStore } from './store'
import { uiText as t } from '@/zotero/ui-preferences'

export class SelfJevError extends Error {
  constructor(readonly status: number | null, message: string) { super(message) }
}

export async function prepareSelfJev(host: ZoteroLike, store: TrackingStore, fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) {
  const token = readTypesafeKey(host)
  if (!token) throw new SelfJevError(null, t('请先在功能配置中设置自备 Jev 密钥。', 'Set up your own Jev key in Feature settings.'))
  const account = await requestHash(token)
  return {
    account: `typesafe:${account}`,
    async judge(paper: Paper, profile: Profile, signal: AbortSignal): Promise<Judgment> {
      signal.throwIfAborted()
      const state = { title: paper.title, abstract: paper.abstract, interests: profile.keywords }
      const previousIdentity = await requestHash(JSON.stringify(['tracking-self-jev-v1',account,paperIdentity(paper),paper.version,state,...(profile.searchMode === 'all' ? ['all'] : [])]))
      const identity = await requestHash(JSON.stringify(['tracking-self-jev-v2',decisionPolicyVersion,account,paperIdentity(paper),paper.version,state,...(profile.searchMode === 'all' ? ['all'] : [])]))
      try {
        // 更新提示可重评已完成结果，但不能借策略版本绕开旧的未确认派发。
        const previous = JSON.parse(store.state.cache[previousIdentity] ?? 'null')
        if (previous?.status === 'pending') throw new SelfJevError(null, t('Jev 上次请求结果未确认，请核对服务商记录。', 'Previous Jev result is unconfirmed. Check the provider.'))
        const saved = JSON.parse(store.state.cache[identity] ?? 'null')
        if (saved?.status === 'pending') throw new SelfJevError(null, t('Jev 上次请求结果未确认，请核对服务商记录。', 'Previous Jev result is unconfirmed. Check the provider.'))
        if (typeof saved?.accepted === 'boolean') return { accepted: saved.accepted, score: saved.accepted ? normalizeScore(saved.score) : undefined }
      } catch (error) { if (error instanceof SelfJevError) throw error }
      store.state.cache[identity] = JSON.stringify({ status: 'pending' })
      if (!await store.save()) { delete store.state.cache[identity]; throw new SelfJevError(null, t('无法保存 Jev 请求状态，已取消派发。', 'Could not save Jev request state; dispatch canceled.')) }
      const controller = new AbortController(), abort = () => controller.abort()
      signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
      const timer = setTimeout(abort,30_000)
      try {
        const response = await fetcher(TYPESAFE_ENDPOINT, { method:'POST', credentials:'omit', redirect:'error', signal:controller.signal,
          headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({model:'jev-latest',state,questions:decisionQuestions(profile.searchMode)}) })
        if (!response.ok) {
          if ([400,401,402,403,422,429].includes(response.status)) { delete store.state.cache[identity]; await store.save() }
          throw new SelfJevError(response.status,t(`TypeSafe 请求未完成（${response.status}）`, `TypeSafe request incomplete (${response.status})`))
        }
        const payload = await response.json() as { answers?: { relevance?: { choice?: unknown }; relevanceScore?: { score?: unknown } } }
        const choice = payload?.answers?.relevance?.choice
        if (choice !== 'accepted' && choice !== 'rejected') throw new SelfJevError(null,t('Jev 未返回有效判断。', 'Jev returned no valid decision.'))
        const result: Judgment = { accepted: choice === 'accepted', score: choice === 'accepted' ? jevScore(payload.answers?.relevanceScore?.score) : undefined }
        store.state.cache[identity] = JSON.stringify(result);await store.save();return result
      } catch (error) {
        if (error instanceof SelfJevError) throw error
        throw new SelfJevError(null,signal.aborted ? t('已停止 Jev 审查。', 'Jev screening stopped.') : t('TypeSafe 请求失败或结果未确认。', 'TypeSafe request failed or its result is unconfirmed.'))
      } finally {clearTimeout(timer);signal.removeEventListener('abort',abort)}
    },
  }
}
