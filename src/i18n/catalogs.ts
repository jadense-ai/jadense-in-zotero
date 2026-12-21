import en from '../../locale/en-US/ui.json'
import zh from '../../locale/zh-CN/ui.json'
import traditional from '../../locale/zh-TW/ui.json'
import ja from '../../locale/ja-JP/ui.json'
import ko from '../../locale/ko-KR/ui.json'
import type { UiLocale } from './locale'

export type MessageId = keyof typeof en
export const catalogs = {
  'zh-CN': zh, 'en-US': en, 'zh-TW': traditional, 'ja-JP': ja, 'ko-KR': ko,
} satisfies Record<UiLocale, Record<MessageId, string>>
