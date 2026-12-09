import type { Finding, FindingCode, LookupStage, LookupState, ManagedField, MatchEvidence, ProviderID } from '../../item-management/model'
import { uiText } from '../ui-preferences'
import type { ItemWriteResult, ReceiptChange, WriteReason } from './receipts'

type Translation = readonly [zh: string, en: string]

const fields: Record<Finding['field'] | ReceiptChange['field'], Translation> = {
  DOI: ['DOI', 'DOI'],
  language: ['语言', 'Language'],
  date: ['日期', 'Date'],
  publicationTitle: ['刊名', 'Publication'],
  proceedingsTitle: ['会议名称', 'Proceedings'],
  volume: ['卷', 'Volume'],
  issue: ['期', 'Issue'],
  pages: ['页码', 'Pages'],
  title: ['题名', 'Title'],
  authors: ['作者', 'Authors'],
  extra: ['其他', 'Extra'],
  citationKey: ['引文键', 'Citation key'],
}
const reasons: Record<FindingCode, Translation> = {
  'missing-title': ['缺少题名', 'Title missing'],
  'missing-author': ['缺少作者', 'Author missing'],
  'missing-field': ['字段未填写', 'Field empty'],
  'doi-format': ['可清理 DOI 前缀或转义', 'DOI prefix or escaping can be cleaned up'],
  'doi-short': ['可联网解析短 DOI', 'Short DOI can be resolved online'],
  'doi-suspicious': ['DOI 格式可疑，请核对', 'Check the DOI format'],
  'extra-doi': ['“其他”字段包含 DOI 线索', 'Extra contains a DOI clue'],
  'extra-doi-conflict': ['“其他”字段里的 DOI 不一致，请核对', 'Review conflicting DOI values in Extra'],
  'language-format': ['可规范语言代码', 'Language tag can be normalized'],
  'language-unrecognized': ['请核对语言代码', 'Check the language tag'],
  'proposal-conflict': ['建议值冲突，请选择一个', 'Choose one of the conflicting values'],
}
const evidence: Record<MatchEvidence, Translation> = {
  doi: ['DOI', 'DOI'], title: ['题名', 'Title'], author: ['作者', 'Author'], year: ['年份', 'Year'],
  type: ['文献类型或版本', 'Item type or version'], publication: ['出版来源', 'Publication'],
  'extra-doi': ['“其他”字段中的 DOI', 'DOI in Extra'], 'source-disagreement': ['来源间书目信息', 'Metadata across sources'],
  'multiple-candidates': ['存在多个候选', 'Multiple candidates'],
}
const stages: Record<LookupStage, Translation> = {
  resolution: ['DOI 解析', 'DOI resolution'], record: ['单条记录', 'Record lookup'],
  bibliographic: ['书目检索', 'Bibliographic search'], agency: ['注册机构', 'Registration agency'],
}
const states: Record<LookupState, Translation> = {
  resolved: ['可解析', 'Resolved'], found: ['有记录', 'Record found'],
  'not-found': ['此来源未收录', 'Not found at this source'], unverified: ['尚未核实', 'Unverified'],
  'rate-limited': ['请求受限，可重试', 'Rate limited, retry available'], timeout: ['请求超时，可重试', 'Timed out, retry available'],
  unavailable: ['服务暂不可用，可重试', 'Service unavailable, retry available'], 'invalid-response': ['响应格式不符，可重试', 'Unexpected response, retry available'],
}
const results: Record<ItemWriteResult['status'], Translation> = {
  pending: ['写入结果待核对', 'Write outcome needs review'],
  applied: ['已应用', 'Applied'], unchanged: ['无变更', 'No changes'], skipped: ['已跳过', 'Skipped'],
  failed: ['失败', 'Failed'], review: ['写入结果待核对', 'Write outcome needs review'], reviewed: ['已核对结果', 'Outcome reviewed'],
  cancelled: ['已取消', 'Cancelled'], repreview: ['待重新预览', 'Generate a new preview'],
}
const writeReasons: Record<WriteReason, Translation> = {
  missing: ['条目已删除或找不到', 'The item was removed or could not be found'],
  'read-only': ['当前文库或条目只读', 'The library or item is read-only'],
  'type-changed': ['条目类型已变化', 'The item type changed'],
  'field-changed': ['目标字段已变化', 'A target field changed'],
  'context-changed': ['用于匹配的书目信息已变化', 'Bibliographic information used for matching changed'],
  'unsupported-field': ['条目类型不支持此字段', 'The item type does not support this field'],
  'unsaved-edits': ['请先保存 Zotero 中的编辑', 'Save the changes in Zotero first'],
  'save-failed': ['Zotero 未能保存条目', 'Zotero could not save the item'],
  'sync-limit': ['字段超过 Zotero 同步上限（65,535 UTF-8 字节），请缩短后重试', 'A field exceeds Zotero’s sync limit (65,535 UTF-8 bytes). Shorten it and retry'],
  'storage-unavailable': ['无法保存批次回执', 'The batch receipt could not be saved'],
  unconfirmed: ['请打开条目核对当前值', 'Open the item to review its current values'],
  cancelled: ['已停止处理剩余条目', 'The remaining items were cancelled'],
  'citation-key-owner': ['当前引文键由其他插件管理或不可写', 'Citation keys are managed by another plugin or cannot be written'],
  'citation-key-used': ['这个引文键已被同库的另一条文献使用', 'Another item in the library is already using this citation key'],
}
const types: Record<string, Translation> = {
  journalArticle: ['期刊论文', 'Journal article'], conferencePaper: ['会议论文', 'Conference paper'],
  preprint: ['预印本', 'Preprint'], report: ['报告', 'Report'], book: ['图书', 'Book'],
  bookSection: ['图书章节', 'Book chapter'], thesis: ['学位论文', 'Thesis'],
  dataset: ['数据集', 'Dataset'], webpage: ['网页', 'Web page'],
}

