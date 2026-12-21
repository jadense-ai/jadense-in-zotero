import { machineServices } from "@/chat/machine-services"
import { libraryExamples } from "./onboarding-library-examples"
import { readingExamples } from "./onboarding-reading-examples"
import { researchExamples } from "./onboarding-research-examples"
import type { DemoBlock, DemoChart, DemoPaper, DemoStageChrome, DemoText, OnboardingExample } from "./onboarding-demo-types"
import { createChevron } from "./ui/chevron"
import { getUiLocale, uiText } from "./ui-preferences"

type Feature = {
  id: string
  group: "reading" | "research" | "library"
  label: DemoText
  tagline: DemoText
  description: DemoText
  requirement: DemoText
  next: DemoText
}

export const ONBOARDING_FEATURES = [
  {
    id: "selection-translation",
    group: "reading",
    label: 'onboarding-features.translate-a-selection',
    tagline: 'onboarding-features.instant-translation-with-optional-ai-term-notes',
    description: 'onboarding-features.highlight-any-tricky-sentence-for-instant-keyless',
    requirement: 'onboarding-features.keyless-ready-or-ai',
    next: 'onboarding-features.open-a-pdf-highlight-a-sentence-and',
  },
  {
    id: "reading",
    group: "reading",
    label: 'literature-workspace.reading-mode',
    tagline: 'onboarding-features.reflowed-single-column-no-more-zooming',
    description: 'onboarding-features.reflow-cramped-two-column-pdfs-into-adjustable',
    requirement: 'onboarding-features.ready-right-away-for-text-pdfs',
    next: 'onboarding-features.choose-reading-mode-in-the-pdf-reader',
  },
  {
    id: "reading-translation",
    group: "reading",
    label: 'onboarding-features.translate-in-reading-mode',
    tagline: 'onboarding-features.read-full-translation-beside-the-original',
    description: 'onboarding-features.read-the-whole-paper-smoothly-in-translation',
    requirement: 'onboarding-features.keyless-ready-or-ai',
    next: 'onboarding-features.open-reading-mode-then-choose-translate-in',
  },
  {
    id: "outline-translation",
    group: "reading",
    label: 'onboarding-features.translate-the-outline',
    tagline: 'onboarding-features.scan-translated-headings-jump-straight-in',
    description: 'onboarding-features.translate-section-headings-tweak-any-wording-you',
    requirement: 'onboarding-features.uses-selection-translation',
    next: 'onboarding-features.open-the-pdf-outline-sidebar-and-click',
  },
  {
    id: "bilingual-pdf",
    group: "reading",
    label: 'onboarding-features.parallel-pdf-translation',
    tagline: 'onboarding-features.side-by-side-layout-with-equations-figures',
    description: 'onboarding-features.scroll-original-and-translation-side-by-side',
    requirement: 'onboarding-features.translation-layout-engine',
    next: 'onboarding-features.choose-parallel-translation-in-the-pdf-reader',
  },
  {
    id: "paper-chat",
    group: "research",
    label: 'onboarding-features.ask-about-a-paper',
    tagline: 'onboarding-features.answers-with-clickable-page-citations',
    description: 'onboarding-features.ask-anything-about-a-paper-key-claims',
    requirement: 'onboarding-features.needs-an-ai-chat-model',
    next: 'onboarding-features.open-a-pdf-and-click-ask-in',
  },
  {
    id: "figure-explanation",
    group: "research",
    label: 'onboarding-features.explain-a-figure',
    tagline: 'onboarding-features.capture-charts-or-equations-in-full-context',
    description: 'onboarding-features.capture-a-confusing-figure-or-equation-the',
    requirement: 'onboarding-features.needs-a-vision-chat-model',
    next: 'onboarding-features.select-or-capture-a-figure-in-the',
  },
  {
    id: "paper-analysis",
    group: "research",
    label: 'onboarding-features.analyze-a-paper',
    tagline: 'onboarding-features.map-out-findings-save-native-highlights',
    description: 'onboarding-features.see-the-paper-s-structure-before-diving',
    requirement: 'onboarding-features.needs-a-paper-analysis-model',
    next: 'onboarding-features.choose-analyze-in-the-pdf-reader-toolbar',
  },
  {
    id: "scanned-ocr",
    group: "research",
    label: 'onboarding-features.read-scanned-text',
    tagline: 'onboarding-features.extract-text-tables-from-scanned-pdfs',
    description: 'onboarding-features.turn-image-only-scans-and-older-pdfs',
    requirement: 'onboarding-features.needs-local-or-cloud-ocr',
    next: 'onboarding-features.set-up-ocr-then-turn-on-ocr',
  },
  {
    id: "reference-verification",
    group: "research",
    label: 'onboarding-features.verify-references',
    tagline: 'onboarding-features.verify-citations-skip-duplicates-import',
    description: 'onboarding-features.extract-citations-from-a-paper-check-accuracy',
    requirement: 'onboarding-features.direct-for-text-ocr-for-scans',
    next: 'onboarding-features.open-references-in-the-reader-s-jadense',
  },
  {
    id: "classification",
    group: "library",
    label: 'onboarding-features.organize-papers',
    tagline: 'onboarding-features.suggests-existing-collections-you-approve',
    description: 'onboarding-features.suggests-matching-collections-from-your-existing-folders',
    requirement: 'onboarding-features.uses-your-ai-chat-model',
    next: 'onboarding-features.select-papers-in-zotero-and-choose-classify',
  },
  {
    id: "frontier-radar",
    group: "library",
    label: 'onboarding-features.discover-new-papers',
    tagline: 'onboarding-features.surfaces-new-papers-matched-to-your-topic',
    description: 'onboarding-features.share-your-research-topics-to-surface-relevant',
    requirement: 'onboarding-features.text-model-for-live-demo-built-in',
    next: 'onboarding-features.open-discover-frontiers-or-try-more-run',
  },
  {
    id: "literature-sync",
    group: "library",
    label: 'onboarding-features.sync-papers-to-jadense',
    tagline: 'onboarding-features.one-way-push-to-jadense-local-library',
    description: 'onboarding-features.push-selected-zotero-papers-and-pdfs-one',
    requirement: 'onboarding-features.needs-a-jadense-account',
    next: 'onboarding-features.select-papers-in-zotero-then-open-literature',
  },
] as const satisfies readonly Feature[]

