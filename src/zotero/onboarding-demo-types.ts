import type { MessageId } from '@/i18n/messages'

/** Paired originals represent the source paper in a translation demo. */
export type DemoText = MessageId | readonly [zh: string, en: string]
export type DemoState = "success" | "pending" | "neutral" | "skipped"

export type DemoChart = {
  title: DemoText
  unit: string
  legend?: readonly [DemoText, DemoText]
  points: readonly { label: DemoText; shade: number; sun: number }[]
  selected?: boolean
  peakCallout?: DemoText
  actionLabel?: DemoText
}

export type DemoPaper = {
  kind: "paper"
  title: DemoText
  page: DemoText
  sections: readonly {
    heading: DemoText
    text: DemoText
    highlight?: DemoText
    highlightTone?: "amber" | "jade"
  }[]
  columns?: boolean
  reflowed?: boolean
  formula?: { left: string; terms: readonly (readonly [string, string])[]; result: string } | string
  chart?: DemoChart
  scanned?: boolean
  scannedTable?: {
    headers: readonly DemoText[]
    rows: readonly (readonly [string, string, string])[]
  }
  noteCallout?: { category: DemoText; tone: "method" | "evidence" | "result"; text: DemoText }
}

export type DemoOutline = {
  kind: "outline"
  translated?: boolean
  items: readonly {
    text: DemoText
    page: string
    level: 0 | 1
    expanded?: boolean
    edited?: boolean
  }[]
}

export type DemoChat = {
  kind: "chat"
  question: DemoText
  attachments?: readonly DemoText[]
  answer: readonly (DemoText | { cite: string })[]
  citation?: { cite: string; location: DemoText; quote: DemoText }
}

export type DemoPopup = {
  kind: "popup"
  direction?: DemoText
  engine?: DemoText
  aiMode?: boolean
  flat?: boolean
  translation: DemoText
  emphasis?: DemoText
  terms?: readonly { term: DemoText; explain: DemoText }[]
  note?: DemoText
  showServices?: boolean
}

export type DemoNotes = {
  kind: "notes"
  summary?: DemoText
  items: readonly {
    category: DemoText
    tone: "method" | "evidence" | "result"
    page: DemoText
    text: DemoText
  }[]
}

export type DemoChecklist = {
  kind: "checklist"
  items: readonly {
    title: DemoText
    detail?: DemoText
    doi?: string
    checked?: boolean
    checkbox?: boolean
    skipped?: boolean
    status?: DemoText
    tone?: "success" | "muted" | "pending"
    folderFrom?: DemoText
    folderTo?: DemoText
    stayFolder?: DemoText
    attachment?: DemoText
  }[]
  footer?: DemoText
  footerAction?: DemoText
}

export type DemoRadarInterests = {
  kind: "radar-interests"
  interests: readonly DemoText[]
  details: readonly { label: DemoText; value: DemoText }[]
  source: DemoText
}

export type DemoRadarCards = {
  kind: "radar-cards"
  cards: readonly {
    title: DemoText
    meta: DemoText
    badge: DemoText
    badgeTone?: "strong" | "neutral"
    reason: DemoText
    saved?: DemoText
  }[]
}

export type DemoBlock =
  | { kind: "text"; text: DemoText; label?: DemoText }
  | { kind: "excerpt"; label?: DemoText; text: DemoText; emphasis?: DemoText; tone?: "selection" | "jade" }
  | { kind: "status"; label: DemoText; detail: DemoText; state: DemoState }
  | { kind: "table"; columns: readonly DemoText[]; rows: readonly (readonly DemoText[])[]; highlighted?: readonly number[] }
  | { kind: "list"; items: readonly { title: DemoText; detail: DemoText; meta?: DemoText; state?: DemoState }[] }
  | { kind: "chart"; chart: DemoChart }
  | DemoPaper
  | DemoOutline
  | DemoChat
  | DemoPopup
  | DemoNotes
  | DemoChecklist
  | DemoRadarInterests
  | DemoRadarCards

export type DemoStageChrome =
  | { kind: "reader"; pills: readonly { label: DemoText; active?: boolean; control?: boolean }[] }
  | { kind: "outline"; title: DemoText; translated: boolean }
  | { kind: "tabs"; tabs: readonly { label: DemoText; active?: boolean }[] }
  | { kind: "badge"; label: DemoText; active?: boolean }

export type OnboardingExample = {
  topBar?: readonly { label: DemoText; active?: boolean; pill?: boolean }[]
  stages: readonly {
    label: DemoText
    chrome?: DemoStageChrome
    surface?: "reader" | "document" | "workspace" | "result"
    blocks: readonly DemoBlock[]
  }[]
  takeaway?: DemoText
}