export const selectFilters = () => [
  { value: 'all', label: uiText('全部', 'All items') },
  { value: 'changes', label: uiText('有建议', 'With suggestions') },
  { value: 'review', label: uiText('需选择', 'Needs review') },
  { value: 'failed', label: uiText('失败或跳过', 'Failed or skipped') },
]
export const fieldText = (field: Finding['field'] | ReceiptChange['field']) => uiText(...fields[field])
export const findingText = ({ id, field }: Finding) => id === 'missing-field' || id === 'proposal-conflict'
  ? `${fieldText(field)} · ${uiText(...reasons[id])}` : uiText(...reasons[id])
export const stageText = (stage: LookupStage) => uiText(...stages[stage])
export const lookupText = (state: LookupState, stage: LookupStage) => state === 'not-found' && stage === 'resolution'
  ? uiText('解析服务未找到此 DOI', 'Resolution service could not find this DOI') : uiText(...states[state])
export const lookupFailed = (value: LookupState) => ['rate-limited', 'timeout', 'unavailable', 'invalid-response'].includes(value)
export const evidenceText = (value: MatchEvidence) => uiText(...evidence[value])
export const resultText = (status: ItemWriteResult['status']) => uiText(...results[status])
export const writeReasonText = (reason: WriteReason) => uiText(...writeReasons[reason])
export const providerText = (value: ProviderID) => ({ doi: 'DOI Foundation', crossref: 'Crossref', datacite: 'DataCite', doaj: 'DOAJ', zotero: uiText('Zotero 搜索转换器', 'Zotero search translator') })[value]
export const typeText = (value: string) => types[value] ? uiText(...types[value]) : value
export const precisionText = (value: 'year' | 'month' | 'day') => ({ year: uiText('精确到年', 'Year precision'), month: uiText('精确到月', 'Month precision'), day: uiText('精确到日', 'Day precision') })[value]
export const rawText = (value: string) => value || uiText('（空）', '(Empty)')

export function changeSource(value: string) {
  return value.split('+').map(source => {
    if (source === 'citation-key-v1') return uiText('引文键规则 v1', 'Citation key rule v1')
    if (source in reasons) return uiText('本地检查', 'Local check')
    if (['doi', 'crossref', 'datacite', 'zotero', 'doaj'].includes(source)) return providerText(source as ProviderID)
    return uiText('候选数据', 'Candidate metadata')
  }).join(' + ')
}

export function changeFieldText(field: ManagedField, before: string) {
  return before ? uiText(`覆盖${fieldText(field)}`, `Replace ${fieldText(field)}`) : fieldText(field)
}
