import type { ZoteroLike } from '../runtime'
import { uiText } from '../ui-preferences'
import { containsControl, ItemExportError, type ItemExportFiles } from './exports-files'

type NativeTranslator = {
  translatorID: string
  label: string
  target: string | null
  displayOptions?: Record<string, unknown>
  configOptions?: { noteTranslator?: boolean }
}
type NativeExport = {
  getTranslators(): Promise<NativeTranslator[]>
  setItems(items: unknown[]): void
  setTranslator(value: NativeTranslator): boolean | undefined
  setDisplayOptions(options: Record<string, unknown>): void
  translate(): Promise<unknown>
  string?: string
}
type ExportHost = ZoteroLike & {
  Translate?: { Export?: new () => NativeExport }
  Translators?: {
    get(id: string): unknown
    getCodeForTranslator(translator: NativeTranslator): Promise<string>
    getSavePath(metadata: TranslatorMetadata): string
    reinit(): Promise<void>
  }
}

export type ExportTranslator = { id: string; label: string; extension: string }
type TranslatorMetadata = NativeTranslator & {
  translatorType: 2 | 3
  creator: string
  minVersion: string
  maxVersion: string
  priority: number
  inRepository: boolean
  browserSupport: string
  lastUpdated: string
}
export type ConverterReview = { label: string; creator: string; id: string }
type ReviewedConverter = { metadata: TranslatorMetadata; text: string }
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const extensionPattern = /^[\da-z][\da-z_-]{0,15}$/i

function describe(translator: NativeTranslator): ExportTranslator {
  const target = translator.target ?? ''
  return { id: translator.translatorID, label: translator.label, extension: extensionPattern.test(target) ? target : '' }
}

/** JSON metadata is followed by source, with braces and escaped quotes allowed in metadata strings. */
function metadataEnd(text: string) {
  if (!text.startsWith('{')) throw new ItemExportError('install-invalid')
  let depth = 0, quoted = false, escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (escaped) { escaped = false; continue }
    if (quoted && char === '\\') { escaped = true; continue }
    if (char === '"') { quoted = !quoted; continue }
    if (quoted) continue
    if (char === '{') depth++
    if (char === '}' && --depth === 0) return index + 1
  }
  throw new ItemExportError('install-invalid')
}

