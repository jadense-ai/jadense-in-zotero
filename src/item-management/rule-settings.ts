import { managedFields, type ManagedField } from './model'

export const requiredFields = ['title', 'authors', ...managedFields] as const
export type RequiredField = typeof requiredFields[number]
export type ItemRule = { required: RequiredField[]; doi: boolean; language: boolean }
export type RuleSettings = Partial<Record<string, ItemRule>>

const doiTypes = new Set(['journalArticle', 'conferencePaper', 'preprint', 'report'])
const creatorsOptional = new Set(['computerProgram', 'manuscript', 'document', 'webpage', 'attachment'])

export function defaultItemRule(type: string): ItemRule {
  const required: RequiredField[] = ['title', 'date', 'language']
  if (!creatorsOptional.has(type)) required.push('authors')
  if (type === 'journalArticle') required.push('publicationTitle')
  if (type === 'conferencePaper') required.push('proceedingsTitle')
  if (doiTypes.has(type)) required.push('DOI')
  return { required, doi: true, language: true }
}

export function normalizeRuleSettings(input: unknown): RuleSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const entries: Array<[string, ItemRule]> = []
  for (const [type, value] of Object.entries(input)) {
    if (!/^[a-z][A-Za-z]{0,50}$/u.test(type) || !value || typeof value !== 'object') continue
    const { required, doi, language } = value as Partial<ItemRule>
    if (!Array.isArray(required) || typeof doi !== 'boolean' || typeof language !== 'boolean') continue
    entries.push([type, { required: requiredFields.filter(field => required.includes(field)), doi, language }])
  }
  return Object.fromEntries(entries)
}

export function nativeRequiredFields(type: string, supports: (field: ManagedField) => boolean): RequiredField[] {
  if (!type) return []
  return requiredFields.filter(field => field === 'title' || field === 'authors' || supports(field))
}