export type OnboardingFeature = typeof ONBOARDING_FEATURES[number]
export type OnboardingFeatureId = OnboardingFeature["id"]

const examples: Record<OnboardingFeatureId, OnboardingExample> = {
  ...readingExamples,
  ...researchExamples,
  ...libraryExamples,
}

const SVG_NS = "http://www.w3.org/2000/svg"

function iconSvg(doc: Document, kind: "check" | "minus" | "dot" | "folder" | "arrow" | "pencil" | "translate" | "file" | "spark", size = 13) {
  const svg = doc.createElementNS(SVG_NS, "svg")
  svg.setAttribute("class", "jdx-demo-icon jdx-demo-icon-" + kind)
  svg.setAttribute("viewBox", "0 0 16 16")
  svg.setAttribute("width", String(size))
  svg.setAttribute("height", String(size))
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("focusable", "false")
  const add = (tag: string, attrs: Record<string, string>) => {
    const node = doc.createElementNS(SVG_NS, tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    svg.append(node)
  }
  const stroke = { fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }
  switch (kind) {
    case "check":
      add("path", { ...stroke, d: "M3.5 8.5 6.5 11.5 12.5 4.8" })
      break
    case "minus":
      add("path", { ...stroke, d: "M4 8h8" })
      break
    case "dot":
      add("circle", { cx: "8", cy: "8", r: "3.2", fill: "currentColor" })
      break
    case "folder":
      add("path", { ...stroke, d: "M2.2 4.4A1.2 1.2 0 0 1 3.4 3.2h3l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2v5.8a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2Z" })
      break
    case "arrow":
      add("path", { ...stroke, d: "M3 8h10M9.5 4.5 13 8l-3.5 3.5" })
      break
    case "pencil":
      add("path", { ...stroke, d: "M11.2 2.8 13.2 4.8 6 12H4v-2Z" })
      break
    case "translate":
      add("path", { ...stroke, d: "M2.5 4h7M6 2.5V4M3.5 4c.4 2.5 2 4.5 4.5 5.5M8.2 4c-.6 2.2-2.2 4-4.7 5.2M9.3 13l2.2-5.5L13.7 13M10 11.2h3" })
      break
    case "file":
      add("path", { ...stroke, d: "M4 2.3h5.2L12.5 5.6v8.1H4Z" })
      add("path", { ...stroke, d: "M9.2 2.3v3.3h3.3" })
      break
    case "spark":
      add("path", { fill: "currentColor", d: "M8 2.2Q8.6 7.4 13.8 8Q8.6 8.6 8 13.8Q7.4 8.6 2.2 8Q7.4 7.4 8 2.2Z" })
      break
  }
  return svg
}

export function renderOnboardingPreview(document: Document, feature: OnboardingFeature): HTMLElement {
  const translate = (value: DemoText) => typeof value === 'string' ? uiText(value) : value[getUiLocale().startsWith('zh') ? 0 : 1]

  function create<K extends keyof HTMLElementTagNameMap>(tag: K, part = "", value?: DemoText) {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K]
    node.className = "jdx-onboarding-preview" + (part ? "-" + part : "")
    if (value) node.textContent = translate(value)
    return node
  }

  function highlight(target: HTMLElement, textValue: DemoText, emphasis?: DemoText, tone?: "amber" | "jade" | "selection") {
    const value = translate(textValue), term = emphasis ? translate(emphasis) : ""
    const start = term ? value.indexOf(term) : -1
    if (start < 0) { target.textContent = value; return }
    const mark = create("mark", "mark", emphasis)
    if (tone) mark.dataset.tone = tone
    target.append(value.slice(0, start), mark, value.slice(start + term.length))
  }

  function renderChart(data: DemoChart) {
    const chart = create("figure", "chart")
    if (data.selected) chart.dataset.selected = ""
    const header = create("div", "chart-header")
    header.append(create("figcaption", "chart-title", data.title))
    const labels = data.legend ?? (['onboarding-features.shade', 'onboarding-features.sun'] as const)
    const legend = create("div", "chart-legend")
    labels.forEach((label, index) => {
      const key = create("span", "chart-key", label)
      key.dataset.series = String(index)
      legend.append(key)
    })
    header.append(legend)
    chart.append(header)

    const svg = document.createElementNS(SVG_NS, "svg")
    svg.setAttribute("class", "jdx-onboarding-preview-chart-svg")
    svg.setAttribute("viewBox", "0 0 250 98")
    svg.setAttribute("role", "img")
    svg.setAttribute("aria-label", translate(data.title) + " · " + data.points.map(p => `${translate(p.label)} ${p.shade}/${p.sun}${data.unit}`).join(", "))
    const add = (tag: string, attrs: Record<string, string>, content?: string) => {
      const node = document.createElementNS(SVG_NS, tag)
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
      if (content !== undefined) node.textContent = content
      svg.append(node)
      return node
    }
    const minY = 28, maxY = 38.5, plotTop = 16, plotBottom = 76, plotH = plotBottom - plotTop
    const toY = (val: number) => plotBottom - ((val - minY) / (maxY - minY)) * plotH
    for (const tick of [28, 32, 36]) {
      const y = toY(tick)
      add("line", { x1: "28", y1: y.toFixed(1), x2: "242", y2: y.toFixed(1), class: "jdx-chart-grid" })
      add("text", { x: "23", y: (y + 3).toFixed(1), "text-anchor": "end", class: "jdx-chart-axis" }, String(tick) + "°")
    }
    const centers = [68, 136, 204]
    data.points.forEach((point, idx) => {
      const cx = centers[idx] ?? 68 + idx * 68
      const barW = 16, gap = 4
      const shadeY = toY(point.shade), sunY = toY(point.sun)
      const isPeak = idx === 1
      add("rect", {
        x: String(cx - barW - gap / 2), y: shadeY.toFixed(1),
        width: String(barW), height: Math.max(2, plotBottom - shadeY).toFixed(1),
        rx: "2.5", class: "jdx-chart-bar-shade",
      })
      add("rect", {
        x: String(cx + gap / 2), y: sunY.toFixed(1),
        width: String(barW), height: Math.max(2, plotBottom - sunY).toFixed(1),
        rx: "2.5", class: "jdx-chart-bar-sun",
      })
      add("text", { x: String(cx - barW / 2 - gap / 2), y: (shadeY - 3).toFixed(1), "text-anchor": "middle", class: "jdx-chart-val" }, point.shade.toFixed(1))
      add("text", { x: String(cx + barW / 2 + gap / 2), y: (sunY - 3).toFixed(1), "text-anchor": "middle", class: "jdx-chart-val" }, point.sun.toFixed(1))
      if (isPeak && data.peakCallout) {
        add("text", { x: String(cx), y: "10", "text-anchor": "middle", class: "jdx-chart-callout" }, translate(data.peakCallout))
      }
      add("text", { x: String(cx), y: "91", "text-anchor": "middle", class: isPeak ? "jdx-chart-axis jdx-chart-axis-strong" : "jdx-chart-axis" }, translate(point.label))
    })
    chart.append(svg)
    if (data.selected && data.actionLabel) {
      const bar = create("div", "chart-footer")
      const pill = create("span", "chart-action")
      pill.setAttribute("aria-hidden", "true")
      pill.append(iconSvg(document, "spark", 11), document.createTextNode(translate(data.actionLabel)))
      bar.append(pill)
      chart.append(bar)
    }
    return chart
  }

  function renderScannedPage(paper: DemoPaper) {
    const wrap = create("div", "scan-wrap")
    const page = create("canvas", "scan")
    const context = page.getContext("2d")
    if (!context) return null
    const title = translate(paper.title)
    page.setAttribute("role", "img")
    page.setAttribute("aria-label", translate('onboarding-features.scanned-page') + " · " + title)
    page.width = 520
    context.font = "21px Georgia, serif"
    const sections = paper.sections.map(section => {
      const lines: string[] = []
      let line = ""
      for (const part of translate(section.text).match(/[\u3400-\u9fff]|[^\u3400-\u9fff\s]+\s*|\s+/gu) ?? []) {
        if (line && context.measureText(line + part).width > 426) {
          lines.push(line)
          line = ""
        }
        line += part
      }
      if (line) lines.push(line)
      return { heading: translate(section.heading), lines }
    })
    const tableHeight = paper.scannedTable ? 52 + paper.scannedTable.rows.length * 38 + 20 : 0
    page.height = 128 + sections.reduce((height, section) => height + 42 + 28 * section.lines.length, 0) + tableHeight
    const wash = context.createLinearGradient(0, 0, page.width, page.height)
    wash.addColorStop(0, "#ddd8ca")
    wash.addColorStop(0.12, "#f3eee0")
    wash.addColorStop(0.45, "#faf7ec")
    wash.addColorStop(1, "#eae4d4")
    context.fillStyle = wash
    context.fillRect(0, 0, page.width, page.height)
    const spine = context.createLinearGradient(0, 0, 34, 0)
    spine.addColorStop(0, "rgba(42, 38, 30, .14)")
    spine.addColorStop(1, "rgba(42, 38, 30, 0)")
    context.fillStyle = spine
    context.fillRect(0, 0, 34, page.height)
    context.fillStyle = "rgba(57, 53, 45, .04)"
    for (let row = 4; row < page.height - 2; row += 5) {
      context.fillRect((row * 137) % 500, row, (row % 9) + 2, 1)
    }
    context.translate(34, 12)
    context.rotate(-0.01)
    context.fillStyle = "#5c5649"
    context.font = "19px Georgia, serif"
    context.fillText(translate(paper.page), 4, 30, 428)
    context.fillStyle = "#3f3b31"
    context.font = "bold 25px Georgia, serif"
    context.fillText(title, 4, 72, 428)
    let y = 112
    for (const section of sections) {
      context.strokeStyle = "rgba(78, 74, 62, .25)"
      context.beginPath(); context.moveTo(2, y - 20); context.lineTo(432, y - 20); context.stroke()
      context.font = "bold 20px Georgia, serif"
      context.fillText(section.heading, 4, y, 424)
      y += 26
      context.font = "21px Georgia, serif"
      for (const line of section.lines) {
        context.fillText(line, 4, y)
        y += 28
      }
      y += 14
    }
    if (paper.scannedTable) {
      const cols = [10, 165, 310]
      context.strokeStyle = "rgba(63, 59, 49, .55)"
      context.lineWidth = 1.6
      context.beginPath(); context.moveTo(2, y); context.lineTo(432, y); context.stroke()
      y += 28
      context.font = "bold 20px Georgia, serif"
      paper.scannedTable.headers.forEach((h, i) => context.fillText(translate(h), cols[i], y))
      y += 12
      context.lineWidth = 1
      context.strokeStyle = "rgba(63, 59, 49, .38)"
      context.beginPath(); context.moveTo(2, y); context.lineTo(432, y); context.stroke()
      context.font = "21px 'Courier New', Georgia, serif"
      for (const row of paper.scannedTable.rows) {
        y += 32
        row.forEach((cell, i) => context.fillText(cell, cols[i], y))
        context.strokeStyle = "rgba(63, 59, 49, .14)"
        context.beginPath(); context.moveTo(2, y + 10); context.lineTo(432, y + 10); context.stroke()
      }
      y += 10
      context.lineWidth = 1.6
      context.strokeStyle = "rgba(63, 59, 49, .5)"
      context.beginPath(); context.moveTo(2, y); context.lineTo(432, y); context.stroke()
    }
    wrap.append(page)
    const frame = create("span", "scan-frame")
    frame.setAttribute("aria-hidden", "true")
    wrap.append(frame)
    return wrap
  }

  function renderFormula(formula: NonNullable<DemoPaper["formula"]>) {
    const node = create("p", "paper-formula")
    if (typeof formula === "string") {
      node.textContent = formula
      return node
    }
    const left = create("var", "formula-var")
    left.textContent = formula.left
    node.append(left, document.createTextNode(" = "))
    formula.terms.forEach(([sym, sub], index) => {
      if (index > 0) node.append(document.createTextNode(" − "))
      const v = create("var", "formula-var")
      v.textContent = sym
      const s = document.createElementNS("http://www.w3.org/1999/xhtml", "sub")
      s.textContent = sub
      node.append(v, s)
    })
    node.append(document.createTextNode(" = " + formula.result))
    return node
  }

  function renderPaper(data: DemoPaper) {
    const paper = create("article", "paper")
    if (data.reflowed) paper.dataset.reflowed = ""
    if (data.scanned) {
      const scan = renderScannedPage(data)
      if (scan) { paper.dataset.scanned = ""; paper.append(scan); return paper }
    }
    const title = create("header", "paper-header")
    title.append(create("p", "paper-page", data.page), create("strong", "paper-title", data.title))
    paper.append(title)
    const sections = create("div", "paper-sections")
    if (data.columns) sections.dataset.columns = ""
    for (const section of data.sections) {
      const part = create("section", "paper-part")
      const paragraph = create("p", "paper-text")
      highlight(paragraph, section.text, section.highlight, section.highlightTone)
      part.append(create("strong", "paper-heading", section.heading), paragraph)
      sections.append(part)
    }
    paper.append(sections)
    if (data.formula) paper.append(renderFormula(data.formula))
    if (data.chart) paper.append(renderChart(data.chart))
    if (data.noteCallout) {
      const callout = create("div", "note-callout")
      callout.dataset.tone = data.noteCallout.tone
      callout.append(create("span", "note-tag", data.noteCallout.category), create("p", "body-copy", data.noteCallout.text))
      paper.append(callout)
    }
    return paper
  }

  function renderTable(block: Extract<DemoBlock, { kind: "table" }>) {
    const table = create("table", "table")
    const head = create("thead", "table-head"), titles = create("tr", "table-row")
    for (const label of block.columns) {
      const cell = create("th", "table-cell", label)
      cell.scope = "col"
      titles.append(cell)
    }
    head.append(titles)
    const body = create("tbody", "table-body")
    for (const [index, row] of block.rows.entries()) {
      const line = create("tr", "table-row")
      if (block.highlighted?.includes(index)) line.dataset.highlighted = ""
      line.append(...row.map(value => create("td", "table-cell", value)))
      body.append(line)
    }
    table.append(head, body)
    return table
  }

  function renderServicesInline() {
    const strip = create("p", "services-inline")
    const available = Object.entries(machineServices)
    strip.append(create("span", "services-inline-label", [
      "内置 " + available.length + " 个免密钥引擎：",
      available.length + " built-in keyless engines: ",
    ]))
    available.forEach(([id, item], index) => {
      if (index > 0) strip.append(document.createTextNode(" · "))
      strip.append(create("span", "service-name", [
        id === "libretranslate" ? "本机 " + item.name : item.name,
        id === "libretranslate" ? "Local " + item.name : item.name,
      ]))
    })
    return strip
  }

  function renderChrome(chrome: DemoStageChrome) {
    const bar = create("div", "chrome")
    if (chrome.kind === "reader") {
      for (const pill of chrome.pills) {
        const node = create("span", pill.control ? "chrome-control" : "chrome-pill", pill.label)
        if (pill.active) node.dataset.active = ""
        bar.append(node)
      }
    } else if (chrome.kind === "badge") {
      const node = create("span", "chrome-pill", chrome.label)
      if (chrome.active) node.dataset.active = ""
      bar.append(node)
    } else if (chrome.kind === "outline") {
      bar.append(create("span", "chrome-title", chrome.title))
      const badge = create("span", "chrome-icon-pill")
      if (chrome.translated) badge.dataset.active = ""
      badge.append(iconSvg(document, "translate", 12))
      bar.append(badge)
    } else if (chrome.kind === "tabs") {
      for (const tab of chrome.tabs) {
        const node = create("span", "chrome-tab", tab.label)
        if (tab.active) node.dataset.active = ""
        bar.append(node)
      }
    }
    return bar
  }

  function renderBlock(block: DemoBlock): HTMLElement {
    switch (block.kind) {
      case "chart": return renderChart(block.chart)
      case "paper": return renderPaper(block)
      case "table": return renderTable(block)
      case "outline": {
        const tree = create("ul", "outline")
        for (const item of block.items) {
          const row = create("li", "outline-row")
          row.dataset.level = String(item.level)
          if (item.edited) row.dataset.edited = ""
          const lead = create("span", "outline-lead")
          if (item.level === 0) lead.append(createChevron(document, "jdx-demo-outline-chevron", item.expanded ? "down" : "right", 12))
          const label = create("span", "outline-text", item.text)
          if (item.edited) label.append(iconSvg(document, "pencil", 11))
          lead.append(label)
          row.append(lead, create("span", "outline-page", [item.page, item.page]))
          tree.append(row)
        }
        return tree
      }
      case "chat": {
        const chat = create("div", "chat")
        const userWrap = create("div", "chat-user-wrap")
        if (block.attachments?.length) {
          const chips = create("div", "chat-attachments")
          for (const item of block.attachments) {
            const chip = create("span", "chat-chip")
            chip.append(iconSvg(document, "file", 11), document.createTextNode(translate(item)))
            chips.append(chip)
          }
          userWrap.append(chips)
        }
        const bubble = create("div", "chat-user")
        bubble.append(create("p", "body-copy", block.question))
        userWrap.append(bubble)
        const reply = create("div", "chat-ai")
        const prose = create("p", "body-copy")
        for (const part of block.answer) {
          if (typeof part !== "string" && "cite" in part) {
            const cite = create("span", "cite-chip")
            cite.textContent = "[" + part.cite + "]"
            prose.append(cite)
          } else {
            prose.append(document.createTextNode(translate(part)))
          }
        }
        reply.append(prose)
        if (block.citation) {
          const card = create("div", "cite-card")
          const meta = create("div", "cite-card-meta")
          const tag = create("span", "cite-chip")
          tag.textContent = "[" + block.citation.cite + "]"
          meta.append(tag, create("span", "cite-location", block.citation.location))
          card.append(meta, create("p", "cite-quote", block.citation.quote))
          reply.append(card)
        }
        chat.append(userWrap, reply)
        return chat
      }
      case "popup": {
        const pop = create("div", "popup")
        if (block.aiMode) pop.dataset.mode = "ai"
        if (block.flat) pop.dataset.flat = ""
        if (block.direction || block.engine) {
          const head = create("div", "popup-head")
          if (block.direction) head.append(create("span", "popup-dir", block.direction))
          if (block.engine) head.append(create("span", "popup-engine", block.engine))
          pop.append(head)
        }
        const text = create("p", "body-copy")
        highlight(text, block.translation, block.emphasis, "jade")
        pop.append(text)
        if (block.terms?.length) {
          const terms = create("dl", "popup-terms")
          for (const item of block.terms) {
            const row = create("div", "popup-term")
            row.append(create("dt", "popup-term-name", item.term), create("dd", "popup-term-def", item.explain))
            terms.append(row)
          }
          pop.append(terms)
        }
        if (block.note) pop.append(create("p", "popup-note", block.note))
        if (block.showServices) pop.append(renderServicesInline())
        return pop
      }
      case "notes": {
        const box = create("div", "notes")
        if (block.summary) box.append(create("p", "notes-summary", block.summary))
        const list = create("ul", "notes-list")
        for (const item of block.items) {
          const row = create("li", "notes-item")
          row.dataset.tone = item.tone
          const meta = create("div", "notes-item-meta")
          meta.append(create("span", "note-tag", item.category), create("span", "notes-page", item.page))
          row.append(meta, create("p", "body-copy", item.text))
          list.append(row)
        }
        box.append(list)
        return box
      }
      case "checklist": {
        const box = create("div", "checklist")
        const list = create("ul", "checklist-rows")
        for (const item of block.items) {
          const row = create("li", "checklist-row")
          if (item.tone) row.dataset.tone = item.tone
          if (item.skipped) row.dataset.skipped = ""
          if (item.checkbox) {
            const check = create("span", "checkbox")
            check.setAttribute("aria-hidden", "true")
            if (item.checked) {
              check.dataset.checked = ""
              check.append(iconSvg(document, "check", 11))
            }
            row.append(check)
          } else if (item.skipped) {
            const glyph = create("span", "status-glyph")
            glyph.dataset.kind = "muted"
            glyph.append(iconSvg(document, "minus", 11))
            row.append(glyph)
          } else if (item.tone === "success") {
            const glyph = create("span", "status-glyph")
            glyph.append(iconSvg(document, "check", 12))
            row.append(glyph)
          }
          const copy = create("div", "checklist-copy")
          const titleLine = create("div", "checklist-head")
          titleLine.append(create("strong", "checklist-title", item.title))
          if (item.attachment) titleLine.append(create("span", "attachment-tag", item.attachment))
          if (item.status) titleLine.append(create("span", "checklist-status", item.status))
          copy.append(titleLine)
          if (item.detail) copy.append(create("p", "checklist-detail", item.detail))
          if (item.doi) {
            const doi = create("span", "checklist-doi")
            doi.textContent = item.doi
            copy.append(doi)
          }
          if (item.folderFrom || item.folderTo || item.stayFolder) {
            const route = create("div", "folder-route")
            if (item.stayFolder) {
              route.append(create("span", "folder-stay-label", 'onboarding-features.stays-in'))
              const stay = create("span", "folder-chip")
              stay.append(iconSvg(document, "folder", 11), document.createTextNode(translate(item.stayFolder)))
              route.append(stay)
            } else {
              if (item.folderFrom) {
                const from = create("span", "folder-chip")
                from.append(iconSvg(document, "folder", 11), document.createTextNode(translate(item.folderFrom)))
                route.append(from)
              }
              if (item.folderFrom && item.folderTo) route.append(iconSvg(document, "arrow", 12))
              if (item.folderTo) {
                const to = create("span", "folder-chip")
                to.dataset.target = ""
                to.append(iconSvg(document, "folder", 11), document.createTextNode("+ " + translate(item.folderTo)))
                route.append(to)
              }
            }
            copy.append(route)
          }
          row.append(copy)
          list.append(row)
        }
        box.append(list)
        if (block.footer || block.footerAction) {
          const foot = create("div", "checklist-footer")
          if (block.footer) foot.append(create("span", "checklist-footer-text", block.footer))
          if (block.footerAction) foot.append(create("span", "checklist-footer-action", block.footerAction))
          box.append(foot)
        }
        return box
      }
      case "radar-interests": {
        const box = create("div", "radar-box")
        const chips = create("div", "radar-chips")
        for (const interest of block.interests) chips.append(create("span", "radar-chip", interest))
        box.append(chips)
        if (block.details.length) {
          const dl = create("dl", "radar-details")
          for (const row of block.details) {
            const line = create("div", "radar-detail")
            line.append(create("dt", "radar-detail-label", row.label), create("dd", "radar-detail-value", row.value))
            dl.append(line)
          }
          box.append(dl)
        }
        box.append(create("p", "radar-source", block.source))
        return box
      }
      case "radar-cards": {
        const list = create("ul", "radar-cards")
        for (const card of block.cards) {
          const item = create("li", "radar-card")
          const head = create("div", "radar-card-head")
          const badge = create("span", "radar-badge", card.badge)
          if (card.badgeTone) badge.dataset.tone = card.badgeTone
          head.append(create("span", "radar-meta", card.meta), badge)
          item.append(head, create("strong", "radar-title", card.title), create("p", "radar-reason", card.reason))
          if (card.saved) {
            const saved = create("span", "radar-saved")
            saved.append(iconSvg(document, "check", 11), document.createTextNode(translate(card.saved)))
            item.append(saved)
          }
          list.append(item)
        }
        return list
      }
      case "list": {
        const list = create("ul", "list")
        for (const item of block.items) {
          const row = create("li", "list-item")
          if (item.state) row.dataset.state = item.state
          row.append(create("strong", "list-title", item.title))
          if (item.meta) row.append(create("span", "list-meta", item.meta))
          row.append(create("p", "list-detail", item.detail))
          list.append(row)
        }
        return list
      }
      case "status": {
        const status = create("div", "status")
        status.dataset.state = block.state
        status.append(create("strong", "block-label", block.label), create("p", "body-copy", block.detail))
        return status
      }
      case "excerpt": {
        const quote = create("div", "excerpt")
        if (block.tone) quote.dataset.tone = block.tone
        if (block.label) quote.append(create("strong", "block-label", block.label))
        const text = create("p", "body-copy")
        highlight(text, block.text, block.emphasis, block.tone === "selection" ? "selection" : "jade")
        quote.append(text)
        return quote
      }
      case "text": {
        const blockCopy = create("div", "text")
        if (block.label) blockCopy.append(create("strong", "block-label", block.label))
        blockCopy.append(create("p", "body-copy", block.text))
        return blockCopy
      }
    }
  }

  const example = examples[feature.id]
  const figure = create("figure")
  figure.dataset.previewFeature = feature.id
  const caption = create("figcaption", "caption")
  caption.append(
    create("strong", "caption-title", feature.label),
    create("p", "context", feature.description),
  )
  figure.append(caption)

  if (example.topBar?.length) {
    const bar = create("div", "topbar")
    for (const item of example.topBar) {
      const chip = create("span", item.pill ? "topbar-pill" : "topbar-item", item.label)
      if (item.active) chip.dataset.active = ""
      bar.append(chip)
    }
    figure.append(bar)
  }

  const scenes = create("div", "scenes")
  for (const stage of example.stages) {
    const scene = create("section", "scene")
    scene.dataset.surface = stage.surface ?? "workspace"
    const heading = create("header", "scene-label")
    heading.append(create("strong", "panel-title", stage.label))
    if (stage.chrome) heading.append(renderChrome(stage.chrome))
    const content = create("div", "scene-body")
    content.append(...stage.blocks.map(renderBlock))
    scene.append(heading, content)
    scenes.append(scene)
  }
  figure.append(scenes)

  const foot = create("div", "next")
  const tryLine = create("p", "try-line")
  tryLine.append(
    create("span", "try-prefix", 'onboarding-features.in-zotero'),
    document.createTextNode(translate(feature.next)),
  )
  foot.append(tryLine)
  figure.append(foot)
  return figure
}
