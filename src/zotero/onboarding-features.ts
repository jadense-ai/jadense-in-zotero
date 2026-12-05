import { machineServices } from "@/chat/machine-services"
import { libraryExamples } from "./onboarding-library-examples"
import { readingExamples } from "./onboarding-reading-examples"
import { researchExamples } from "./onboarding-research-examples"
import type { DemoBlock, DemoChart, DemoPaper, DemoStageChrome, DemoText, OnboardingExample } from "./onboarding-demo-types"
import { createChevron } from "./ui/chevron"
import { uiText } from "./ui-preferences"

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
    label: ["划词翻译", "Translate a selection"],
    tagline: ["随手一划即译，支持 AI 讲术语", "Instant translation, with optional AI term notes"],
    description: ["遇到长难句随手一划，内置免密钥接口开箱即译；切到 AI 还能结合上下文把术语讲透。", "Highlight any tricky sentence for instant keyless translation, or switch to AI for contextual term notes."],
    requirement: ["免密钥即用，也可切 AI", "Keyless ready, or AI"],
    next: ["打开一篇 PDF，选中句子后点「智能翻译」。", "Open a PDF, highlight a sentence, and choose Smart Translate."],
  },
  {
    id: "reading",
    group: "reading",
    label: ["简阅模式", "Reading mode"],
    tagline: ["重排成舒适单栏，告别来回缩放", "Reflowed single column, no more zooming"],
    description: ["把紧凑的双栏 PDF 重排成可调字号的舒适单栏，左栏原页与批注依然随时在手边。", "Reflow cramped two-column PDFs into adjustable single-column prose while keeping the original page beside it."],
    requirement: ["免配置，文字 PDF 直接用", "Ready right away for text PDFs"],
    next: ["在 PDF 阅读器工具栏点「简阅模式」。", "Choose Reading mode in the PDF reader toolbar."],
  },
  {
    id: "reading-translation",
    group: "reading",
    label: ["简阅翻译", "Translate in Reading mode"],
    tagline: ["流畅连读整篇译文，原页照常批注", "Read full translation beside the original"],
    description: ["右栏流畅连读整篇译文并可点段落定位原页，左栏原 PDF 照常翻看和写批注。", "Read the whole paper smoothly in translation on the right, locate any passage on the left, and keep annotating."],
    requirement: ["免密钥即用，也可切 AI", "Keyless ready, or AI"],
    next: ["打开「简阅模式」，再点简阅工具栏里的「翻译」。", "Open Reading mode, then choose Translate in its toolbar."],
  },
  {
    id: "outline-translation",
    group: "reading",
    label: ["大纲翻译", "Translate the outline"],
    tagline: ["目录一眼看懂，直达想读的章节", "Scan translated headings, jump straight in"],
    description: ["把英文 PDF 目录翻成熟悉语言，译名还能随手校订，点一下照样直达对应原页。", "Translate section headings, tweak any wording you like, and jump straight to the matching page."],
    requirement: ["沿用划词翻译服务", "Uses selection translation"],
    next: ["打开 PDF 左侧大纲面板，点一下翻译图标。", "Open the PDF outline sidebar and click its translate icon."],
  },
  {
    id: "bilingual-pdf",
    group: "reading",
    label: ["PDF 对照翻译", "Parallel PDF translation"],
    tagline: ["左右并排对照，原样保留图表公式", "Side-by-side layout with equations & figures"],
    description: ["原文和译文左右同步滚动对照，双栏排版、插图与公式原样留着，还支持另存译文或双语 PDF。", "Scroll original and translation side by side with columns, figures, and equations intact—and export clean PDFs."],
    requirement: ["翻译服务 + 版面解析引擎", "Translation + layout engine"],
    next: ["在 PDF 阅读器工具栏点「对照翻译」。", "Choose Parallel translation in the PDF reader toolbar."],
  },
  {
    id: "paper-chat",
    group: "research",
    label: ["AI 论文问答", "Ask about a paper"],
    tagline: ["带出处溯源，点一下跳回原页核对", "Answers with clickable page citations"],
    description: ["哪里没读懂直接问，每条关键回答都带页码出处，点一下角标就跳回原页核对。", "Ask anything about a paper—key claims cite the exact page so you can verify them in one click."],
    requirement: ["需配置 AI 对话模型", "Needs an AI Chat model"],
    next: ["打开一篇 PDF，点阅读器工具栏里的「提问」。", "Open a PDF and click Ask in the reader toolbar."],
  },
  {
    id: "figure-explanation",
    group: "research",
    label: ["图表解读", "Explain a figure"],
    tagline: ["框选图表公式，结合全文实验讲透", "Capture charts or equations in full context"],
    description: ["框住看不懂的图表或公式，AI 会自动带上论文里的实验条件一起帮你讲清楚。", "Capture a confusing figure or equation—the paper’s methods come along automatically for grounded answers."],
    requirement: ["需支持看图的对话模型", "Needs a vision Chat model"],
    next: ["在 PDF 里点选或框选图表，然后选「图片解读」。", "Select or capture a figure in the PDF, then choose Explain figure."],
  },
  {
    id: "paper-analysis",
    group: "research",
    label: ["文献解析", "Analyze a paper"],
    tagline: ["理清全文脉络，重点写入原生高亮", "Map out findings, save native highlights"],
    description: ["先帮你理清研究问题、方法、证据与结论，定位到的原句还能直接写入 Zotero 原生高亮批注。", "See the paper’s structure before diving in, with verified key passages written as native Zotero highlights."],
    requirement: ["需配置文献解析模型", "Needs a paper analysis model"],
    next: ["在 PDF 阅读器工具栏点「解析」。", "Choose Analyze in the PDF reader toolbar."],
  },
  {
    id: "scanned-ocr",
    group: "research",
    label: ["识别扫描件", "Read scanned text"],
    tagline: ["扫描页也能提取正文与数据表格", "Extract text & tables from scanned PDFs"],
    description: ["把没有文字层的老文献和扫描页识别成可用正文与表格，本机 OCR 就绪后可全程离线识别。", "Turn image-only scans and older PDFs into clean text and tables—runs locally offline once set up."],
    requirement: ["需准备本机或云 OCR", "Needs local or cloud OCR"],
    next: ["准备好 OCR 后，在对应功能设置里打开 OCR 增强。", "Set up OCR, then turn on OCR enhancement in that feature’s settings."],
  },
  {
    id: "reference-verification",
    group: "research",
    label: ["核验参考文献", "Verify references"],
    tagline: ["核对引文信息，去重后一键入库", "Verify citations, skip duplicates, import"],
    description: ["从论文末尾提取参考文献，自动核对题录并跳过文库已有条目，确认后一键导入 Zotero。", "Extract citations from a paper, check accuracy, skip duplicates, and import confirmed entries to Zotero."],
    requirement: ["文字 PDF 直接用，扫描需 OCR", "Direct for text; OCR for scans"],
    next: ["在阅读器右侧 Jadense 栏切到「参考文献」，点「提取参考文献」。", "Open References in the reader’s Jadense sidebar and choose Extract references."],
  },
  {
    id: "classification",
    group: "library",
    label: ["文献分类", "Organize papers"],
    tagline: ["按现有文件夹给建议，确认后归类", "Suggests existing collections you approve"],
    description: ["按你已有的 Zotero 收藏夹逐篇给出归类建议，保留原位置，你点头勾选的条目才会归入。", "Suggests matching collections from your existing folders—keeps originals and applies only what you approve."],
    requirement: ["沿用 AI 对话文本模型", "Uses your AI Chat model"],
    next: ["在 Zotero 文献列表选中几篇论文，右键点「文献分类…」。", "Select papers in Zotero and choose Classify literature from the context menu."],
  },
  {
    id: "frontier-radar",
    group: "library",
    label: ["发现前沿", "Discover new papers"],
    tagline: ["按兴趣挑出新论文，值得读的一键存", "Surfaces new papers matched to your topic"],
    description: ["告诉我你关注的方向，定期筛出值得读的新论文并附上推荐理由，喜欢的一键收进 Zotero。", "Share your research topics to surface relevant new papers with concise reasons, ready to save in one click."],
    requirement: ["追踪需文本模型，含离线演示", "Text model for live; demo built in"],
    next: ["点左侧「发现前沿」，也可以先从「更多 → 运行离线演示」体验。", "Open Discover frontiers, or try More → Run offline demo first."],
  },
  {
    id: "literature-sync",
    group: "library",
    label: ["文献同步", "Sync papers to Jadense"],
    tagline: ["单向同步到攻玉收藏夹，本地不动", "One-way push to Jadense, local library safe"],
    description: ["把选中的 Zotero 文献连同 PDF 单向推送到攻玉收藏夹，本地文库始终原封不动。", "Push selected Zotero papers and PDFs one-way to a Jadense folder while keeping Zotero completely untouched."],
    requirement: ["需连接攻玉账号", "Needs a Jadense account"],
    next: ["在 Zotero 主窗口选中文献，再到工作台「文献同步 → 快捷上传」。", "Select papers in Zotero, then open Literature sync → Quick upload."],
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
  const translate = (value: DemoText) => uiText(value[0], value[1])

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
    const labels = data.legend ?? ([["树荫", "Shade"], ["日照", "Sun"]] as const)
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
    page.setAttribute("aria-label", translate(["扫描页", "Scanned page"]) + " · " + title)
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
          if ("cite" in part) {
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
              route.append(create("span", "folder-stay-label", ["留在", "Stays in"]))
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
    create("span", "try-prefix", ["在 Zotero 里：", "In Zotero: "]),
    document.createTextNode(translate(feature.next)),
  )
  foot.append(tryLine)
  figure.append(foot)
  return figure
}
