/** 本机 profile 独立持久化；串行原子替换，失败保留会话内状态，不接触聊天历史。 */
import { normalizePaper } from './papers'
import { normalizeReviewData } from './evaluation'
import { defaultProfile, normalizeProfile, normalizeScore, type SavedState, type Run, type Candidate } from './model'
type IO = { readUTF8(path: string): Promise<string>; writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown> }
type Paths = { profileDir: string; join(...parts: string[]): string }
/** 历史读取容忍附加字段和缺失展示字段；只有无法识别的单条记录被局部跳过。 */
function readRun(value: Run): Run | null {
  if (!value || typeof value.id !== 'string' || !Array.isArray(value.candidates)) return null
  const string = (v: unknown) => typeof v === 'string' ? v : ''
  const candidates = value.candidates.flatMap((row): Candidate[] => {
    if (!row?.paper || typeof row.paper.id !== 'string') return []
    const p = row.paper
    return [{ ...row, paper: normalizePaper(p), reviewData: normalizeReviewData(row.reviewData),
      decision: ['accepted','rejected','failed'].includes(row.decision) ? row.decision : 'pending', review: ['complete','failed','off','unavailable'].includes(row.review) ? row.review : 'pending', text: string(row.text), score: normalizeScore(row.score), imports: Array.isArray(row.imports) ? row.imports.filter(v => v && Number.isSafeInteger(v.libraryID)) : [] }]
  })
  const sourceStatus=Array.isArray(value.sourceStatus)?value.sourceStatus.filter(s=>s&&typeof s.id==='string').map(s=>({id:s.id,received:Number.isFinite(s.received)?Math.max(0,s.received):0,processed:Number.isFinite(s.processed)?Math.max(0,s.processed):0,total:typeof s.total==='number'&&Number.isFinite(s.total)?Math.max(0,s.total):undefined,truncated:s.truncated===true,error:typeof s.error==='string'?s.error:undefined})):undefined
  return { ...value, mode: value.mode === 'generic' ? 'generic' : 'jadense', sourceStatus, profile: normalizeProfile(value.profile), candidates, started: string(value.started), keywords: Array.isArray(value.keywords) ? value.keywords.filter(v => typeof v === 'string') : [], warnings: Array.isArray(value.warnings) ? value.warnings.filter(v => typeof v === 'string') : [], total: Math.max(candidates.length, Number(value.total) || 0), status: value.status === 'running' ? 'interrupted' : ['complete','partial','stopped','interrupted','failed'].includes(value.status) ? value.status : 'interrupted' }
}
export class TrackingStore {
  state: SavedState = { version: 2, profile: defaultProfile(), runs: [], schedule: { day: '' }, cache: {}, imports: {} }
  writable = true
  private unreadable = false
  private queue: Promise<boolean> = Promise.resolve(true)
  constructor(private io = (globalThis as unknown as { IOUtils?: IO }).IOUtils, private paths = (globalThis as unknown as { PathUtils?: Paths }).PathUtils) {}
  private path() { return this.paths?.join(this.paths.profileDir, 'jadense-literature-tracking.json') ?? '' }
  async load(legacyMode: Run['mode'] = 'jadense') {
    try {
      const value = JSON.parse(await this.io!.readUTF8(this.path()))
      this.state.profile = normalizeProfile(value.profile)
      // 固定旧档案实际使用的范围，升级后切换模式或模型不扩大检索范围。
      if (value.version !== 2 && legacyMode === 'generic' && value.profile?.sourceSelectionConfirmed !== true) {
        this.state.profile.sources = ['arxiv']
      }
      this.state.runs = (Array.isArray(value.runs) ? value.runs : []).map(readRun).filter((v: Run | null): v is Run => v !== null)
      this.state.schedule.day = typeof value.schedule?.day === 'string' ? value.schedule.day : ''
      this.state.imports = value.imports && typeof value.imports === 'object' ? value.imports : {}
      this.state.cache = Object.fromEntries(Object.entries(value.cache ?? {}).filter(([,v]) => typeof v === 'string')) as Record<string, string>
    } catch (error) {
      const e = error as { name?: string; code?: string }
      // 已存在但损坏/无权限的文件不能用空历史覆盖，也不能重置调度围栏。
      this.unreadable = e.name !== 'NotFoundError' && e.code !== 'ENOENT'
    }
    await this.save()
  }
  save() {
    const payload = JSON.stringify(this.state)
    this.queue = this.queue.then(async () => {
      try { if (this.unreadable || !this.io || !this.path()) throw new Error('storage'); await this.io.writeUTF8(this.path(), payload, { tmpPath: `${this.path()}.tmp` }); this.writable = true; return true }
      catch { this.writable = false; return false }
    })
    return this.queue
  }
}