function parseConverter(source: string): ReviewedConverter {
  const text = source.trimStart()
  const end = metadataEnd(text)
  let metadata: TranslatorMetadata
  try { metadata = JSON.parse(text.slice(0, end)) as TranslatorMetadata }
  catch { throw new ItemExportError('install-invalid') }
  if (!metadata || typeof metadata !== 'object' || (metadata.translatorType !== 2 && metadata.translatorType !== 3) ||
      typeof metadata.translatorID !== 'string' || !uuid.test(metadata.translatorID) ||
      typeof metadata.label !== 'string' || !metadata.label.trim() || metadata.label.length > 160 ||
      containsControl(metadata.label) || /[\u202a-\u202e\u2066-\u2069]/u.test(metadata.label) ||
      typeof metadata.creator !== 'string' || !metadata.creator.trim() || metadata.creator.length > 160 ||
      typeof metadata.target !== 'string' || !extensionPattern.test(metadata.target) ||
      typeof metadata.minVersion !== 'string' || !metadata.minVersion || typeof metadata.maxVersion !== 'string' ||
      !Number.isFinite(metadata.priority) || typeof metadata.browserSupport !== 'string' || !metadata.browserSupport.includes('g') ||
      typeof metadata.lastUpdated !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(metadata.lastUpdated) ||
      metadata.configOptions?.noteTranslator || !/\bfunction\s+doExport\s*\(/.test(text.slice(end))) {
    throw new ItemExportError('install-invalid')
  }
  // Local imports cannot be replaced as part of the native translator repository update.
  return { metadata, text: JSON.stringify({ ...metadata, inRepository: false }, null, '\t') + '\n\n' + text.slice(end).trimStart() }
}

export class ItemExportTranslators {
  private readonly host: ExportHost
  private readonly reviewed = new WeakMap<ConverterReview, ReviewedConverter>()

  constructor(zotero: ZoteroLike, private readonly files: ItemExportFiles) { this.host = zotero }

  private translation() {
    const Export = this.host.Translate?.Export
    if (!Export) throw new ItemExportError('platform')
    return new Export()
  }

  private async options(translation = this.translation()) {
    return (await translation.getTranslators()).filter(value => value?.translatorID && value.label && !value.configOptions?.noteTranslator)
  }

  async list() {
    return (await this.options()).map(describe).sort((left, right) => left.label.localeCompare(right.label))
  }

  private async translator(id: string, translation?: NativeExport) {
    const current = (await this.options(translation)).find(value => value.translatorID === id)
    if (!current) throw new ItemExportError('translator')
    return current
  }

  private async digest(source: NativeTranslator) {
    const translators = this.host.Translators
    if (!translators?.getCodeForTranslator) throw new ItemExportError('platform')
    return this.files.hashText(await translators.getCodeForTranslator(source))
  }

  async signature(id: string) { return this.digest(await this.translator(id)) }

  async render(id: string, items: unknown[], expectedTranslator?: string) {
    const translation = this.translation()
    const source = await this.translator(id, translation)
    if (expectedTranslator && await this.digest(source) !== expectedTranslator) throw new ItemExportError('translator-changed')
    translation.setItems(items)
    if (translation.setTranslator(source) === false) throw new ItemExportError('translator')
    // Translate to an in-memory string. The destination access and replacement belong to Jadense.
    translation.setDisplayOptions({ ...source.displayOptions, exportFileData: false, exportNotes: false, includeAnnotations: false })
    await translation.translate()
    if (typeof translation.string !== 'string') throw new ItemExportError('translator')
    return translation.string
  }

  async review(win: Window): Promise<ConverterReview | undefined> {
    const raw = await this.files.pickLocal(win, {
      title: uiText('exports-translators.choose-a-local-export-translator'),
      label: uiText('exports-translators.zotero-translator'), extension: 'js',
    })
    if (raw === undefined) return
    const source = parseConverter(raw)
    const { label, creator, translatorID } = source.metadata
    const review = { label, creator, id: translatorID }
    this.reviewed.set(review, source)
    return review
  }

  async chooseSourceExport(win: Window, id: string) {
    const translator = await this.translator(id)
    const target = await this.files.chooseDestination(win, { label: translator.label, extension: 'js' }, 'zotero-export-translator.js')
    return target ? { translator, target } : undefined
  }

  async saveSource(selection: NonNullable<Awaited<ReturnType<ItemExportTranslators['chooseSourceExport']>>>, mayCommit: () => boolean) {
    const translators = this.host.Translators
    if (!translators?.getCodeForTranslator) throw new ItemExportError('platform')
    const source = await translators.getCodeForTranslator(selection.translator)
    if (!source.trim()) throw new ItemExportError('translator')
    await this.files.replace(selection.target.path, source, selection.target.digest, mayCommit)
  }

  async install(review: ConverterReview, mayCommit: () => boolean) {
    const source = this.reviewed.get(review)
    const translators = this.host.Translators
    if (!source || !translators?.getSavePath || !translators?.reinit) throw new ItemExportError('install-invalid')
    const { metadata, text } = source
    if (await translators.get(metadata.translatorID)) throw new ItemExportError('install-replaced')
    const path = this.files.path(translators.getSavePath(metadata))
    if (await this.files.fingerprint(path) !== null) throw new ItemExportError('install-replaced')
    await this.files.replace(path, text, null, mayCommit)
    this.reviewed.delete(review)
    await translators.reinit()
    const installed = (await this.list()).find(row => row.id === metadata.translatorID)
    if (!installed) throw new ItemExportError('install-invalid')
    return installed
  }
}
