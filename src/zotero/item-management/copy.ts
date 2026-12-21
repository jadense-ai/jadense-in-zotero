import type { MessageId } from '@/i18n/messages'
import type { Finding, FindingCode, LookupStage, LookupState, ManagedField, MatchEvidence, ProviderID } from '../../item-management/model'
import { uiText } from '../ui-preferences'
import type { ItemWriteResult, ReceiptChange, WriteReason } from './receipts'

const fields: Record<Finding['field'] | ReceiptChange['field'], MessageId> = {
  DOI: 'items.fields.DOI',
  language: 'items.fields.language',
  date: 'items.fields.date',
  publicationTitle: 'items.fields.publicationTitle',
  proceedingsTitle: 'items.fields.proceedingsTitle',
  volume: 'items.fields.volume',
  issue: 'items.fields.issue',
  pages: 'chat-timeline-ui.pages',
  title: 'lineage.title',
  authors: 'current-paper.authors',
  extra: 'items.fields.extra',
  citationKey: 'item-management.citation-key',
}
const reasons: Record<FindingCode, MessageId> = {
  'missing-title': 'items.reasons.missing-title',
  'missing-author': 'items.reasons.missing-author',
  'missing-field': 'items.reasons.missing-field',
  'doi-format': 'items.reasons.doi-format',
  'doi-short': 'items.reasons.doi-short',
  'doi-suspicious': 'items.reasons.doi-suspicious',
  'extra-doi': 'items.reasons.extra-doi',
  'extra-doi-conflict': 'items.reasons.extra-doi-conflict',
  'language-format': 'items.reasons.language-format',
  'language-unrecognized': 'items.reasons.language-unrecognized',
  'proposal-conflict': 'items.reasons.proposal-conflict',
}
const evidence: Record<MatchEvidence, MessageId> = {
  doi: 'items.fields.DOI', title: 'lineage.title', author: 'items.evidence.author', year: 'lineage.year',
  type: 'items.evidence.type', publication: 'items.evidence.publication',
  'extra-doi': 'items.evidence.extra-doi', 'source-disagreement': 'items.evidence.source-disagreement',
  'multiple-candidates': 'items.evidence.multiple-candidates',
}
const stages: Record<LookupStage, MessageId> = {
  resolution: 'items.stages.resolution', record: 'items.stages.record',
  bibliographic: 'items.stages.bibliographic', agency: 'items.stages.agency',
}
const states: Record<LookupState, MessageId> = {
  resolved: 'items.states.resolved', found: 'items.states.found',
  'not-found': 'items.states.not-found', unverified: 'items.states.unverified',
  'rate-limited': 'items.states.rate-limited', timeout: 'items.states.timeout',
  unavailable: 'items.states.unavailable', 'invalid-response': 'items.states.invalid-response',
}
const results: Record<ItemWriteResult['status'], MessageId> = {
  pending: 'items.results.pending',
  applied: 'classification-ui.applied', unchanged: 'items.results.unchanged', skipped: 'sync-workspace.skipped',
  failed: 'document-results.failed', review: 'items.results.pending', reviewed: 'items.results.reviewed',
  cancelled: 'pdf-translation-settings.cancelled', repreview: 'items.results.repreview',
}
const writeReasons: Record<WriteReason, MessageId> = {
  missing: 'items.writeReasons.missing',
  'read-only': 'items.writeReasons.read-only',
  'type-changed': 'items.writeReasons.type-changed',
  'field-changed': 'items.writeReasons.field-changed',
  'context-changed': 'items.writeReasons.context-changed',
  'unsupported-field': 'items.writeReasons.unsupported-field',
  'unsaved-edits': 'items.writeReasons.unsaved-edits',
  'save-failed': 'items.writeReasons.save-failed',
  'sync-limit': 'items.writeReasons.sync-limit',
  'storage-unavailable': 'items.writeReasons.storage-unavailable',
  unconfirmed: 'items.writeReasons.unconfirmed',
  cancelled: 'items.writeReasons.cancelled',
  'citation-key-owner': 'items.writeReasons.citation-key-owner',
  'citation-key-used': 'items.writeReasons.citation-key-used',
}
const types: Record<string, MessageId> = {
  journalArticle: 'items.types.journalArticle', conferencePaper: 'items.types.conferencePaper',
  preprint: 'items.types.preprint', report: 'items.types.report', book: 'items.types.book',
  bookSection: 'items.types.bookSection', thesis: 'items.types.thesis',
  dataset: 'items.types.dataset', webpage: 'items.types.webpage',
}

export const selectFilters = () => [
  { value: 'all', label: uiText('copy.all-items') },
  { value: 'changes', label: uiText('copy.with-suggestions') },
  { value: 'review', label: uiText('item-management.needs-review') },
  { value: 'failed', label: uiText('copy.failed-or-skipped') },
]
export const fieldText = (field: Finding['field'] | ReceiptChange['field']) => uiText(fields[field])
export const findingText = ({ id, field }: Finding) => id === 'missing-field' || id === 'proposal-conflict'
  ? `${fieldText(field)} · ${uiText(reasons[id])}` : uiText(reasons[id])
export const stageText = (stage: LookupStage) => uiText(stages[stage])
export const lookupText = (state: LookupState, stage: LookupStage) => state === 'not-found' && stage === 'resolution'
  ? uiText('copy.resolution-service-could-not-find-this-doi') : uiText(states[state])
export const lookupFailed = (value: LookupState) => ['rate-limited', 'timeout', 'unavailable', 'invalid-response'].includes(value)
export const evidenceText = (value: MatchEvidence) => uiText(evidence[value])
export const resultText = (status: ItemWriteResult['status']) => uiText(results[status])
export const writeReasonText = (reason: WriteReason) => uiText(writeReasons[reason])
export const providerText = (value: ProviderID) => ({ doi: 'DOI Foundation', crossref: 'Crossref', datacite: 'DataCite', doaj: 'DOAJ', zotero: uiText('copy.zotero-search-translator') })[value]
export const typeText = (value: string) => types[value] ? uiText(types[value]) : value
export const precisionText = (value: 'year' | 'month' | 'day') => ({ year: uiText('copy.year-precision'), month: uiText('copy.month-precision'), day: uiText('copy.day-precision') })[value]
export const rawText = (value: string) => value || uiText('copy.empty')

export function changeSource(value: string) {
  return value.split('+').map(source => {
    if (source === 'citation-key-v1') return uiText('copy.citation-key-rule-v1')
    if (source in reasons) return uiText('copy.local-check')
    if (['doi', 'crossref', 'datacite', 'zotero', 'doaj'].includes(source)) return providerText(source as ProviderID)
    return uiText('copy.candidate-metadata')
  }).join(' + ')
}

export function changeFieldText(field: ManagedField, before: string) {
  return before ? uiText('copy.replace', { value: fieldText(field) }) : fieldText(field)
}
