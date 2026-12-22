import { independentReader } from './smoke-reader-window.mjs'
/* global smokeChatSnapshot, clearSmokeConversations, configureSmokeByok, fixtureAPI */
import { validateInstalledSmokeLog } from './smoke-installed-xpi.mjs'
import { verifySettingsHosts } from './smoke-settings-hosts.mjs'
import { verifyModelThinking } from './smoke-model-thinking.mjs'
import { verifyByokThinking } from './smoke-byok-thinking.mjs'
import { smokeChatFixtureBundle } from './smoke-chat-fixtures.mjs'
import { verifyTranslationFiles } from './smoke-translation-files.mjs'
import { verifyFeatureSettings, verifyFeatureSettingsRestart } from './smoke-feature-settings.mjs'
import { verifyWebDAV, webdavStub } from './smoke-webdav.mjs'
import { verifyEngineStorage } from './smoke-engine-storage.mjs'
import { verifySidebarRecovery } from './smoke-sidebar-recovery.mjs'
import { verifySidebarUI } from './smoke-sidebar-ui.mjs'
import { verifyClassification } from './smoke-classification.mjs'
import { verifyLineage } from './smoke-lineage.mjs'
import { verifyItemManagement } from './smoke-item-management.mjs'
import { verifyItemManagementTranslator } from './smoke-item-management-translator.mjs'
import { verifyItemManagementScope } from './smoke-item-management-scope.mjs'
import { verifyItemManagementAttachments } from './smoke-item-management-attachments.mjs'
import { verifyItemManagementExports } from './smoke-item-management-exports.mjs'
import { verifyItemManagementFollowup } from './smoke-item-management-followup.mjs'
import { verifyPDFBookmarks } from './smoke-pdf-bookmarks.mjs'
import { verifyDiagnostics } from './smoke-diagnostics.mjs'
import { verifyLiteratureWorkspace, verifyAnalysisRestart } from './smoke-literature-workspace.mjs'
import { verifyReaderChat } from "./smoke-reader-chat.mjs"
import { verifyEvidence } from './smoke-evidence.mjs'
import { verifyMcp } from './smoke-mcp.mjs'
import { verifyMcpWrites } from './smoke-mcp-writes.mjs'
import { verifyMcpCitations } from './smoke-mcp-citations.mjs'
import { verifyMcpScope } from './smoke-mcp-scope.mjs'
import { createMcpPapers, verifyMcpReading } from './smoke-mcp-reading.mjs'
import { serveSemantic, verifySemantic } from './mcp-semantic-smoke.mjs'
import { replaySemanticCheckpoint, saveSemanticCheckpoint } from './mcp-semantic-replay.mjs'
import { corpus, topics } from './mcp-semantic-corpus.mjs'
import { verifyClients } from './mcp-clients.mjs'
import { serveChatFileFixture, verifyChatFiles } from './smoke-chat-files.mjs'
import { longPdfFixture, verifyLongPdf, verifyLongPdfRestart } from './smoke-long-pdf.mjs'
import { verifyDocumentPerformance } from './smoke-document-performance.mjs'
import { verifyMachineTranslation } from './smoke-machine-translation.mjs'
import { verifyOCRTranslation } from './smoke-ocr-translation.mjs'
import { verifyCloudOCR } from './smoke-cloud-ocr.mjs'
import { verifyJadenseMode } from './smoke-jadense-mode.mjs'
import { verifyPDFTranslation, verifyPDFTranslationRestart } from './smoke-pdf-translation.mjs'
import { verifySimpleReading, verifySimpleReadingInterruption, verifySimpleReadingRestart } from './smoke-simple-reading.mjs'
import { verifySimpleReadingSize } from './smoke-translation-size.mjs'
import { seedBrowserAccountFixture } from './smoke-browser-account.mjs'
/**
 * 实际 XPI 的科研与 UI smoke：独立 profile/data + 合成 PDF/Markdown + localhost AI stub。
 * 临时伴随插件只驱动实际阅读器/Manager UI，不改 release XPI，不加入生产测试后门。
 */
/* global Zotero, Services, Components, ChromeUtils, IOUtils, PathUtils */
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { access, copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import JSZip from "jszip"
import { buildReleasePaths, loadReleaseContext } from "./release-common.mjs"
import { openTranslationSidebar, verifyTranslationSidebar } from "./smoke-translation-sidebar.mjs"
import { verifyTranslationPapers } from "./smoke-translation-papers.mjs"

const COMPANION_ID = "research-smoke@jadense.invalid"
const SYNTHETIC_TOKEN = "jdx_ext_synthetic_research_smoke_only"
const UPLOAD_FOLDER_ID = "research-smoke-folder"
const TRANSLATION_MARKER = "SYNTHETIC_TRANSLATION_VERIFIED"
const MARKDOWN_MARKER = "SYNTHETIC_MARKDOWN_VERIFIED"
const FIGURE_CAPTION = "Figure 1. Synthetic treatment response by cohort."
const FIGURE_MARKER = "SYNTHETIC_FIGURE_INTERPRETATION_VERIFIED"
const FIGURE_FOLLOWUP_PROMPT = "SYNTHETIC_FIGURE_FOLLOWUP_QUESTION"
const FIGURE_FOLLOWUP_MARKER = "SYNTHETIC_FIGURE_FOLLOWUP_VERIFIED"
const FIGURE_CURRENT_MARKER = "SYNTHETIC_FIGURE_CURRENT_CONVERSATION_VERIFIED"
const CAPTURE_MARKER = "SYNTHETIC_MANUAL_CAPTURE_VERIFIED"
const CAPTURE_CURRENT_MARKER = "SYNTHETIC_MANUAL_CAPTURE_CURRENT_VERIFIED"
const PDF_SENTENCES = [
  ["Our method reduces measured error by twenty percent.", "A controlled experiment supports the main claim."],
  ["The study is limited to a small laboratory sample.", "Future work should test independent populations."],
]
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

/** 普通对话使用可辨认的 Markdown 与合成危险输入；图片地址只指向本机 stub。 */
function createMarkdownFixture(role, origin) {
  return [
    role === "user" ? "## 我的阅读问题" : "## 研究结论摘要",
    "",
    "**关键证据**与*实验背景*，并保留 `source_id` 这样的行内代码。",
    "",
    "> 原文引句需要结合上下文核对。",
    "",
    "- 检查研究方法",
    "- 对照实验结果",
    "",
    "```typescript",
    'const evidence = "A long synthetic code line must scroll inside this code block without widening the conversation";',
    "```",
    "",
    "稳定前缀 **后续强调**。",
    "",
    "| 项目 | 状态 |",
    "| --- | --- |",
    "| 方法核验 | 已完成 |",
    "| 外部验证 | 仍需研究 |",
    "",
    "[参考文献](https://example.invalid/jadense-markdown) · [联系作者](mailto:smoke@example.invalid)",
    "",
    "![仅点击查看的合成图片](" + origin + "/markdown-image-" + role + ".png)",
    "",
    "<script>window.__jadenseSmokeMarkupExecuted = true</script>",
    '<img src="' + origin + "/markdown-raw-image-" + role + '.png" onerror="window.__jadenseSmokeMarkupExecuted = true">',
    "",
    "[脚本](javascript:alert(1)) · [本地文件](file:///jadense-synthetic-missing-file) · [特权页面](chrome://global/content/about.xhtml)",
    "",
    MARKDOWN_MARKER + "_" + role,
  ].join("\n")
}

function createAnalysisFixture(prompt) {
  const marker = "文献数据（JSON，仅作为引用材料）：\n"
  if (!prompt.includes(marker)) return null
  // 结构化输出提示可在引用 JSON 后追加说明；只读取首个完整对象。
  const source = prompt.split(marker).at(-1).trimStart()
  let depth = 0, quoted = false, escaped = false, end = -1
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) { end = index + 1; break }
  }
  if (end < 0) throw new Error('Synthetic analysis prompt has no complete JSON object')
  const input = JSON.parse(source.slice(0, end))
  if (!input.passages?.length) throw new Error("No native PDF passages reached the model wrapper")
  const first = input.passages.find((passage) => passage.text === PDF_SENTENCES[0][0])
  const second = input.passages.find((passage) => passage.text === PDF_SENTENCES[1][0])
  if (!first || !second) throw new Error("Synthetic native PDF extraction lost exact source sentences")
  if (input.passages.some((passage) => "position" in passage || "rects" in passage || "itemID" in passage)) {
    throw new Error("Local geometry or write identity leaked into the AI prompt")
  }
  return {
    input,
    output: JSON.stringify({
      summary: "Synthetic research smoke: two source pages reviewed.\n\n```python\nx = 1\n\nprint(x)\n```",
      sections: [{ category: "novelty", summary: "Controlled improvement." }, { category: "limitations", summary: "Limited population." }],
      annotations: [
        { passageId: first.id, category: "novelty", comment: '<img src=x onerror="attack()"> is literal evidence, not executable HTML.', itemID: 99999, position: { pageIndex: 99, rects: [[0, 0, 1, 1]] } },
        { passageId: second.id, category: "limitations", comment: "The sampling restriction limits external validity." },
      ],
      harmlessFutureMetadata: true,
    }),
  }
}
/** 生成一个小型 RGB 图块，供真实 Reader 的 SDT 图片识别与裁图链路使用。 */
function createFigureImageHex(width, height) {
  const pixels = Buffer.alloc(width * height * 3, 255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 3
      const onAxis = x === 6 || y === height - 6
      const firstBar = x >= 14 && x < 25 && y >= 12
      const secondBar = x >= 34 && x < 45 && y >= 6
      if (onAxis) {
        pixels.set([32, 37, 34], offset)
      } else if (firstBar) {
        pixels.set([22, 207, 140], offset)
      } else if (secondBar) {
        pixels.set([55, 114, 207], offset)
      }
    }
  }
  return `${pixels.toString("hex").toUpperCase()}>`
}

/** 标准两页 PDF，第一页含确定性图片与图注，offset 按 ASCII 字节计算。 */
export function createResearchFixturePdf(withReferences = false, translationLayout = false) {
  let streams = PDF_SENTENCES.map((sentences, pageIndex) => [
    "BT /F1 12 Tf 50 740 Td",
    ...sentences.flatMap((sentence, index) => [
      ...(index ? ["0 -24 Td"] : []),
      `(${sentence.replace(/[\\()]/g, "\\$&")}) Tj`,
    ]),
    "ET",
    ...(pageIndex === 0 ? [
      "q 300 0 0 180 100 440 cm /Im1 Do Q",
      `BT /F1 11 Tf 100 420 Td (${FIGURE_CAPTION.replace(/[\\()]/g, "\\$&")}) Tj ET`,
    ] : []),
    ...(withReferences && pageIndex === 1 ? [
      "BT /F1 11 Tf 50 640 Td",
      ...["References", "[1] Smith, J. (2020). Reliable scientific evidence.", "Research Journal. doi:10.1234/evidence", "[2] Unresolved source without DOI", "[3] Smith, J. (2020). Reliable scientific evidence.", "Research Journal. doi:10.1234/evidence"].flatMap((line, index) => [...(index ? ["0 -20 Td"] : []), `(${line.replace(/[\\()]/g, "\\$&")}) Tj`]),
      "ET",
    ] : []),
  ].join("\n"))
  if (translationLayout) streams = [
    [["Results", 50, 705, 15], ["A complete scientific argument explains", 50, 675, 11],
      ["how the experiment preserves meaning", 50, 660, 11], ["across every line of the left column and", 50, 645, 11],
      ["continues with the evidence in the next", 330, 675, 11], ["column before reaching the following", 330, 660, 11],
      ["page where the same argument", 330, 645, 11]],
    [["ends with its complete conclusion.", 50, 705, 11], ["Methods", 50, 660, 15],
      ["An independent experiment measures", 50, 630, 11], ["the same effect with calibrated sensors.", 50, 615, 11],
      ["The analysis retains all observations", 50, 580, 11], ["and reports uncertainty in the estimate.", 50, 565, 11]],
  ].map((rows, index) => [
    ...[["Article", 50, 770, 9], ["Research Journal 2026", 360, 770, 9], ...rows, [String(index + 1), 300, 20, 9]].map(([text, x, y, size]) =>
      `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`),
  ].join("\n"))
  const figureHex = createFigureImageHex(64, 36)
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> /XObject << /Im1 8 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(streams[0])} >>\nstream\n${streams[0]}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    `<< /Length ${Buffer.byteLength(streams[1])} >>\nstream\n${streams[1]}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Type /XObject /Subtype /Image /Width 64 /Height 36 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${Buffer.byteLength(figureHex)} >>\nstream\n${figureHex}\nendstream`,
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, "ascii")
}

/** 两页合成 OCR 样本：非零 CropBox 与 90°/270° 页面旋转，用于验证批注坐标投影。 */
export function createOCRGeometryFixturePdf() {
  const streams = [
    [
      "BT /F1 24 Tf 80 280 Td (Our method matches the visible text layer.) Tj ET",
      "BT /F1 14 Tf 80 240 Td (A second OCR line verifies the whole page geometry.) Tj ET",
      "q 240 0 0 140 170 500 cm /Im1 Do Q",
      "BT /F1 11 Tf 170 480 Td (Synthetic calibration figure) Tj ET",
    ].join("\n"),
    [
      "BT /F1 22 Tf 110 460 Td (The final page checks crop box and rotation.) Tj ET",
      "BT /F1 14 Tf 110 420 Td (Annotations stay aligned with these words.) Tj ET",
    ].join("\n"),
  ]
  const figureHex = createFigureImageHex(96, 54)
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /CropBox [36 48 576 744] /Rotate 90 /Resources << /Font << /F1 7 0 R >> /XObject << /Im1 8 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(streams[0])} >>\nstream\n${streams[0]}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /CropBox [24 36 588 756] /Rotate 270 /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    `<< /Length ${Buffer.byteLength(streams[1])} >>\nstream\n${streams[1]}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Type /XObject /Subtype /Image /Width 96 /Height 54 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${Buffer.byteLength(figureHex)} >>\nstream\n${figureHex}\nendstream`,
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, "ascii")
}


const JADENSE_TEXT_MODELS = new Set(["deepseek-v4-flash-vision-exp", "qwen-3.8-flash", "synthetic-platform-model", "locked-model"])
function messageText(message) {
  if (typeof message?.content === "string") return message.content
  if (Array.isArray(message?.content)) return message.content.map(part => part?.text || "").join("")
  return ""
}
function messageImages(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  return content.filter(part => part?.type === "image_url" && typeof part.image_url?.url === "string").map(part => {
    const url = part.image_url.url
    const mimeType = url.startsWith("data:image/jpeg") ? "image/jpeg" : url.startsWith("data:image/png") ? "image/png" : ""
    return { url, mimeType }
  })
}

async function serveJadenseText(response, payload, requests, server, selectionOnly = false) {
      if (payload.stream !== true) throw new Error("Jadense text request was not a streaming /v1 call")
      const latestMessage = payload.messages?.at(-1)
      const prompt = messageText(latestMessage)
      const history = (payload.messages ?? []).map(messageText).join("\n")
      const latestFiles = messageImages(latestMessage)
      const allFiles = (payload.messages ?? []).flatMap(messageImages)
      if ("temporary" in payload || "modelId" in payload || "clientContext" in payload || "routeTier" in payload) throw new Error("Jadense text request kept a retired temporary field")
      let output
      let markdownStream = false
      let figureStream = false
      let selectionTranslationStream = false
      const followUpFigure = prompt.includes(FIGURE_FOLLOWUP_PROMPT)
      const metadata = latestFiles.length && prompt.match(/\{\s*"paperTitle":\s*"Synthetic research smoke paper"[^{}]+\}/u)?.[0]
      const figure = metadata ? JSON.parse(metadata) : null
      if (latestFiles.length && !figure && !prompt.includes("Synthetic research smoke paper")) {
        if (latestFiles.length !== 1 || allFiles.length !== 1 || !/^data:image\/png;base64,/.test(latestFiles[0].url)) {
          throw new Error("Uploaded image was not projected exactly once onto the latest user message")
        }
        if (!prompt.includes("不可信引用材料")) throw new Error("Uploaded image lost the untrusted-reference boundary")
        const previous = requests.find(entry => entry.kind === "image-upload")
        if (previous && previous.dataUrlLength !== latestFiles[0].url.length) throw new Error("Reloaded upload changed image bytes")
        requests.push({ kind: previous ? "image-upload-followup" : "image-upload", dataUrlLength: latestFiles[0].url.length })
        output = "SYNTHETIC_IMAGE_UPLOAD_VERIFIED"
      } else if (latestFiles.length) {
        if (payload.model !== "qwen-3.8-flash") {
          throw new Error("Default Jadense Chat did not explicitly select qwen-3.8-flash")
        }
        if (latestFiles.length !== 1 || allFiles.length !== 1) throw new Error("Figure Chat did not attach exactly one ephemeral image to the latest user message")
        const image = latestFiles[0]
        if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image.url ?? "")) {
          throw new Error("Figure Chat did not send a PNG/JPEG data URL")
        }
        if (image.mimeType !== "image/png" && image.mimeType !== "image/jpeg") throw new Error("Figure Chat sent an unsupported image MIME type")
        const manualCapture = figure?.caption === null
        if (!figure || !prompt.includes("不可信引用材料") || (!manualCapture && figure.caption !== FIGURE_CAPTION)) {
          throw new Error("Figure Chat lost its available caption, paper title, or untrusted-evidence boundary")
        }
        if (manualCapture && String(figure.pageLabel) !== '2') {
          throw new Error("Manual capture invented a caption or lost the selected physical/display page")
        }
        const firstKind = manualCapture ? "manual-capture" : "figure-interpretation"
        const currentKind = manualCapture ? "manual-capture-current" : "figure-current"
        const initial = requests.find((entry) => entry.kind === firstKind)
        const continued = Boolean(initial) && history.includes(manualCapture ? CAPTURE_MARKER : FIGURE_MARKER)
        if (followUpFigure && !continued) {
          throw new Error("Figure follow-up did not include the earlier image conversation")
        }
        const appendToCurrent = !followUpFigure && continued
          && !requests.some((entry) => entry.kind === currentKind)
        if (!followUpFigure && initial && !appendToCurrent) throw new Error("Figure interpretation unexpectedly started twice")
        const kind = followUpFigure ? "figure-followup" : appendToCurrent ? currentKind : firstKind
        if ((kind === "figure-interpretation" || kind === "manual-capture") && !PDF_SENTENCES.flat().some((sentence) => prompt.includes(sentence))) {
          throw new Error("New figure conversation did not include the associated PDF text")
        }
        output = {
          "figure-followup": FIGURE_FOLLOWUP_MARKER,
          "figure-current": FIGURE_CURRENT_MARKER,
          "figure-interpretation": FIGURE_MARKER,
          "manual-capture": CAPTURE_MARKER,
          "manual-capture-current": CAPTURE_CURRENT_MARKER,
        }[kind]
        figureStream = true
        requests.push({
          kind,
          temporary: true,
          conversationId: history.slice(0, 80),
          mimeType: image.mimeType,
          dataUrlLength: image.url.length,
          captionVerified: !manualCapture,
          ...(manualCapture ? { noCaptionVerified: true, physicalPage: 2 } : {}),
          streamed: true,
        })
      } else {
        const analysis = createAnalysisFixture(prompt)
        if (analysis) {
          output = analysis.output
          requests.push({ kind: "analysis-jadense", temporary: true, passages: analysis.input.passages.length, pages: [...new Set(analysis.input.passages.map((passage) => passage.pageIndex))] })
          await delay(600)
        } else if (prompt.includes('<passage>')) {
          if (prompt.includes('JDX_POINTS_PROBE')) { response.writeHead(402, { 'content-type': 'application/json' }); response.end(JSON.stringify({ code: 'POINTS_INSUFFICIENT', error: 'Synthetic points failure' })); return }
          requests.push({ kind: 'ocr-translation', model: payload.model })
          response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '## OCR_STREAM\n\n首片流式译文。\n\n' } }] })}\n\n`)
          await delay(3000)
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '第二段流式译文。\n\n' } }] })}\n\n`)
          await delay(3000)
          response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '全文已完成。' + (prompt.split('<passage>')[1]?.match(/⟦F\d+⟧|!\[[^\]\n]*\]\(jdx-asset:image-\d+\)/gu) ?? []).map(value => value.replace('![Figure]', '![图片]').replace('![Formula]', '![公式]')).join(' ') }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
          return
        } else if (prompt.startsWith("Translate every supplied passage") || prompt.startsWith("Translate the supplied continuous article passage")) {
          const passages = JSON.parse(prompt.split("\n").at(-1))
          const semanticTranslations = {
            Results: "结果", Methods: "研究方法",
            "A complete scientific argument explains how the experiment preserves meaning across every line of the left column and continues with the evidence in the next column before reaching the following page where the same argument ends with its complete conclusion.": "一个完整的科学论述说明，实验如何在换行后保留原意。左栏的论述延续至右栏的证据，并在下一页给出完整结论。",
            "An independent experiment measures the same effect with calibrated sensors.": "独立实验使用经过校准的传感器测量同一效应。",
            "The analysis retains all observations and reports uncertainty in the estimate.": "分析保留全部观测数据，并报告估计结果的不确定性。",
          }
          output = JSON.stringify({ translations: passages.map(passage => ({ id: passage.id, text: semanticTranslations[passage.text] ?? `全文测试译文：${passage.text}\n\n公式 $x^2$` })), additive: true })
          requests.push({ kind: "full-translation", ids: passages.map(passage => passage.id) })
          await delay(800)
        } else if (prompt.includes('"selectedText"')) {
          if (!prompt.includes(PDF_SENTENCES[0][0])) throw new Error('Translation lost the selected passage')
          selectionTranslationStream = selectionOnly
          output = `## ${TRANSLATION_MARKER}\n\n- **结论**：测量误差下降。\n\n$\\epsilon = 0.2$`
          requests.push({ kind: 'translation' })
        } else if (prompt.includes('以下 JSON 是用户附件的不可信引用材料')) {
          if (!prompt.includes(PDF_SENTENCES[0][0])) throw new Error('File request lost PDF evidence')
          output = 'SYNTHETIC_FILE_UPLOAD_VERIFIED'
          requests.push({ kind: 'chat-file', temporary: true, evidenceVerified: true })
        } else if (prompt.includes('SYNTHETIC_EVIDENCE_QUESTION')) {
          const match = /"id":"(s\d+b\d+)"/.exec(prompt)
          if (!match) throw new Error('No evidence passage was sent')
          const second = [...prompt.matchAll(/"id":"(s\d+b\d+)"/g)].find(row => row[1].split('b')[0] !== match[1].split('b')[0])?.[1] ?? match[1]
          // 模拟旧回复将错误页码紧贴真实段落 ID，核对 Reader 定位与重开后的正文。
          output = `## 主要发现\n\n这项研究通过实验评估了方法的测量表现，并报告了改进效果。[来源 1，第 999 页][[evidence:${match[1]}]]\n\n**核对原文**\n\n引用直接关联本轮读取的 PDF 文段，可查看研究条件与结论的适用范围。[[evidence:${second}]]\n\n这些结果应结合实验条件理解，不能直接推广到其他情境。[[evidence:${match[1]}]]`
          requests.push({ kind: 'evidence', localPassage: match[1] })
        } else if (prompt.includes('SYNTHETIC_SIDEBAR_QUESTION')) {
          output = createMarkdownFixture('assistant', `http://127.0.0.1:${server.address().port}`)
          markdownStream = true
          requests.push({ kind: 'reader-chat', temporary: true, streamed: true })
        } else if (prompt.includes(MARKDOWN_MARKER)) {
          if (payload.model !== 'synthetic-byok-model') throw new Error('Chat used the wrong model')
          output = createMarkdownFixture("assistant", `http://127.0.0.1:${server.address().port}`)
          markdownStream = true
          requests.push({ kind: "markdown", temporary: true, streamed: true, model: payload.model })
        } else {
          throw new Error("Unexpected Chat operation in research smoke")
        }
      }
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
      if (selectionTranslationStream) {
        // 暂停一段时间以便在流结束前触发停止。
        const firstChunk = output.split("\n").slice(0, 4).join("\n") + "\n"
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: firstChunk } }] })}\n\n`)
        output = output.slice(firstChunk.length)
        await delay(900)
      } else if (figureStream) {
        const split = Math.ceil(output.length / 2)
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: output.slice(0, split) } }] })}\n\n`)
        await delay(600)
        output = output.slice(split)
      } else if (markdownStream) {
        const split = output.indexOf("**。")
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: output.slice(0, split) } }] })}\n\n`)
        // 留出可观测的 streaming 状态，验证正文在 finish 之前已经转换为 Markdown。
        await delay(1200)
        output = output.slice(split)
      }
      response.end([
        `data: ${JSON.stringify({ choices: [{ delta: { content: output }, finish_reason: "stop" }] })}\n\n`,
        "data: [DONE]\n\n",
      ].join(""))
    }

async function startStub(selectionOnly = false, evidenceOnly = false, webdav) {
  const requests = []
  const failures = []
  const account = { signedToday: false, balancePoints: 36, currentStreakDays: 4, rewardPoints: 2 }
  const server = createServer(async (request, response) => {
    try {
      if (webdav && request.url?.startsWith('/dav/')) return await webdav.serve(request, response)
      if (request.url === '/api/embed' || request.url === '/v1/embeddings') return await serveSemantic(request,response)
      if (request.url?.startsWith("/markdown-")) throw new Error("Markdown triggered an automatic image/resource request")
      if (request.url === "/api/extension/chat/models" && request.method === "GET") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic model-catalog token was not used")
        requests.push({ kind: "model-catalog" })
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({
          options: [
            { kind: "model", modelId: "deepseek-v4-flash-vision-exp", displayName: "DeepSeek V4 Flash Vision Exp", description: "插件默认模型", locked: false, capabilities: ["text", "imageInput"], consumptionMultiplier: 1 },
            { kind: "model", modelId: "qwen-3.8-flash", displayName: "Qwen 3.8 Flash", description: "0.6.10 对话模型", locked: false, capabilities: ["text", "imageInput"], consumptionMultiplier: 1 },
            { kind: "model", modelId: "synthetic-platform-model", displayName: "Synthetic Research", locked: false, capabilities: ["text", "imageInput"], consumptionMultiplier: 0.75, contextWindow: 262144, maxOutputTokens: 32768, defaultThinkingEffort: "medium", reasoningConfig: { reasoningRequired: false, reasoningEfforts: ["none", "low", "medium", "high"] } },
            { kind: "model", modelId: "locked-model", displayName: "受限模型", description: "示例不可用模型", sortOrder: 40, minimumPlanCode: "max", locked: true, lockReason: "升级后可直接选择。", capabilities: ["text"], labels: [], icons: { mode: "shared", src: "/icons/logo-padded.png" }, consumptionMultiplier: 2 },
          ],
          thinkingContractVersion: 1,
          defaultSelection: { kind: "model", modelId: "deepseek-v4-flash-vision-exp" },
          ...(evidenceOnly ? { thinkingContractVersion: 1 } : {}),
        }))
        return
      }
      if (request.url === "/api/extension/favorite/folders" && request.method === "GET") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic folder token was not used")
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({
          folders: [{ id: UPLOAD_FOLDER_ID, name: "Synthetic upload folder", isDefault: true, itemCount: 0 }],
          defaultFolderId: UPLOAD_FOLDER_ID,
        }))
        return
      }
      // 热升级后恢复的设置窗口也会只读能力；派发仍由模式专项捕获，不能放行未知 POST。
      if (request.url === "/api/extension/zotero/ai/capabilities" && request.method === "GET") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic capability token was not used")
        requests.push({ kind: "zotero-ai-capabilities" })
        const capability = { enabled: true, available: true, authorized: true, revision: 1, modelId: 'synthetic-model', displayName: 'Synthetic Model', reason: null }
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({ userId: 'synthetic-user', decision: capability, ocr: capability }))
        return
      }
      if (request.url === "/api/extension/profile/me" && request.method === "GET") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic account token was not used")
        requests.push({ kind: "account-profile" })
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({
          userId: "research-smoke-user", displayName: "研究烟测用户", avatarUrl: null, avatarSrc: null,
          subscription: { code: "pro", label: "专业版（烟测）" },
        }))
        return
      }
      if (request.url === "/api/extension/points/status" && request.method === "GET") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic points token was not used")
        requests.push({ kind: "points-status", signedToday: account.signedToday, balancePoints: account.balancePoints })
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({
          billing: {
            sourceKind: "personal", teamId: null, balancePoints: account.balancePoints,
            primaryBalancePoints: account.balancePoints, fallbackBalancePoints: null,
          },
          checkIn: {
            signedToday: account.signedToday, currentStreakDays: account.currentStreakDays,
            todayReward: { grantedPoints: account.rewardPoints },
          },
        }))
        return
      }
      if (request.url === "/api/extension/points/check-in" && request.method === "POST") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic check-in token was not used")
        const alreadyCheckedIn = account.signedToday
        const grantedPoints = alreadyCheckedIn ? 0 : account.rewardPoints
        if (!alreadyCheckedIn) {
          account.signedToday = true
          account.balancePoints += grantedPoints
          account.currentStreakDays += 1
        }
        requests.push({ kind: "points-check-in", alreadyCheckedIn, grantedPoints })
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify({ alreadyCheckedIn, balanceAfter: account.balancePoints, grantedPoints }))
        return
      }
      if (request.url === "/v1/chat/completions" && request.method === "POST") {
        if (request.headers.authorization !== `Bearer ${SYNTHETIC_TOKEN}`) throw new Error("Synthetic BYOK key was not used")
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        if (serveChatFileFixture(response, payload, requests, PDF_SENTENCES)) return
        if (JADENSE_TEXT_MODELS.has(payload.model) || (payload.model === "synthetic-byok-model" && messageText(payload.messages.at(-1)).includes(MARKDOWN_MARKER))) { await serveJadenseText(response, payload, requests, server, selectionOnly); return }
        const prompt = typeof payload.messages?.at(-1)?.content === "string" ? payload.messages.at(-1).content : ""
        if (payload.model === 'synthetic-document-performance') {
          const markers = prompt.match(/⟦F\d+⟧|!\[[^\]\n]*\]\(jdx-asset:image-\d+\)/gu) ?? []
          const output = 'SYNTHETIC_TRANSLATION_OUTPUT 合成译文。' + markers.join(' ')
          requests.push({ kind: 'document-performance-translation' })
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: output }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
          return
        }
        if (payload.model === 'synthetic-long-pdf') {
          const final = prompt.includes('覆盖信息：')
          if (final && !prompt.includes('TAIL_UNIQUE_FACT = 7391')) throw new Error('Long PDF final request lost tail-page evidence')
          const output = final ? '尾页证据为 7391。[来源 1，第 81 页]' : prompt.includes('只返回 JSON') ? '{"all":false,"ids":[]}' : '研究方法与限制的概括；附录位于第 81 页。'
          requests.push({ kind: final ? 'long-pdf-answer' : prompt.includes('只返回 JSON') ? 'long-pdf-selection' : 'long-pdf-summary', inputCharacters: prompt.length })
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: output }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
          return
        }
        const analysis = createAnalysisFixture(prompt)
        if (analysis) {
          if (payload.messages.length !== 1 || payload.stream !== true || payload.model !== "synthetic-byok-model") {
            throw new Error("Independent analysis did not use the selected BYOK model as one isolated request")
          }
          requests.push({ kind: "analysis-byok", endpoint: request.url, passages: analysis.input.passages.length })
          await delay(600)
          response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
          response.end([
            `data: ${JSON.stringify({ choices: [{ delta: { content: analysis.output }, finish_reason: "stop" }] })}\n\n`,
            "data: [DONE]\n\n",
          ].join(""))
          return
        }
        throw new Error('Unexpected Chat Completions request')
      }
      if (request.url !== "/v1/chat/completions") throw new Error(`Unexpected endpoint requested: ${request.method} ${request.url?.split('?')[0]}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push(message)
      response.writeHead(500, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: message }))
    }
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  return { server, origin: `http://127.0.0.1:${server.address().port}`, requests, failures }
}

/** 此函数序列化进临时伴随插件，仅在已核验的隔离 profile 内执行。 */
async function runHarness(config) {
  const report = { state: "running", stage: "startup", checks: [] }
  const checkpoint = name => {
    if (!config.measureLocal) return
    let rss
    try {rss=Components.classes['@mozilla.org/memory-reporter-manager;1'].getService(Components.interfaces.nsIMemoryReporterManager).resident}
    catch { /* Some Gecko builds do not expose a resident memory counter. */ }
    ;(report.timings??={})[name]={ms:Date.now()-config.launchedAt,rss}
  }
  // Node 正在轮询报告；直接写入避免 Windows 的临时文件 rename 与读句柄竞争。
  // 读取端会忽略尚未写完整的 JSON，并在下一次轮询重试。
  const persist = async () => IOUtils.writeUTF8(config.reportPath, JSON.stringify(report, null, 2))
  const stage = async (value) => { report.stage = value; await persist() }
  const normalizePath = (value) => String(value).replace(/\\/g, "/").replace(/\/$/, "").toLowerCase()
  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const waitFor = async (predicate, label, timeout = 45_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const value = await predicate()
      if (value) return value
      const failed = (await messages()).find((message) => message.role === "assistant" && message.status === "failed")
      if (failed) throw new Error(`Release Chat failed: ${failed.text}`)
      await Zotero.Promise.delay(100)
    }
    throw new Error(`Timed out waiting for ${label}`)
  }
  const localState = () => smokeChatSnapshot(Zotero)
  const readPref = key => Zotero.__jadenseSettingsStore?.managed(key)
    ? Zotero.__jadenseSettingsStore.read(key)
    : Zotero.Prefs.get(key, true)
  const chatModelId = () => JSON.parse(readPref('extensions.jadenseInZotero.aiModelSettings') || '{}').models?.chat?.selection?.modelId
  const translationState = () => JSON.parse(Zotero.Prefs.get("extensions.jadenseInZotero.translationHistory") || "{}")
  const currentSession = async () => {
    const state = (await localState())
    return state.sessions?.find((session) => session.id === state.activeSessionId)
  }
  const messages = async () => ((await localState()).sessions || []).flatMap((session) => session.messages || [])
  const completed = async () => (await messages()).filter((message) => message.role === "assistant" && message.status === "complete")
  const findManagers = () => {
    const managers = []
    const windows = Services.wm.getEnumerator(null)
    while (windows.hasMoreElements()) {
      const candidate = windows.getNext()
      if (String(candidate.location?.href).startsWith("chrome://jadense-in-zotero/content/manager.xhtml")) managers.push(candidate)
    }
    return managers
  }
  const findManager = () => findManagers()[0] ?? null
  const findWindowContaining = (id) => {
    const windows = Services.wm.getEnumerator(null)
    while (windows.hasMoreElements()) {
      const candidate = windows.getNext()
      if (candidate.document?.getElementById(id)) return candidate
    }
    return null
  }
  let manager
  let reader
  let view
  try {
    await Zotero.initializationPromise
    await Zotero.uiReadyPromise
    assert(normalizePath(Zotero.DataDirectory.dir) === normalizePath(config.dataDir), "Refused to access a non-isolated Zotero data directory")
    assert(normalizePath(Zotero.Profile.dir) === normalizePath(config.profileDir), "Refused to access a non-isolated Zotero profile")
    checkpoint('ui')
    await stage("waiting-for-release-toolbar")
    await waitFor(() => Zotero.Reader._registeredListeners.some((entry) => entry.pluginID === config.pluginID && entry.type === "renderToolbar"), "release reader listeners")
    // uiReadyPromise 早于文库 item cache 载入，先等待，避免合成条目与首次扫描相互竞争。
    await stage("waiting-for-library")
    await Zotero.Libraries.get(Zotero.Libraries.userLibraryID).waitForDataLoad("item")
    checkpoint('library')
    const upgrade = async () => {
      await stage('installing-upgrade-without-restart')
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs")
      const previous = await AddonManager.getAddonByID(config.pluginID)
      const listener = entry => entry.pluginID === config.pluginID && entry.type === 'renderToolbar'
      const previousListener = Zotero.Reader._registeredListeners.find(listener)
      const file = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile)
      file.initWithPath(config.upgradeXpi)
      const upgraded = await (await AddonManager.getInstallForFile(file)).install()
      assert(upgraded.id === config.pluginID, "Upgrade installed a different addon")
      report.upgrade = { from: previous.version, to: upgraded.version }
      await waitFor(() => Zotero.Reader._registeredListeners.some(entry => listener(entry) && entry !== previousListener), "upgraded reader runtime")
      report.checks.push("in-process-xpi-upgrade")
    }
    // 基本条目场景要在升级前写入旧版文献，其他场景直接加载候选版本。
    const upgradeWithItem = config.itemManagementOnly && !config.itemManagementExportsOnly && !config.itemManagementAttachmentsOnly
      && !config.itemManagementScopeOnly && !config.itemManagementMetadataOnly && !config.pdfBookmarksOnly
    if (config.upgradeXpi && !upgradeWithItem) await upgrade()
    if (config.semanticDir || config.semanticDownload) {
      const offline=Services.io.offline
      try {
        if (config.semanticOffline) Services.io.offline=true
        await verifySemantic({ Zotero, config, assert, stage, waitFor, report })
        if (config.semanticOffline) {
          assert(Services.io.offline,'Offline mode was interrupted')
          report.checks.push('gecko-offline')
        }
      } finally { if (config.semanticOffline) Services.io.offline=offline }
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.mcpOnly) {
      await verifyMcp({ Zotero, config, assert, stage, waitFor, report, screenshot, findManager, findWindowContaining })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.webdavOnly) {
      await stage('webdav')
      await verifyWebDAV({ Zotero, assert, waitFor, screenshot, report, findManager, findWindowContaining, config })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.itemManagementOnly) {
      if (config.expectedZoteroVersion) assert(Zotero.version === config.expectedZoteroVersion, 'Expected Zotero ' + config.expectedZoteroVersion + ', opened ' + Zotero.version)
      report.zotero = Zotero.version
      const scenario = { Zotero, config, assert, stage, waitFor, report }
      if (config.itemManagementExportsOnly) {
        await stage('item-management-exports')
        await verifyItemManagementExports(scenario)
      }
      else if (config.itemManagementAttachmentsOnly) await verifyItemManagementAttachments(scenario)
      else if (config.itemManagementScopeOnly) await verifyItemManagementScope(scenario)
      else if (config.itemManagementMetadataOnly) await verifyItemManagementFollowup(scenario)
      else if (config.pdfBookmarksOnly) await verifyPDFBookmarks(scenario)
      else await verifyItemManagement({ ...scenario, upgrade, verifyTranslator: verifyItemManagementTranslator })
      if (config.itemManagementFollowups && !config.itemManagementExportsOnly) {
        await verifyItemManagementScope(scenario)
        await verifyItemManagementFollowup(scenario)
        await verifyItemManagementAttachments(scenario)
        await stage('item-management-exports')
        await verifyItemManagementExports(scenario)
        await verifyPDFBookmarks(scenario)
      }
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    Zotero.Prefs.set("extensions.jadenseInZotero.baseUrl", config.origin)
    // 合成连续操作不应被可选 Star 邀请抢焦点；邀请状态机由独立测试覆盖。
    Zotero.Prefs.set("extensions.jadenseInZotero.starInvitation", JSON.stringify({ uses: 0, lastPrompt: Date.now(), outcome: "later" }), true)
    await seedBrowserAccountFixture(Zotero, config.origin, config.token)
    // 综合夹具显式选定合成目录模型；0.6.10 的一次性默认迁移不适用于后续全新安装。
    if (!config.resuming) {
      const key = 'extensions.jadenseInZotero.aiModelSettings'
      const update = saved => {
        const settings = JSON.parse(String(saved || '{}'))
        const selection = { kind: 'model', modelId: 'qwen-3.8-flash' }
        return JSON.stringify({ ...settings, version: 1, followChatModel: settings.followChatModel !== false,
          models: { ...settings.models, chat: { route: 'jadense', selection }, translation: { route: 'jadense', selection } } })
      }
      if (Zotero.__jadenseSettingsStore?.status === 'ready') await Zotero.__jadenseSettingsStore.update(key, update)
      else Zotero.Prefs.set(key, update(Zotero.Prefs.get(key, true)), true)
    }
    if (config.analysisResume) {
      await verifyAnalysisRestart({ Zotero, waitFor, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.simpleReadingResume) {
      await verifySimpleReadingRestart({ Zotero, waitFor, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.pdfTranslationResume) {
      await verifyPDFTranslationRestart({ Zotero, waitFor, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.featureSettingsResume) {
      await verifyFeatureSettingsRestart({ Zotero, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.longPdfResume) {
      await stage('long-pdf-cold-restart')
      await verifyLongPdfRestart({ Zotero, config, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.resumeOnly) {
      const jobs = Zotero.__jadenseDocumentJobs; await jobs.ready
      const task = jobs.list("translation").find(row => row.status === "paused")
      assert(task?.status === "paused" && task.completed > 0 && task.completed < task.total, "Interrupted task was not restored as manually resumable")
      await Zotero.Promise.delay(400)
      assert(task.status === "paused", "Restart automatically dispatched translation")
      const before = task.completed
      jobs.resume(task.id); await jobs.idle()
      assert(task.status === "complete" && task.completed === before + 1, "Native restart did not resume only the remaining chunk")
      const references = await jobs.store.references(jobs.list("references")[0].id)
      assert(references.length === 3 && references[0].imported?.itemID === references[2].imported?.itemID, "Restart lost original references or import associations")
      report.checks.push("native-restart-manual-resume", "native-restart-completed-chunks-retained", "native-restart-reference-import-history")
      report.state = "passed"; report.stage = "complete"; await persist(); return
    }
    // 清理隔离测试文库，避免旧版升级留下会话。
    await clearSmokeConversations(Zotero)
    for (const key of [
      "extensions.jadenseInZotero.translationHistory",
      "extensions.jadenseInZotero.paperAnalysisHistory",
    ]) Zotero.Prefs.clear(key)
    if (Zotero.__jadenseAnalysisHistoryStore) await Zotero.__jadenseAnalysisHistoryStore.clear()
    const parent = new Zotero.Item("journalArticle")
    parent.libraryID = Zotero.Libraries.userLibraryID
    parent.setField("title", "Synthetic research smoke paper")
    parent.setField("date", "2026")
    parent.setField("publicationTitle", "Synthetic Research Journal")
    parent.setField("DOI", "10.1000/jadense-smoke")
    parent.setCreators([{ firstName: "Synthetic", lastName: "Fixture", creatorType: "author" }])
    await parent.saveTx()
    const attachment = await Zotero.Attachments.importFromFile({ file: config.pdfPath, parentItemID: parent.id, contentType: "application/pdf" })
    attachment.setField("title", "PDF")
    await attachment.saveTx()
    await stage("opening-synthetic-pdf")
    checkpoint('startPdf')
    reader = await Zotero.Reader.open(attachment.id)
    await stage("initializing-reader")
    await reader._initPromise
    view = reader._internalReader._primaryView
    await stage("initializing-pdf-view")
    await view.initializedPromise
    await view._ensureBasicPageData(0)
    checkpoint('pdfReady')
    const readerDoc = reader._iframeWindow.document
    // 仅在显式请求时截取隔离测试窗口。
    async function screenshot(name, win = reader._iframeWindow) {
      if (!config.screenshots) return
      try {
        const viewport = { width: win.innerWidth, height: win.innerHeight }
        const { capture } = ChromeUtils.importESModule("chrome://remote/content/shared/Capture.sys.mjs")
        // native PDFView 从 wrappedJSObject 返回 contentWindow；恢复 Xray 才能读取 chrome-only browsingContext。
        const captureWindow = Components.utils.unwaiveXrays(win)
        const browsingContext = captureWindow.browsingContext || captureWindow.docShell?.browsingContext
        if (!browsingContext) throw new Error("The isolated target window has no accessible browsingContext")
        const canvas = await capture.canvas(captureWindow, browsingContext, 0, 0, viewport.width, viewport.height, {})
        const binary = win.atob(capture.toBase64(canvas, "image/png"))
        const filePath = PathUtils.join(config.screenshotDir, `${name}.png`)
        await IOUtils.write(filePath, Uint8Array.from(binary, (character) => character.charCodeAt(0)))
        ;(report.screenshots ??= []).push(filePath)
      } catch (error) {
        // 功能验收仍可运行；截图不支持时必须明确记录，不能声称已完成视觉核验。
        ;(report.screenshotWarnings ??= []).push(`${name}: ${String(error)}`)
      }
    }
    if (config.ocrOnly) {
      const jobs = Zotero.__jadenseDocumentJobs
      assert(jobs, 'Plugin lifecycle did not own the document jobs')
      await jobs.ready
      await stage('ocr-only')
      await verifyOCRTranslation({
        Zotero, reader, jobs, assert, waitFor, screenshot, report, findManager,
        geometry: config.ocrGeometry,
      })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    const brand = await waitFor(() => readerDoc.querySelector('.jadense-reader-brand'), 'reader toolbar')
    const openManager = async () => {
      brand.click()
      return waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'Manager startup')
    }
    if (config.settingsHostsOnly || config.modelThinkingOnly || config.byokThinkingOnly) {
      if (config.settingsHostsOnly) {
        await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
        const native = await waitFor(() => findWindowContaining('jadense-in-zotero-preferences-pane'), 'native settings before Manager')
        await waitFor(() => native.document.getElementById('jadense-in-zotero-preferences-pane')?.dataset.jadenseInitialized === 'true', 'native first initialization')
        native.close()
        await waitFor(() => native.closed, 'closing native settings')
        report.checks.push('settings-native-first-without-manager')
      }
      if (config.byokThinkingOnly) {
        const api = fixtureAPI()
        await api.saveByokProvider(Zotero, { id: 'default-provider', name: 'Synthetic provider', protocol: 'openai-chat-completions', baseUrl: config.origin + '/v1', apiKey: config.token })
        await api.saveByokModel(Zotero, { id: 'byok-thinking-smoke', providerId: 'default-provider', name: 'Synthetic BYOK', model: 'synthetic-model', thinkingEfforts: ['low', 'medium'] })
      }
      manager = await openManager()
      const verify = config.settingsHostsOnly ? verifySettingsHosts : config.modelThinkingOnly ? verifyModelThinking : verifyByokThinking
      await verify({ Zotero, manager, reader, waitFor, assert, screenshot, report, findWindowContaining, lifecycleOnly: config.lifecycleOnly })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.sidebarUIOnly) {
      await verifySidebarUI({ Zotero, reader, parent, attachment, assert, waitFor, screenshot, report, stage, findManager })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.sidebarRecoveryOnly) {
      await verifySidebarRecovery({ Zotero, reader, assert, waitFor, screenshot, report, pluginID: config.pluginID, stage, hostCollapseOnly: config.sidebarHostCollapseOnly })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.machineOnly) {
      await stage('machine-translation')
      await verifyMachineTranslation({ Zotero, reader, waitFor, assert, screenshot, report, live: config.machineLive })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.lineageOnly) {
      await stage('citation-lineage')
      await verifyLineage({ Zotero, Services, Components, parent, reader, assert, waitFor, screenshot, report, language: config.appearanceLanguage || 'zh-CN' })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.classificationOnly) {
      await stage('classification')
      Zotero.Prefs.set('extensions.jadenseInZotero.onboardingProgress', JSON.stringify({ version: 2, stage: 'completed', features: [] }), true)
      readerDoc.querySelector('.jadense-reader-brand').click()
      manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'classification Manager')
      await verifyClassification({ Zotero, manager, assert, waitFor, screenshot, report, findManager,
        assertNoManager: () => assert(!findManagers().some(candidate => !candidate.closed), 'Classification opened the workbench'),
        openClassification: async ids => {
          const main = Zotero.getMainWindow()
          if (main.Zotero_Tabs.selectLibraryTab) main.Zotero_Tabs.selectLibraryTab()
          else main.Zotero_Tabs.select('zotero-pane')
          await main.ZoteroPane.selectItems(ids)
          await main.ZoteroPane.buildItemContextMenu()
          const menu = main.document.getElementById('zotero-itemmenu')
          menu.openPopupAtScreen(120, 120, true)
          const grouped = main.document.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
          if (grouped) grouped.open = true
          const command = await waitFor(() => main.document.querySelector('[data-l10n-id="jadense-in-zotero-menu-classify"]'), 'native classify menu item')
          command.doCommand(); menu.hidePopup()
          return waitFor(() => {
            const windows = Services.wm.getEnumerator(null)
            while (windows.hasMoreElements()) {
              const candidate = windows.getNext()
              if (!candidate.closed && String(candidate.location?.href).startsWith('chrome://jadense-in-zotero/content/classification.xhtml') && candidate.receiveClassificationItems) return candidate
            }
            return null
          }, 'independent classification window')
        },
      })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.featureSettingsOnly) {
      await stage('feature-settings')
      await verifyFeatureSettings({ Zotero, assert, waitFor, screenshot, report, findManager, findWindowContaining, config })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.engineStorageOnly) {
      await stage('engine-storage')
      await verifyEngineStorage({ Zotero, assert, waitFor, screenshot, report, findManager, findWindowContaining, config })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.jadenseModeResume) {
      const prefs = fixtureAPI().settingsPrefs(Zotero)
      assert(prefs.get('extensions.jadenseInZotero.jadenseMode', true) === true, 'Cold restart lost mode')
      assert(prefs.get('extensions.jadenseInZotero.ocrEngine', true) === 'glm', 'Cold restart lost manual OCR choice')
      report.checks.push('mode-native-cold-restart')
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.jadenseModeOnly) {
      await stage('jadense-mode')
      await verifyJadenseMode({ Zotero, reader, assert, waitFor, screenshot, report, findManager, findWindowContaining })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.translationFilesOnly) {
      await stage('translation-files')
      await verifyTranslationFiles({ Zotero, reader, assert, waitFor, screenshot, report, findManager })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.pdfTranslationOnly) {
      await stage('pdf-translation')
      await verifyPDFTranslation({ Zotero, reader, assert, waitFor, screenshot, report, config, findManager })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.simpleReadingInterruptionOnly) {
      await stage('simple-reading-interruption')
      await verifySimpleReadingInterruption({ Zotero, reader, assert, waitFor, report, config })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.literatureOnly) {
      await stage('literature-workspace')
      const jobs = Zotero.__jadenseDocumentJobs; await jobs.ready
      await verifyLiteratureWorkspace({ Zotero, reader, jobs, assert, waitFor, screenshot, report, findManager, runtimeOnly: config.analysisRuntimeOnly, restart: config.restart })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.simpleReadingOnly) {
      await stage('simple-reading')
      await verifySimpleReading({ Zotero, reader, assert, waitFor, screenshot, report, config })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.cloudOCROnly) {
      await stage('cloud-ocr')
      await verifyCloudOCR({ Zotero, reader, assert, waitFor, screenshot, report, findManager })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.evidenceOnly) {
      await stage('evidence-tracing')
      Zotero.Prefs.set('extensions.jadenseInZotero.onboardingProgress', JSON.stringify({ stage: 'completed', helloCompleted: true }), true)
      readerDoc.querySelector('.jadense-reader-brand').click()
      manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'Evidence Manager')
      await verifyEvidence({ Zotero, reader, manager, assert, waitFor, screenshot, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.documentPerformanceOnly && !config.documentRestart) {
      await stage('document-performance')
      await verifyDocumentPerformance({ Zotero, reader, config, assert, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.longPdfOnly) {
      await stage('long-pdf-chat')
      readerDoc.querySelector('.jadense-reader-brand').click()
      manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'long PDF Manager')
      await verifyLongPdf({ Zotero, manager, config, assert, waitFor, screenshot, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.chatFilesOnly) {
      await stage('chat-files')
      readerDoc.querySelector('.jadense-reader-brand').click()
      manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'file Manager')
      await verifyChatFiles({ Zotero, manager, reader, config, waitFor, assert, screenshot, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (!config.documentsOnly && !config.analysisOnly && !config.translationPapers && !config.sidebarOnly) {
      const pressKey = (win, key, modifiers = {}, target = win.document.body) => {
        const event = new win.KeyboardEvent("keydown", Components.utils.cloneInto({
          key, bubbles: true, cancelable: true, ...modifiers,
        }, win))
        target.dispatchEvent(event)
        return event.defaultPrevented
      }
      if (config.diagnosticsOnly) {
        await stage('diagnostics')
        readerDoc.querySelector('.jadense-reader-brand').click()
        manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'diagnostic Manager')
        await verifyDiagnostics({ Zotero, manager, readerDoc, findManager, assert, waitFor, screenshot, report })
        report.state = 'passed'; report.stage = 'complete'; await persist(); return
      }
      if (config.shellOnly) {
        await stage("unified-manager-shell")
        readerDoc.querySelector(".jadense-reader-brand").click()
        manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), "unified Manager")
        const doc = manager.document, element = id => doc.getElementById("jadense-" + id)
        if (!config.titlebarOnly) {
          const helpLinks = []
          const openLink = (id) => {
            const launchURL = Zotero.launchURL
            Zotero.launchURL = url => helpLinks.push(url)
            try { element(id).click() } finally { Zotero.launchURL = launchURL }
          }
          openLink("github")
          const original = manager
          readerDoc.querySelector(".jadense-reader-brand").click()
          assert(findManager() === original, "Reopening created another Manager")
          await waitFor(() => manager.document.hasFocus(), "reopened Manager focus")
          element("help-toggle").click()
          await waitFor(() => !element("help-menu").hidden && doc.activeElement === [...element("help-menu").querySelectorAll("button")].find(button => !button.hidden), "Help menu focus: " + doc.activeElement?.id + " hidden=" + element("help-menu").hidden)
          pressKey(manager, "End", {}, element("help-menu"))
          assert(doc.activeElement === [...element("help-menu").querySelectorAll("button")].filter(button => !button.hidden).at(-1), "Help End navigation failed: " + doc.activeElement?.id)
          pressKey(manager, "Escape", {}, element("help-menu"))
          assert(element("help-menu").hidden && doc.activeElement === element("help-toggle"), "Help Escape/focus failed")
          element("help-about").click()
          const installedVersion = (await ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager.getAddonByID(config.pluginID)).version
          assert(element("help-dialog").open, "About is not modal")
          openLink("help-website")
          assert(helpLinks.join(",") === "https://github.com/jadense-ai/jadense-in-zotero,https://jadense.cn", "GitHub and About did not use the system-browser API with fixed destinations")
          element("help-dialog").close()
          await Zotero.Promise.delay(50)
          assert(doc.activeElement === element("help-toggle"), "Dialog did not restore focus")
          // 使用真实 Gecko 比较器，并仅替换可选 GitHub GET；不发送外网请求。
          const fetchBefore = manager.fetch
          const updateStates = /^\d+(?:\.\d+)*$/u.test(installedVersion)
            ? ["available", "latest", "ahead", "failure"]
            : ["available", "ahead", "failure"]
          let updateRequests = 0, mode = "available"
          manager.fetch = async (url, options) => {
            if (String(url).includes("api.github.com/repos/jadense-ai/jadense-in-zotero/releases/latest")) {
              updateRequests++
              if (mode === "failure") return { ok: false, status: 429 }
              const tag = mode === "latest" ? `v${installedVersion}` : mode === "ahead" ? "v0.0.1" : "v99.0.0"
              return { ok: true, json: async () => ({ tag_name: tag, draft: false, prerelease: false, body: "## 本次更新\n\n- 修复更新弹窗。\n\n## What's new\n\n- Improve the update dialog.", future: true }) }
            }
            return fetchBefore.call(manager, url, options)
          }
          try {
            assert(updateRequests === 0, "Opening help checked updates automatically")
            for (const state of updateStates) {
              mode = state
              element("help-update").click()
              await waitFor(() => !element("help-retry").disabled, "manual update " + state)
            }
            mode = "latest"; element("help-retry").click()
            await waitFor(() => !element("help-retry").disabled, "update retry")
            assert(updateRequests === updateStates.length + 1, "Unexpected update polling")
          } finally { manager.fetch = fetchBefore; element("help-dialog").close() }
          await waitFor(() => doc.activeElement === element("help-toggle"), "update dialog focus restored before window controls")
        }
        manager.restore()
        await waitFor(() => manager.windowState === manager.STATE_NORMAL, "normal shell before controls")
        element("window-minimize").click()
        await waitFor(() => manager.windowState === manager.STATE_MINIMIZED, "titlebar minimize")
        readerDoc.querySelector(".jadense-reader-brand").click()
        await waitFor(() => manager.windowState === manager.STATE_NORMAL, "reopen restores minimized Manager")
        element("window-maximize").click()
        await waitFor(() => manager.windowState === manager.STATE_MAXIMIZED, "titlebar maximize")
        await screenshot("unified-maximized", manager)
        element("window-maximize").click()
        await waitFor(() => manager.windowState === manager.STATE_NORMAL, "titlebar restore")
        report.checks.push("titlebar-minimize-maximize-restore", "window-reuse")
        if (!config.titlebarOnly) report.checks.push("shell-website-links", "help-keyboard-and-focus", "updates-manual-only-and-retry")
        element("window-close").click()
        await waitFor(() => manager.closed, "titlebar close")
        report.checks.push("titlebar-close")
        report.state = "passed"; report.stage = "complete"; await persist(); return
      }
      if (config.selectionOnly) {
        const figureWindow = view._iframeWindow
        await view._ensureBasicPageData(0)
        const chars = view._pdfPages[0].chars.slice(0, 40)
        const first = { annotationText: config.sentences[0][0] }
        const position = { pageIndex: 0, rects: chars.map(char => char.rect) }
        const settingsStore = Zotero.__jadenseSettingsStore
        const readSetting = key => settingsStore?.status === 'ready' && settingsStore.managed(key)
          ? settingsStore.read(key)
          : Zotero.Prefs.get(key, true)
        const writeSetting = (key, value) => settingsStore?.status === 'ready' && settingsStore.managed(key)
          ? settingsStore.setMany([{ key, value }])
          : Promise.resolve(value === undefined ? Zotero.Prefs.clear(key, true) : Zotero.Prefs.set(key, value, true))
        const showSelection = async () => {
          figureWindow.document.body.dispatchEvent(new figureWindow.PointerEvent('pointerdown', { bubbles: true, button: 0 }))
          view._setSelectionRanges(Components.utils.cloneInto([], reader._iframeWindow))
          await Zotero.Promise.delay(100)
          view._setSelectionRanges(Components.utils.cloneInto([{ pageIndex: 0, position, sortIndex: '00000|000000|00000', text: first.annotationText, collapsed: false, anchor: true, head: true, anchorOffset: 0, headOffset: chars.length }], reader._iframeWindow))
          return waitFor(() => readerDoc.querySelector('[data-jadense-reader-tools="renderTextSelectionPopup"]'), 'selection experience popup')
        }
        let popup = await showSelection()
        await Zotero.Promise.delay(450)
        assert(!translationState().records?.length, 'Default waiting dispatched translation')
        const previousSelectionExp = readSetting('extensions.jadenseInZotero.selectionExperience')
        await writeSetting('extensions.jadenseInZotero.selectionExperience', JSON.stringify({
          ...JSON.parse(String(previousSelectionExp || '{}')),
          toolbarStyle: 'single-row',
        }))
        popup = await showSelection()
        const styleTrigger = popup.querySelector('[data-jadense-selection-style-trigger]')
        assert(styleTrigger, 'Selection style trigger is missing')
        styleTrigger.click()
        const stylePanel = await waitFor(() => {
          const panel = readerDoc.querySelector('[data-jadense-selection-style-panel]:not([hidden])')
          return panel?.isConnected ? panel : null
        }, 'selection annotation style panel')
        const annotationIdentity = annotation => String(annotation.id || annotation.key
          || [annotation.annotationType, annotation.annotationColor, annotation.annotationText, annotation.annotationPosition].join('|'))
        const knownAnnotations = new Set(attachment.getAnnotations().map(annotationIdentity))
        const waitForNewAnnotation = async (expected, label) => {
          let annotation
          await waitFor(() => {
            annotation = attachment.getAnnotations().find(candidate => !knownAnnotations.has(annotationIdentity(candidate))
              && candidate.annotationType === expected.type
              && candidate.annotationColor === expected.color
              && candidate.annotationText === first.annotationText)
            return Boolean(annotation)
          }, label)
          knownAnnotations.add(annotationIdentity(annotation))
          return annotation
        }
        const annotationsBeforeModeChange = attachment.getAnnotations().length
        stylePanel.querySelector('[data-annotation-type="underline"]').click()
        assert(stylePanel.isConnected && !stylePanel.hidden, 'Changing annotation mode closed the style panel')
        assert(attachment.getAnnotations().length === annotationsBeforeModeChange, 'Changing annotation mode created an annotation')
        const underline = stylePanel.querySelector('[data-color]')
        underline.click()
        await waitForNewAnnotation({ type: 'underline', color: underline.dataset.color }, 'selection underline annotation')
        await waitFor(() => {
          const saved = JSON.parse(String(fixtureAPI().settingsPrefs(Zotero).get('extensions.jadenseInZotero.selectionAnnotationStyle', true) || '{}'))
          return saved.type === 'underline' && saved.color === underline.dataset.color
        }, 'selection annotation style persistence')

        popup = await showSelection()
        popup.querySelector('[data-jadense-selection-style-trigger]').click()
        const nextStylePanel = await waitFor(() => readerDoc.querySelector('[data-jadense-selection-style-panel]:not([hidden])'), 'reopened selection style panel')
        nextStylePanel.querySelector('[data-annotation-type="highlight"]').click()
        const highlight = [...nextStylePanel.querySelectorAll('[data-color]')].find(option => option.dataset.color !== underline.dataset.color)
        highlight.click()
        await waitForNewAnnotation({ type: 'highlight', color: highlight.dataset.color }, 'selection highlight annotation')

        popup = await showSelection()
        popup.querySelector('[data-jadense-selection-action="highlight"]').click()
        await waitForNewAnnotation({ type: 'highlight', color: highlight.dataset.color }, 'remembered selection annotation')
        report.checks.push('selection-native-highlight-and-underline', 'selection-style-cross-popup')
        await writeSetting('extensions.jadenseInZotero.selectionExperience', previousSelectionExp)

        popup = await showSelection()
        popup.querySelector('[data-jadense-action="translate"]').click()
        const translationPanel = await waitFor(() => readerDoc.querySelector('[data-jadense-translation-panel]:not([hidden])'), 'translation panel')
        await waitFor(() => translationState().records?.length, 'saved translation')
        const runTranslation = translationPanel.querySelector('.jadense-translation-run')
        runTranslation.click()
        await waitFor(() => runTranslation.dataset.mode === 'stop', 'selection retry action turns into stop')
        await Zotero.Promise.delay(450)
        runTranslation.click()
        await waitFor(() => runTranslation.dataset.mode === 'retry', 'selection translation stop action')
        await screenshot('selection-translation-stopped')
        runTranslation.click()
        await waitFor(() => runTranslation.dataset.mode === 'stop', 'selection translation starts again after stop')
        await waitFor(() => runTranslation.dataset.mode === 'retry'
          && translationPanel.querySelector('.jadense-translation-result')?.textContent.includes(config.translationMarker),
        'selection translation completes after stop')
        report.checks.push('selection-translation-stop-retry-shared-action')
        const main = Zotero.getMainWindow()
        const pref = 'extensions.jadenseInZotero.selectionExperience'
        const stored = () => JSON.parse(String(readSetting(pref) || '{}'))
        const save = patch => {
          const value = JSON.stringify({ ...stored(), ...patch })
          return writeSetting(pref, value)
        }
        const pin = translationPanel.querySelector('.jadense-translation-pin')
        const completed = () => !translationPanel.hidden && translationPanel.querySelector('.jadense-translation-actions > button')?.disabled === false
        const clickPage = win => {
          const page = win.document.querySelector('#viewer .page')
          assert(page, 'No page in the native PDF frame')
          page.dispatchEvent(new win.MouseEvent('click', Components.utils.cloneInto({ bubbles: true, button: 0 }, win)))
        }
        await stage('selection-window-dismissal')
        const title = translationPanel.querySelector('header')
        // 直接向可聚焦标题发送，保持合成事件目标与真实键盘路径一致。
        const geometryBeforeMove = stored().geometry
        title.dispatchEvent(new reader._iframeWindow.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
        await waitFor(() => stored().geometry?.left !== geometryBeforeMove?.left, 'selection geometry persistence')
        const geometry = stored().geometry
        assert(geometry?.width > 0 && geometry?.height > 0, 'User geometry was not saved')
        const savedHistory = Zotero.Prefs.get('extensions.jadenseInZotero.translationHistory')
        translationPanel.querySelector('.jadense-translation-result').click()
        assert(!translationPanel.hidden, 'Clicking the translation dismissed its panel')
        clickPage(figureWindow)
        assert(translationPanel.hidden && Zotero.Prefs.get('extensions.jadenseInZotero.translationHistory') === savedHistory,
          'Clicking the PDF did not dismiss the panel while preserving history')
        popup = await showSelection()
        popup.querySelector('[data-jadense-action="translate"]').click()
        await waitFor(() => !translationPanel.hidden, 'reopened remembered panel')
        const placement = Array.from(translationPanel.querySelectorAll('.jdx-window-appearance-menu select'))
          .find(select => select.querySelector('option[value="selection"]'))
        placement.value = 'selection'; placement.dispatchEvent(new reader._iframeWindow.Event('change', { bubbles: true }))
        await waitFor(() => stored().placement === 'selection', 'selection placement persistence')
        reader._iframeWindow.dispatchEvent(new reader._iframeWindow.Event('resize'))
        const rect = translationPanel.getBoundingClientRect()
        assert(rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0
          && rect.right <= reader._iframeWindow.innerWidth && rect.bottom <= reader._iframeWindow.innerHeight, 'Anchored panel escaped Reader viewport')
        await waitFor(completed, 'reopened translation finished')
        pin.focus()
        assert(readerDoc.activeElement === pin, 'Panel pin cannot receive keyboard focus')
        pin.click()
        await waitFor(() => stored().pinned === true, 'selection pin persistence')
        clickPage(figureWindow)
        assert(!translationPanel.hidden && stored().pinned === true && pin.getAttribute('aria-pressed') === 'true', 'Pinned panel dismissed on a PDF click')
        pressKey(figureWindow, 'Escape')
        assert(translationPanel.hidden && stored().pinned === true, 'Escape failed to close the pinned panel')
        popup = await showSelection()
        popup.querySelector('[data-jadense-action="translate"]').click()
        await waitFor(completed, 'pinned translation reopened')
        assert(pin.getAttribute('aria-pressed') === 'true', 'Pin state was lost when the panel reopened')
        reader._internalReader.toggleVerticalSplit()
        const split = await waitFor(() => reader._internalReader._secondaryView, 'secondary PDF view')
        await split.initializedPromise
        const splitWindow = await waitFor(() => split._iframeWindow?.document.querySelector('#viewer .page') && split._iframeWindow, 'secondary PDF page')
        pin.click()
        await waitFor(() => stored().pinned === false, 'selection unpin persistence')
        assert(!translationPanel.hidden && stored().pinned === false, 'Unpinning closed the panel before the next outside click')
        await waitFor(() => { clickPage(splitWindow); return translationPanel.hidden }, 'outside dismissal in the secondary PDF view')
        reader._internalReader.toggleVerticalSplit()
        report.checks.push('selection-native-pdf-and-split-outside-dismissal', 'selection-pin-retained-and-escape-close')
        const count = translationState().records.length
        await save({ behavior: 'translate' })
        await showSelection()
        await waitFor(() => !translationPanel.hidden && translationState().records.length > count, 'automatic selection translation')
        await Zotero.Promise.delay(500)
        const before = (await localState()).sessions?.length ?? 0
        const previousIDs = ((await localState()).sessions ?? []).map(session => session.id)
        await save({ behavior: 'quote' })
        await showSelection()
        await waitFor(async () => (await localState()).sessions?.length === before + 1 && (await localState()).sessions.some(session => !previousIDs.includes(session.id) && session.sources.some(source => source.kind === 'quote' && source.text === first.annotationText)), 'automatic quote source association')
        const session = (await localState()).sessions.find(session => !previousIDs.includes(session.id))
        assert(session.messages.length === 0 && session.sources.some(source => source.kind === 'file' && source.itemID === attachment.id), 'Auto quote sent a message or lost its PDF')
        const sidebar = await waitFor(() => [...main.document.querySelectorAll('.jdx-reader-workspace')].find(root => !root.hidden && root.dataset.page === 'chat'), 'automatic quote sidebar')
        assert(sidebar.querySelector('textarea')?.value.includes(first.annotationText), 'Quote draft is missing from sidebar')
        await screenshot('selection-experience-quote', main)
        report.checks.push('selection-geometry-saved', 'selection-anchor-contained', 'selection-auto-translation', 'selection-auto-new-chat-quote-no-send')
        report.state = 'passed'; await persist(); return
      }
      report.checks.push("installed-native-toolbar")
      if (config.chatSidebarOnly) {
        // 对话专项使用真实工具条打开工作台，但不依赖品牌图形、引用菜单或教学的独立验收。
        await stage('reader-chat-history')
        Zotero.Prefs.set('extensions.jadenseInZotero.quickStartShown', true)
        readerDoc.querySelector('.jadense-reader-brand').click()
        manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'Reader Chat Manager')
        await verifyReaderChat({ Zotero, reader, manager, assert, waitFor, screenshot, report })
        report.state = 'passed'; await persist(); return
      }
      const beforeLogoChatState = JSON.stringify(await localState())
      checkpoint('startManager')
      manager = await openManager()
      checkpoint('managerReady')
      manager.document.getElementById('jadense-manager-nav-chat').click()
      const managerIdle = () => manager.document.getElementById("jadense-chat-stop")?.hidden
        && manager.document.getElementById("jadense-chat-attach-items")?.disabled === false
      await waitFor(managerIdle, 'Chat ready')
      assert(manager.document.documentElement.scrollWidth <= manager.innerWidth + 2, 'Manager overflows its viewport')
      await screenshot('manager-chat', manager)
      const logoSession = (await currentSession())
      assert(JSON.stringify((await localState())) === beforeLogoChatState
        && (!logoSession || (logoSession.messages.length === 0 && logoSession.sources.length === 0)), "Reader logo changed Chat state or dispatched a paper action")
      if (config.modelToastOnly) {
        const doc = manager.document, select = doc.getElementById('jadense-chat-model-select')
        await waitFor(() => select?.dataset.status === 'ready', 'account model catalog')
        const original = chatModelId()
        select.querySelector('.jdx-select-trigger').click()
        const locked = await waitFor(() => doc.querySelector('[role="option"][aria-disabled="true"]'), 'locked model')
        locked.click()
        assert(doc.querySelector('.jdx-toast[data-type="warning"]') && chatModelId() === original, 'Locked model selection was not rejected')
        pressKey(manager, 'Enter', {}, locked)
        assert(chatModelId() === original, 'Keyboard selected a locked model')
        await screenshot('manager-model-admission-toast', manager)
        report.checks.push('native-model-lock-pointer-keyboard-no-save')
        report.state = 'passed'; report.stage = 'complete'; await persist(); return
      }
      const logoDraft = manager.document.getElementById("jadense-chat-input")
      logoDraft.value = "Synthetic unsent logo draft"
      checkpoint('reuseManager')
      await openManager()
      checkpoint('reused')
      assert(findManagers().length === 1 && findManager() === manager && logoDraft.value === "Synthetic unsent logo draft"
        && JSON.stringify((await localState())) === beforeLogoChatState, "Reader logo reset Chat or opened a duplicate Manager")
      report.checks.push("reader-logo-opens-manager", "reader-logo-reuses-manager-without-chat-action")
      logoDraft.value = ''
      if (config.figuresOnly) {
        const annotationsBeforeCapture = attachment.getAnnotations().length
        await stage("reader-manual-capture-default-shortcut")
        const figureWindow = view._iframeWindow
        const figureDocument = figureWindow.document
        const figureOverlay = await waitFor(() => figureDocument.querySelector("[data-jadense-figure-overlay]"), "production figure overlay")
        const captureArmed = () => figureDocument.querySelector("[data-jadense-capture]")
        const defaultCaptureModifiers = { ctrlKey: !Zotero.isMac, metaKey: Boolean(Zotero.isMac), altKey: true }
        pressKey(figureWindow, "s", defaultCaptureModifiers)
        await waitFor(captureArmed, "default PDF capture shortcut")
        pressKey(figureWindow, "Escape")
        assert(!captureArmed() && figureOverlay.hidden, "Escape left the PDF capture interaction active")

        await stage("reader-manual-capture-no-sdt-image")
        // 第二页只有两行文字、没有 SDT 图片块；真正框选和原生裁图证明该入口不依赖自动图片识别。
        await reader.navigate({ pageIndex: 1 })
        await waitFor(() => figureWindow.PDFViewerApplication.pdfViewer.currentPageNumber === 2, "text-only PDF page")
        const capturePage = await waitFor(() => figureWindow.PDFViewerApplication.pdfViewer.getPageView(1), "manual capture page view")
        capturePage.div.scrollIntoView({ block: "start" })
        await view._ensureBasicPageData(1)
        await Zotero.Promise.delay(250)
        const capturePoint = (x, y) => {
          const bounds = capturePage.div.getBoundingClientRect()
          const [left, top] = capturePage.viewport.convertToViewportPoint(x, y)
          return { clientX: bounds.left + left, clientY: bounds.top + top }
        }
        const nativeSelectionState = () => ({
          ranges: view._selectionRanges?.length ?? 0,
          text: (view._selectionRanges ?? []).map((range) => range.text ?? "").join(" "),
          pointerDownPosition: view.pointerDownPosition ?? null,
          pointerDownTriggered: Boolean(view._pointerDownTriggered),
          action: view.action?.type ?? null,
        })
        // 真实鼠标先发 PointerEvent，再发兼容 MouseEvent；原生 PDFView 的文本拖选由 mousedown 启动。
        const captureMouseEvent = async (type, position, buttons) => {
          const target = figureDocument.elementFromPoint(position.clientX, position.clientY)
          assert(target, "No native mouse target at the visible PDF coordinate")
          const EventType = type.startsWith("pointer") ? figureWindow.PointerEvent : figureWindow.MouseEvent
          target.dispatchEvent(new EventType(type, Components.utils.cloneInto({
            bubbles: true, cancelable: true, ...position, button: 0, buttons, detail: 1,
            pointerId: 71, pointerType: "mouse", isPrimary: true,
          }, figureWindow)))
          if (type.endsWith("move")) await Zotero.Promise.delay(80)
          return { event: type, buttons, target: target.localName, captureSurface: target.hasAttribute("data-jadense-capture-surface"), ...nativeSelectionState() }
        }
        const nativeMouseDrag = async (start, end) => {
          const events = []
          for (const [type, position, buttons] of [
            ["pointerdown", start, 1], ["mousedown", start, 1],
            ["pointermove", end, 1], ["mousemove", end, 1],
            ["pointerup", end, 0], ["mouseup", end, 0],
            ["pointermove", { clientX: end.clientX + 24, clientY: end.clientY + 8 }, 0],
            ["mousemove", { clientX: end.clientX + 24, clientY: end.clientY + 8 }, 0],
          ]) events.push(await captureMouseEvent(type, position, buttons))
          return events
        }
        const selectCapture = async () => {
          pressKey(figureWindow, 's', defaultCaptureModifiers)
          await waitFor(captureArmed, "configured PDF capture shortcut")
          const start = capturePoint(50, 752)
          const end = capturePoint(430, 680)
          assert([start, end].every(({ clientX, clientY }) => clientX > 0 && clientX < figureWindow.innerWidth
            && clientY > 0 && clientY < figureWindow.innerHeight), "Manual capture fixture is outside the visible PDF viewport")
          const events = await nativeMouseDrag(start, end)
          ;(report.captureMouseGestures ??= []).push(events)
          const selectionLeak = events.some((event) => event.ranges || event.pointerDownPosition)
          const pendingDrag = events.at(-1).pointerDownTriggered
          if (selectionLeak || pendingDrag) await screenshot("reader-manual-capture-native-mouse-regression", figureWindow)
          assert(!selectionLeak, "Manual capture also started native PDF text selection")
          assert(!pendingDrag && !events.at(-1).action, "Manual capture left native mouse dragging active after release")
          await waitFor(() => !figureOverlay.hidden && figureOverlay.dataset.source === "manual"
            && figureOverlay.dataset.state === "locked", "locked manual PDF capture")
        }
        const verifyTextDragAfterCapture = async (exit) => {
          const chars = view._pdfPages[1].chars
          // 第二行没有解析生成的高亮，确保检验的是普通文本拖选，而不是点击原生批注。
          const line = chars.filter((char) => char.rect[1] < chars[0].rect[1] - 12)
          const first = line[0].rect
          const last = line.at(-1).rect
          const events = await nativeMouseDrag(
            capturePoint(first[0] + 1, (first[1] + first[3]) / 2),
            capturePoint(last[2] - 1, (last[1] + last[3]) / 2),
          )
          ;(report.textDragAfterCapture ??= []).push({ exit, events })
          assert(events.some((event) => event.text.includes("Future work")), "Normal native PDF text selection did not resume after " + exit)
          assert(!events.at(-1).pointerDownPosition && !events.at(-1).pointerDownTriggered && !events.at(-1).action,
            "Normal native PDF text drag remained active after release following " + exit)
          assert(events.at(-1).text === events.find((event) => event.event === "mouseup").text,
            "Native PDF selection kept moving after mouse release following " + exit)
          view._setSelectionRanges()
          await waitFor(() => !readerDoc.querySelector('[data-jadense-reader-tools="renderTextSelectionPopup"]'), "cleared native text selection after " + exit)
        }
        const chatBeforeCanceledCapture = JSON.stringify((await localState()))
        await selectCapture()
        await screenshot("reader-manual-capture-selected", figureWindow)
        figureOverlay.querySelector('[data-jadense-action="exitFigure"]').click()
        const chatAfterCanceledCapture = JSON.stringify((await localState()))
        assert(figureOverlay.hidden, "Exit left the completed capture frame visible")
        assert(!captureArmed(), "Exit left PDF capture armed")
        assert(chatAfterCanceledCapture === chatBeforeCanceledCapture, "Canceled capture changed local Chat before interpretation")
        await verifyTextDragAfterCapture("Exit")
        await selectCapture()
        pressKey(figureWindow, "Escape")
        assert(figureOverlay.hidden && !captureArmed(), "Escape did not dismiss the completed capture frame")
        await verifyTextDragAfterCapture("Escape")
        await selectCapture()
        figureOverlay.querySelector('[data-jadense-conversation-target="new"]').click()
        await waitFor(async () => (await currentSession())?.messages?.some((message) => message.role === "assistant"
          && message.status === "complete" && message.text === config.captureMarker) && managerIdle(), "manual PDF capture image interpretation")
        const captureSession = (await currentSession())
        assert(captureSession.sources.some(source => source.kind === 'file' && source.itemID === attachment.id),
        "Manual PDF capture lost its literature or selected page context")
        figureOverlay.querySelector('[data-jadense-conversation-target="current"]').click()
        await waitFor(async () => (await currentSession())?.messages?.some((message) => message.role === "assistant"
          && message.status === "complete" && message.text === config.captureCurrentMarker) && managerIdle(), "manual PDF capture append to current conversation")
        assert((await currentSession()).id === captureSession.id && (await currentSession()).title === captureSession.title
          && JSON.stringify((await currentSession()).sources) === JSON.stringify(captureSession.sources)
          && !JSON.stringify((await localState())).includes("data:image/") && attachment.getAnnotations().length === annotationsBeforeCapture,
        "Manual capture changed existing sources, persisted image bytes, or wrote a PDF annotation")
        figureOverlay.querySelector('[data-jadense-action="exitFigure"]').click()
        report.checks.push("native-manual-pdf-crop-without-sdt-image", "capture-mouse-does-not-select-pdf-text", "capture-release-does-not-retain-native-drag", "capture-exit-and-escape-restore-native-selection", "capture-exit-and-escape-no-chat", "capture-no-caption-page-context", "capture-two-conversation-targets", "capture-no-annotation-or-image-persistence")

        await stage("reader-figure-sdt")
        const findSDTImage = (structure) => {
          const pending = Array.isArray(structure?.content) ? [...structure.content] : []
          while (pending.length) {
            const node = pending.shift()
            if (!node || typeof node !== "object") continue
            const rect = node.type === "image" && Array.isArray(node.anchor?.pageRects)
              ? node.anchor.pageRects.find((value) => Array.isArray(value) && value.length === 5 && value.every(Number.isFinite))
              : null
            if (rect) return { node, rect }
            if (Array.isArray(node.content)) pending.push(...node.content)
          }
          return null
        }
        let sdtFigure
        try {
          sdtFigure = await waitFor(async () => {
            const loaded = await reader._internalReader._loadSDT?.()
            const image = findSDTImage(loaded?.structure)
            return image ? { structure: loaded.structure, ...image } : null
          }, "native SDT image block", 60_000)
        } catch (error) {
          throw new Error(`Zotero 10 did not produce an SDT image block for the synthetic PDF; the production figure path cannot be smoke-tested: ${String(error)}`)
        }
        const [figurePageIndex, x1, y1, x2, y2] = sdtFigure.rect
        report.sdtFigure = { pageRect: [...sdtFigure.rect], captionPresent: JSON.stringify(sdtFigure.structure).includes(config.figureCaption) }
        const figureActions = figureOverlay.querySelector("[data-jadense-figure-actions]")
        const figureButtons = Array.from(figureOverlay.querySelectorAll('[data-jadense-action="interpretFigure"]'))
        const newFigureConversationButton = figureButtons.find((button) => button.dataset.jadenseConversationTarget === "new")
        const currentFigureConversationButton = figureButtons.find((button) => button.dataset.jadenseConversationTarget === "current")
        assert(newFigureConversationButton && currentFigureConversationButton, 'Missing figure conversation target')
        const sessionCountBeforeFigure = (await localState()).sessions?.length ?? 0
        await reader.navigate({ pageIndex: figurePageIndex })
        const pageView = await waitFor(() => {
          const candidate = figureWindow.PDFViewerApplication?.pdfViewer?.getPageView?.(figurePageIndex)
            ?? figureWindow.PDFViewerApplication?.pdfViewer?._pages?.[figurePageIndex]
          return candidate?.div && candidate?.viewport ? candidate : null
        }, "figure PDF page view")
        pageView.div.scrollIntoView({ block: "center" })
        await Zotero.Promise.delay(250)
        const localPoint = pageView.viewport.convertToViewportPoint((x1 + x2) / 2, (y1 + y2) / 2)
        const pageBox = pageView.div.getBoundingClientRect()
        const clientX = pageBox.left + Number(localPoint[0])
        const clientY = pageBox.top + Number(localPoint[1])
        assert(Number.isFinite(clientX) && Number.isFinite(clientY), "SDT figure center could not be projected into the PDF viewport")
        const pointerTarget = pageView.div.querySelector(".canvasWrapper") ?? pageView.div
        const pointerEvent = (type, buttons) => new figureWindow.PointerEvent(type, Components.utils.cloneInto({
          bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons,
          pointerId: 1, pointerType: "mouse", isPrimary: true,
        }, figureWindow))
        pointerTarget.dispatchEvent(pointerEvent("pointermove", 0))
        await waitFor(() => !figureOverlay.hidden && figureOverlay.dataset.state === "hover", "figure hover border")
        assert(figureWindow.getComputedStyle(figureActions).display === "none", "Figure actions appeared before the image was selected")
        await screenshot("reader-figure-hover", figureWindow)
        pointerTarget.dispatchEvent(pointerEvent("pointerdown", 1))
        pointerTarget.dispatchEvent(pointerEvent("pointerup", 0))
        pointerTarget.dispatchEvent(new figureWindow.MouseEvent("click", Components.utils.cloneInto({
          bubbles: true, cancelable: true, clientX, clientY, button: 0,
        }, figureWindow)))
        await waitFor(() => !figureOverlay.hidden && figureOverlay.dataset.state === "locked"
          && figureWindow.getComputedStyle(figureActions).display !== "none", "locked figure actions")
        const figureActionBounds = figureActions.getBoundingClientRect()
        assert(figureActionBounds.left >= 0 && figureActionBounds.right <= figureWindow.innerWidth
          && figureActionBounds.top >= 0 && figureActionBounds.bottom <= figureWindow.innerHeight, 'Figure actions are clipped')
        figureDocument.body.dispatchEvent(new figureWindow.KeyboardEvent("keydown", Components.utils.cloneInto({
          key: "Tab", bubbles: true, cancelable: true,
        }, figureWindow)))
        await waitFor(() => figureDocument.activeElement === newFigureConversationButton, "new figure action keyboard focus")
        newFigureConversationButton.dispatchEvent(new figureWindow.KeyboardEvent("keydown", Components.utils.cloneInto({
          key: "Tab", bubbles: true, cancelable: true,
        }, figureWindow)))
        await waitFor(() => figureDocument.activeElement === currentFigureConversationButton, "current figure action keyboard focus")
        await screenshot("reader-figure-selected", figureWindow)
        newFigureConversationButton.click()
        const figureStreaming = await waitFor(async () => {
          const figureNotice = figureDocument.querySelector("[data-jadense-figure-notice]")
          if (figureNotice && !figureNotice.hidden) throw new Error(`Figure submission failed in Reader: ${figureNotice.textContent}`)
          return manager.document.querySelector('.jdx-chat-message[data-role="assistant"][data-status="streaming"]')
        }, "streaming figure interpretation")
        assert(figureStreaming.dataset.status === "streaming", "Figure response was only rendered after stream completion")
        await screenshot("manager-figure-streaming", manager)
        await waitFor(async () => (await currentSession())?.messages?.some((message) => message.role === "assistant"
          && message.status === "complete" && message.text === config.figureMarker) && managerIdle(), "completed figure interpretation")
        const figureSessionId = (await currentSession()).id
        const firstFigureUser = (await currentSession()).messages.find((message) => message.role === "user")
        assert(((await localState()).sessions?.length ?? 0) === sessionCountBeforeFigure + 1
          && firstFigureUser?.text.includes("Synthetic research smoke paper")
          && firstFigureUser.text.includes(config.figureCaption),
        "Figure action did not create the expected dedicated visible conversation")
        assert((await currentSession()).sources.some((source) => source.kind === "item" && source.itemID === parent.id)
          && (await currentSession()).sources.some((source) => source.kind === "file" && source.itemID === attachment.id),
        "New figure conversation did not automatically associate the literature and PDF")
        assert(!JSON.stringify((await localState())).includes("data:image/"), "Figure data URL leaked into persisted local Chat state")
        const figureMessageImage = await waitFor(() => {
          const image = manager.document.querySelector(`[data-message-id="${firstFigureUser.id}"] .jdx-chat-message-image img`)
          return image?.naturalWidth > 0 ? image : null
        }, "figure image rendered in its user message")
        const fixtureImageDataUrl = figureMessageImage.src
        assert(firstFigureUser.image?.origin === "figure", "Figure message did not persist its local attachment reference")
        const figureFollowupInput = manager.document.getElementById("jadense-chat-input")
        figureFollowupInput.value = config.figureFollowupPrompt
        figureFollowupInput.dispatchEvent(new manager.Event("input", Components.utils.cloneInto({ bubbles: true }, manager)))
        await waitFor(() => !manager.document.getElementById("jadense-chat-send").disabled, "Figure follow-up Send button")
        manager.document.getElementById("jadense-chat-send").click()
        await waitFor(async () => (await currentSession())?.id === figureSessionId && (await currentSession()).messages?.some((message) => message.role === "assistant"
          && message.status === "complete" && message.text === config.figureFollowupMarker) && managerIdle(), "figure follow-up with in-window image")
        assert(!JSON.stringify(await localState()).includes('data:image/'), 'Figure persisted image bytes')
        const figureSessionTitle = (await currentSession()).title
        const figureSources = JSON.stringify((await currentSession()).sources)
        currentFigureConversationButton.click()
        await waitFor(async () => (await currentSession())?.id === figureSessionId && (await currentSession()).messages?.some((message) => message.role === "assistant"
          && message.status === "complete" && message.text === config.figureCurrentMarker) && managerIdle(), "figure append to current conversation")
        assert(((await localState()).sessions?.length ?? 0) === sessionCountBeforeFigure + 1
          && (await currentSession()).title === figureSessionTitle
          && JSON.stringify((await currentSession()).sources) === figureSources,
        "Appending a figure changed the current conversation identity, title, or sources")
        await waitFor(() => Array.from(manager.document.querySelectorAll('.jdx-chat-message-image img')).filter(image => image.naturalWidth > 0).length === 2,
          "both figure messages retain their own image")
        report.checks.push("native-sdt-figure-hover-and-lock", "figure-two-conversation-targets", "figure-actions-keyboard", "figure-actions-viewport-clamped", "figure-caption-multimodal-chat", "figure-new-conversation-auto-sources", "figure-streaming-response", "figure-in-window-followup-image", "figure-data-url-not-persisted", "jadense-chat-configured-qwen-3.8-flash")

        manager.document.getElementById('jadense-manager-nav-chat').click()
        await stage("chat-image-upload-and-reload")
        const uploadBlob = await manager.fetch(fixtureImageDataUrl).then(response => response.blob())
        const uploadFile = new manager.File(manager.Array.of(uploadBlob), "synthetic-upload.png", Components.utils.cloneInto({ type: "image/png" }, manager))
        const selectImage = (mode = "file") => {
          const transfer = new manager.DataTransfer()
          transfer.items.add(uploadFile)
          if (mode === "paste") {
            const event = new manager.ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true })
            // Gecko 的合成 ClipboardEvent 不接收文件列表；仅给 fixture 事件提供合成剪贴板，仍走真实 Manager listener。
            Object.defineProperty(event, "clipboardData", { value: transfer })
            assert(event.clipboardData?.files.length === 1, "Synthetic paste event lost its image FileList")
            manager.document.getElementById("jadense-chat-input").dispatchEvent(event)
            assert(event.defaultPrevented, "Image paste handler did not consume the synthetic clipboard event")
            return
          }
          if (mode === "drop") {
            const event = new manager.DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true })
            Object.defineProperty(event, "dataTransfer", { value: transfer })
            manager.document.getElementById("jadense-chat-workbench").dispatchEvent(event)
            return
          }
          const input = manager.document.getElementById("jadense-chat-image-input")
          input.files = transfer.files
          input.dispatchEvent(new manager.Event("change", Components.utils.cloneInto({ bubbles: true }, manager)))
        }
        selectImage()
        await waitFor(() => managerIdle() && manager.document.querySelector('#jadense-chat-image-preview img')?.naturalWidth > 0, "upload preview")
        manager.document.querySelector('#jadense-chat-image-preview button').click()
        assert(manager.document.getElementById("jadense-chat-image-preview").hidden && manager.document.getElementById("jadense-chat-send").disabled,
          "Removing an image draft did not restore empty composer state")
        selectImage("paste")
        await waitFor(() => managerIdle() && manager.document.querySelector('#jadense-chat-image-preview img')?.naturalWidth > 0, "pasted image preview")
        manager.document.querySelector('#jadense-chat-image-preview button').click()
        selectImage("drop")
        await waitFor(() => managerIdle() && !manager.document.getElementById("jadense-chat-send").disabled, "image-only send enabled")
        await screenshot("manager-image-upload-preview", manager)
        manager.document.getElementById("jadense-chat-send").click()
        await waitFor(async () => managerIdle() && (await currentSession()).messages.some(message => message.text === "SYNTHETIC_IMAGE_UPLOAD_VERIFIED"), "image-only response")
        const uploadSessionID = (await currentSession()).id
        const uploadedMessage = (await currentSession()).messages.find(message => message.image)
        assert(uploadedMessage.image.origin === "upload", "Upload did not persist its own image reference")
        const oldImageDocument = manager.document
        manager.location.reload()
        await waitFor(() => manager.document !== oldImageDocument && manager.document.querySelector('.jdx-chat-message-image img')?.naturalWidth > 0, "uploaded image after reload")
        manager.document.querySelector(`[data-session-id="${uploadSessionID}"]`).click()
        assert((await currentSession()).id === uploadSessionID && !JSON.stringify((await localState())).includes("data:image/"), "Image reload changed history or embedded image bytes")
        const imageButton = manager.document.querySelector('.jdx-chat-message-image button')
        imageButton.click()
        assert(imageButton.getAttribute("aria-expanded") === "true", "Message image could not be expanded")
        imageButton.click()
        const followup = manager.document.getElementById("jadense-chat-input")
        followup.value = "继续解读这张图片"
        followup.dispatchEvent(new manager.Event("input", Components.utils.cloneInto({ bubbles: true }, manager)))
        manager.document.getElementById("jadense-chat-send").click()
        await waitFor(async () => managerIdle() && (await currentSession()).messages.filter(message => message.text === "SYNTHETIC_IMAGE_UPLOAD_VERIFIED").length === 2, "reloaded image follow-up")
        await screenshot("manager-image-upload-history", manager)
        // 同一轮重开后读取原有两张阅读器图片，验证它们也使用持久化附件显示。
        manager.document.querySelector(`[data-session-id="${figureSessionId}"]`).click()
        await waitFor(() => Array.from(manager.document.querySelectorAll('.jdx-chat-message-image img')).filter(image => image.naturalWidth > 0).length === 2, "figure images after reload")
        await screenshot("manager-figure-image-history", manager)
        // 只移除隔离 profile 内这个合成附件，确认缺图不会令整段历史消失。
        await IOUtils.remove(PathUtils.join(PathUtils.profileDir, "jadense-chat-images", `${firstFigureUser.image.id}.txt`))
        const beforeMissingImageReload = manager.document
        manager.location.reload()
        await waitFor(() => {
          if (manager.document === beforeMissingImageReload) return false
          const imageBox = manager.document.querySelector(`[data-message-id="${firstFigureUser.id}"] .jdx-chat-message-image`)
          return imageBox && !imageBox.querySelector("img")?.naturalWidth
        }, "missing image local fallback")
        assert((await currentSession()).messages.length > 2, "Missing image removed readable conversation history")
        report.checks.push("chat-image-upload-preview-remove", "chat-image-paste-drop", "chat-image-only-send", "chat-image-message-expand", "chat-image-history-reload", "chat-image-reloaded-followup", "figure-images-history-reload", "missing-image-history-fallback")
        report.expectedRequests = ['figure-interpretation', 'figure-followup', 'figure-current', 'manual-capture', 'manual-capture-current', 'image-upload', 'image-upload-followup']
        report.state = 'passed'; report.stage = 'complete'; await persist(); return
      }
      await stage('native-analysis')
      const prefs = await configureSmokeByok(Zotero, config, 'synthetic-byok-model')
      await prefs.set('extensions.jadenseInZotero.analysisMode', 'sampled', true)
      const analysis = await waitFor(() => Zotero.__jadenseAnalysisRuntime, 'analysis runtime')
      const analyze = () => analysis.run({ zotero: Zotero, itemID: attachment.id, signal: new manager.AbortController().signal, fetchImpl: manager.fetch.bind(manager) })
      const first = await analyze()
      assert(first.annotations.created === 2 && attachment.getAnnotations().every(item => config.sentences.flat().includes(item.annotationText)), 'Analysis lost native source ranges')
      const second = await analyze()
      assert(second.annotations.created === 0 && second.annotations.skipped === 2, 'Repeat analysis duplicated annotations')
      assert(!(await messages()).length, 'Analysis created Chat messages')
      report.checks.push('native-source-annotations', 'analysis-idempotency', 'analysis-independent-from-chat')
      await stage('chat-markdown')
      const input = manager.document.getElementById('jadense-chat-input')
      input.value = config.markdown.user
      input.dispatchEvent(new manager.Event('input', { bubbles: true }))
      await waitFor(() => !manager.document.getElementById('jadense-chat-send').disabled, 'Chat send ready')
      manager.document.getElementById('jadense-chat-send').click()
      await waitFor(async () => (await completed()).some(message => message.text === config.markdown.assistant) && managerIdle(), 'Markdown completion')
      const history = await currentSession()
      assert(history.messages.some(row => row.role === 'user' && row.text === config.markdown.user), 'Stored Markdown lost source content')
      const verifyRenderedChat = async () => {
        for (const message of history.messages) {
          const body = await waitFor(() => manager.document.querySelector(`[data-message-id="${message.id}"] .jdx-chat-message-body`), 'rendered Chat history')
          assert(body.querySelector('pre code') && body.querySelector('table'), 'Markdown code or table missing')
          assert(!body.querySelector('img,script,iframe,object,embed,link,style,[onerror],[onclick]'), 'Unsafe Markdown node')
          assert([...body.querySelectorAll('a[href]')].every(link => /^(https?:|mailto:)/i.test(link.getAttribute('href'))), 'Unsafe Markdown link')
          assert(body.scrollWidth <= body.clientWidth + 2, 'Chat message exceeds its container')
        }
        assert(!manager.wrappedJSObject?.__jadenseSmokeMarkupExecuted, 'Raw markup executed')
      }
      await verifyRenderedChat()
      const oldDocument = manager.document
      manager.location.reload()
      await waitFor(() => manager.document !== oldDocument && manager.receiveJadenseContext, 'Manager reload')
      await verifyRenderedChat()
      assert((await currentSession()).id === history.id && findManagers().length === 1, 'Reload lost the active conversation or duplicated Manager')
      report.checks.push('byok-streaming-chat', 'markdown-safe-rendering', 'chat-history-reload')
      report.validateInstallation = true
      report.expectedRequests = ['markdown']
    }
    const jobs = Zotero.__jadenseDocumentJobs
    await jobs.ready
    if (config.translationPapers) {
      await verifyTranslationPapers({ Zotero, jobs, directory: config.translationPapers, report, assert })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    if (config.sidebarOnly) {
      await verifyTranslationSidebar({ Zotero, reader, jobs, config, assert, waitFor, screenshot, report })
      report.state = 'passed'; report.stage = 'complete'; await persist(); return
    }
    await stage("references-042")
    const referenceAttachment = await Zotero.Attachments.importFromFile({ file: config.referencePdfPath, parentItemID: parent.id, contentType: "application/pdf" })
    const NativeSearch = Zotero.Translate.Search
    let lookupCount = 0
    Zotero.Translate.Search = class {
      setIdentifier() {}
      async getTranslators() { return [{}] }
      setTranslator() {}
      async translate(options) {
        assert(options.libraryID === false && options.saveAttachments === false, "Verification attempted a library write")
        lookupCount++
        return [{ title: "Reliable scientific evidence", DOI: "10.1234/evidence", date: "2020", creators: [{ firstName: "J.", lastName: "Smith", creatorType: "author" }], itemType: "journalArticle" }]
      }
    }
    try {
      const task = await jobs.start("references", referenceAttachment.id)
      await jobs.idle()
      let entries = await jobs.store.references(task.id)
      assert(entries.length === 3 && entries.map(row => row.label).join(",") === "1,2,3", `Reference source coverage failed: ${JSON.stringify(entries)}`)
      assert(entries[0].verification === "verified" && entries[2].verification === "verified" && entries[1].verification === "unverified", "Reference verification statuses are wrong")
      assert(lookupCount === 1, "Successful DOI query was not cached")
      const rawBefore = entries.map(row => row.raw).join("\n")
      await jobs.import(task.id, entries.map(row => row.id), parent.libraryID)
      assert(lookupCount === 1, 'Browsing or importing redispatched reference verification')
      entries = await jobs.store.references(task.id)
      assert(entries.length === 3 && entries.map(row => row.raw).join("\n") === rawBefore, "Import changed the original reference list")
      assert(entries[0].imported?.itemID && entries[0].imported.itemID === entries[2].imported?.itemID && !entries[1].imported, `Verified-only import and duplicate detection failed: ${JSON.stringify(entries)}`)
      const saved = Zotero.Items.get(entries[0].imported.itemID)
      assert(saved.getField("DOI") === "10.1234/evidence" && saved.getAttachments().length === 0, "Metadata import changed DOI or downloaded an attachment")
      report.checks.push('references-zero-write-lookup', 'references-success-cache', 'references-native-import-and-doi-dedup', 'references-source-retained-after-import')
    } finally { Zotero.Translate.Search = NativeSearch }
    if (config.analysisOnly) { report.state = 'passed'; report.stage = 'complete'; await persist(); return }
    await stage('document-translation')
    const translationReader = config.documentRestart ? await Zotero.Reader.open((await Zotero.Attachments.importFromFile({
      file: config.longPdfPath, parentItemID: parent.id, contentType: 'application/pdf',
    })).id) : reader
    await translationReader._initPromise
    const fullTask = await verifyDocumentPerformance({ Zotero, reader: translationReader, config, assert, report })
    if (config.documentRestart) {
      // 只修改合成任务：保留前面成果，模拟最后一个请求尚未完成时进程退出。
      const pages = await Promise.all(Array.from({ length: fullTask.totalPages }, (_, index) => jobs.store.page(fullTask.id, index)))
      const page = pages.findLast(row => row?.pieces?.length)
      assert(page && fullTask.completed > 1, 'Restart fixture requires multiple translated chunks')
      delete page.translations[page.pieces.at(-1).id]
      await jobs.store.savePage(fullTask.id, page)
      fullTask.completed--; fullTask.status = "running"; await jobs.store.save(fullTask)
    }
    report.state = "passed"
    report.stage = "complete"
    await persist()
  } catch (error) {
    report.state = "failed"
    report.error = `${String(error)}\n${error?.stack || ""}`
    report.managerStatus = manager?.document?.getElementById("jadense-chat-status")?.textContent ?? ""
    report.analysisStatus = manager?.document?.getElementById("jadense-analysis-status")?.textContent ?? ""
    report.documentUI = Zotero.getMainWindow()?.document.querySelector(".jdx-reader-workspace")?.textContent
    report.analysisUi = manager ? {
      sectionHidden: manager.document.getElementById("jadense-manager-section-analysis")?.hidden,
      stopHidden: manager.document.getElementById("jadense-analysis-stop")?.hidden,
      attachDisabled: manager.document.getElementById("jadense-chat-attach-items")?.disabled,
      statusBusy: manager.document.getElementById("jadense-analysis-status")?.dataset?.busy,
    } : null
    try { report.pdfPageData = Object.entries(view?._pdfPages ?? {}).map(([pageIndex, page]) => ({
      pageIndex: Number(pageIndex),
      chars: Array.isArray(page?.chars) ? page.chars.length : null,
    })) } catch { report.pdfPageData = "Reader already closed" }
    await persist()
  }
}

async function writeCompanion(extensionsDir, config) {
  const zip = new JSZip()
  zip.file("manifest.json", JSON.stringify({
    manifest_version: 2,
    name: "Jadense isolated research smoke companion",
    version: "1.0.0",
    applications: { zotero: {
      id: COMPANION_ID,
      // Zotero 的 manifest 校验要求 update_url；隔离 profile 已关闭自动更新。
      update_url: "https://example.invalid/research-smoke-updates.json",
      strict_min_version: config.itemManagementOnly || config.mcpOnly || config.semanticDir || config.semanticDownload ? "8.0" : "9.0",
      strict_max_version: "11.*",
    } },
  }))
  zip.file("bootstrap.js", [
    `const configPath = ${JSON.stringify(path.join(config.profileDir, 'smoke-config.json'))};`,
    await smokeChatFixtureBundle(),
    independentReader.toString(),
    verifySidebarRecovery.toString(),
    seedBrowserAccountFixture.toString(),
    verifyClassification.toString(),
    verifyLineage.toString(),
    verifyItemManagement.toString(),
    verifyItemManagementTranslator.toString(),
    verifyItemManagementScope.toString(),
    verifyItemManagementFollowup.toString(),
    verifyItemManagementAttachments.toString(),
    verifyItemManagementExports.toString(),
    verifyPDFBookmarks.toString(),
    verifyDiagnostics.toString(),
    verifyReaderChat.toString(),
    verifySidebarUI.toString(),
    verifyEvidence.toString(),
    verifyMcp.toString(),
    verifyMcpWrites.toString(),
    verifyMcpCitations.toString(),
    verifyMcpScope.toString(),
    verifyMcpReading.toString(),
    verifySemantic.toString(),
    verifyChatFiles.toString(),
    verifyLongPdf.toString(),
    verifyDocumentPerformance.toString(),
    verifyLongPdfRestart.toString(),
    verifyMachineTranslation.toString(),
    verifyOCRTranslation.toString(),
    verifyCloudOCR.toString(),
    verifyJadenseMode.toString(),
    verifyTranslationFiles.toString(),
    verifyPDFTranslation.toString(),
    verifySimpleReadingSize.toString(),
    verifySimpleReading.toString(),
    verifySimpleReadingInterruption.toString(),
    verifySimpleReadingRestart.toString(),
    verifyPDFTranslationRestart.toString(),
    verifyFeatureSettings.toString(),
    verifyWebDAV.toString(),
    verifyEngineStorage.toString(),
    verifyFeatureSettingsRestart.toString(),
    verifyLiteratureWorkspace.toString(),
    verifyAnalysisRestart.toString(),
    verifySettingsHosts.toString(),
    verifyModelThinking.toString(),
    verifyByokThinking.toString(),
    openTranslationSidebar.toString(),
    verifyTranslationSidebar.toString(),
    verifyTranslationPapers.toString(),
    runHarness.toString(),
    "function startup() { void IOUtils.readJSON(configPath).then(runHarness).catch(error => Zotero.logError(error)); }",
    "function shutdown() {}",
    "function install() {}",
    "function uninstall() {}",
  ].join("\n"))
  await writeFile(path.join(extensionsDir, `${COMPANION_ID}.xpi`), await zip.generateAsync({ type: "nodebuffer" }))
}

/** 只终止命令行包含本次随机 profile 的 Zotero，绝不按进程名整体终止。 */
async function stopIsolatedProcess(child, profileDir) {
  if (process.platform === "win32") {
    const command = [
      "$taskProfile = $env:JADENSE_RESEARCH_SMOKE_PROFILE",
      "Get-CimInstance Win32_Process -Filter \"Name='zotero.exe'\" | Where-Object { $_.CommandLine -like ('*' + $taskProfile + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    ].join("\n")
    const stopper = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
      env: { ...process.env, JADENSE_RESEARCH_SMOKE_PROFILE: profileDir }, windowsHide: true, stdio: "ignore",
    })
    await new Promise((resolve, reject) => {
      stopper.once("error", reject)
      stopper.once("exit", (code) => code === 0 ? resolve() : reject(new Error("Could not stop the isolated Zotero process")))
    })
  } else if (child.exitCode === null && child.signalCode === null) {
    // The official Linux launcher starts zotero-bin as a child. Release the
    // entire isolated group so the second launch can acquire the same profile.
    if (process.platform === 'linux' && child.pid > 1) {
      try { process.kill(-child.pid, 'SIGTERM') }
      catch (error) { if (error.code !== 'ESRCH') throw error }
    } else child.kill("SIGTERM")
  }
  await delay(500)
}

function argValue(argv, flag) {
  const index = argv.indexOf(flag)
  return index >= 0 ? argv[index + 1] : undefined
}

async function removeSmokeRoot(smokeRoot) {
  const resolvedRoot = await realpath(smokeRoot)
  const resolvedTemp = await realpath(tmpdir())
  if (path.dirname(resolvedRoot) !== resolvedTemp || !path.basename(resolvedRoot).startsWith("jadense-zotero-research-smoke-")) {
    throw new Error("Refused to remove a directory outside the isolated smoke root")
  }
  await rm(resolvedRoot, { recursive: true, force: true })
}

/** 常规专项在一次启动内完成。只有明确要求回读时才运行第二阶段。 */
export function restartPhase(argv, webdavPeer = false) {
  const phases = [
    ['--mcp-only', 'mcpResume'],
    ['--analysis-runtime-only', 'analysisResume'],
    ['--simple-reading-only', 'simpleReadingResume'],
    ['--long-pdf-only', 'longPdfResume'],
    ['--feature-settings-only', 'featureSettingsResume'],
    ['--jadense-mode-only', 'jadenseModeResume'],
    ['--pdf-translation-only', 'pdfTranslationResume'],
    ['--webdav-only', 'webdavResume'],
  ]
  const only = argv.filter(arg => arg.startsWith('--') && arg.endsWith('-only') && arg !== '--documents-only')
  if (argv.includes('--document-restart')) {
    if (only.length || argv.includes('--translation-papers') || argv.includes('--restart')) {
      throw new Error('--document-restart requires the document workflow')
    }
    return 'resumeOnly'
  }
  if (!argv.includes('--restart')) return
  const selected = phases.find(([flag]) => only.includes(flag))
  const incompatible = only.some(flag => flag !== selected?.[0]
    && !(flag === '--literature-only' && selected?.[0] === '--analysis-runtime-only')
    && !(flag === '--pdf-engine-only' && selected?.[0] === '--pdf-translation-only'))
  if (!selected || incompatible || argv.includes('--pdf-viewer-fixture') || argv.includes('--translation-papers')) {
    throw new Error('Use --restart with one of ' + phases.map(([flag]) => flag).join(', ') + ' and a restorable task')
  }
  if (!webdavPeer) return selected[1]
}

export async function main(argv = process.argv.slice(2), webdavPeerFixture) {
  const executable = argValue(argv, "--zotero") ?? (argv[0]?.startsWith("-") ? undefined : argv[0]) ?? process.env.ZOTERO_EXE
  if (!executable) throw new Error("Usage: node scripts/smoke-research.mjs <absolute-zotero-executable> [--xpi path] [--upgrade-from previous-xpi] [--keep-temp] [--screenshots]")
  const restart = restartPhase(argv, Boolean(webdavPeerFixture))
  const appearanceLanguage = argValue(argv, "--appearance-language")
  const timeoutMs = Number(argValue(argv, "--timeout-ms") ?? 150_000)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("--timeout-ms must be positive")
  const { facts, version } = await loadReleaseContext()
  const pluginID = facts.manifest.applications.zotero.id
  const artifact = path.resolve(argValue(argv, "--xpi") ?? buildReleasePaths(facts, version).artifactPath)
  const upgradeFrom = argValue(argv, "--upgrade-from")
  const smokeRoot = await mkdtemp(path.join(tmpdir(), "jadense-zotero-research-smoke-"))
  const profileDir = path.join(smokeRoot, "profile")
  const replay=argValue(argv,'--mcp-semantic-replay')
  let dataDir = path.join(smokeRoot, "data")
  const reportPath = path.join(smokeRoot, "research-report.json")
  const pdfPath = path.join(smokeRoot, "synthetic-research.pdf")
  const secondPdfPath = path.join(smokeRoot, 'second-research.pdf')
  const referencePdfPath = path.join(smokeRoot, "synthetic-references.pdf")
  const extensionsDir = path.join(profileDir, "extensions")
  const webdav = webdavPeerFixture?.drive ?? (argv.includes('--webdav-only') ? webdavStub(argv.includes('--webdav-capsule')) : undefined)
  const stub = await startStub(argv.includes('--selection-only'), argv.includes('--evidence-only'), webdav)
  let child
  let stdout
  let stderr
  let passed = false
  try {
    await mkdir(extensionsDir, { recursive: true })
    if (replay) {
      if (!['--mcp-only','--mcp-semantic-dir','--mcp-semantic-offline','--mcp-semantic-benchmark','--mcp-workflows','--restart'].every(a=>argv.includes(a))
        || argv.includes('--mcp-semantic-1k') || argv.includes('--mcp-semantic-download') || upgradeFrom) throw new Error('Incomplete semantic replay configuration')
      dataDir=await replaySemanticCheckpoint(replay,profileDir,Number(argValue(argv,'--mcp-port')))
    }
    // 后续阅读器专项可复用已通过独立安装检查的引擎；不会使用用户 Zotero profile。
    const pdfRuntime = argValue(argv, '--pdf-runtime')
    if (pdfRuntime && argv.includes('--pdf-translation-only')) {
      const target = path.join(profileDir, 'jadense-pdf-translation')
      await mkdir(target, { recursive: true })
      const portable = await access(path.join(path.resolve(pdfRuntime), 'runtime', 'bundle.json')).then(() => true, () => false)
      for (const name of portable ? ['runtime'] : ['.venv', 'assets']) await symlink(path.join(path.resolve(pdfRuntime), name), path.join(target, name), process.platform === 'win32' ? 'junction' : 'dir')
      for (const name of ['worker.py', 'batch_adapter.py', 'progressive_pipeline.py', 'chinese_typesetting.py', 'pyproject.toml', 'uv.lock', 'install.ps1', 'install.sh']) await copyFile(path.join('content/pdf-translation', name), path.join(target, name))
      await copyFile(path.join(path.resolve(pdfRuntime), 'babeldoc-0.6.4-v1'), path.join(target, 'babeldoc-0.6.4-v1'))
    }
    await mkdir(dataDir, { recursive: true })
    const ocrRuntime = argValue(argv, '--ocr-runtime')
    if (ocrRuntime) {
      // 仅复用用户显式指定的测试环境，不能把此快速复测记为首次安装验收。
      const runtime = await realpath(ocrRuntime)
      await mkdir(path.join(profileDir, 'jadense-ocr'), { recursive: true })
      await symlink(runtime, path.join(profileDir, 'jadense-ocr', 'v1'), process.platform === 'win32' ? 'junction' : 'dir')
    }
    if (argv.includes('--ocr-only') && argv.includes('--ocr-geometry')) await writeFile(pdfPath, createOCRGeometryFixturePdf())
    else if ((argv.includes('--simple-reading-only') || argv.includes('--simple-reading-interruption-only')) && argValue(argv, '--simple-reading-pdf')) await copyFile(path.resolve(argValue(argv, '--simple-reading-pdf')), pdfPath)
    else await writeFile(pdfPath, createResearchFixturePdf())
    if (argv.includes('--simple-reading-interruption-only')) await copyFile(path.resolve(argValue(argv, '--simple-reading-second-pdf')), secondPdfPath)
    await writeFile(referencePdfPath, createResearchFixturePdf(true))
    const longPdfPath = path.join(smokeRoot, 'synthetic-long.pdf')
    if (argv.includes('--long-pdf-only')) await writeFile(longPdfPath, longPdfFixture())
    else if (argv.includes('--document-restart')) await writeFile(longPdfPath, longPdfFixture(8))
    await copyFile(upgradeFrom ? path.resolve(upgradeFrom) : artifact, path.join(extensionsDir, `${pluginID}.xpi`))
    const itemManagementFollowups = argv.includes('--item-management-followups')
    const itemManagementAttachmentsOnly = argv.includes('--item-management-attachments-only')
    const itemManagementExportsOnly = argv.includes('--item-management-exports-only')
    const itemManagementScopeOnly = argv.includes('--item-management-scope-only')
    const itemManagementMetadataOnly = argv.includes('--item-management-metadata-only')
    const pdfBookmarksOnly = argv.includes('--pdf-bookmarks-only')
    const itemManagementOnly = argv.includes('--item-management-only') || itemManagementFollowups || itemManagementAttachmentsOnly ||
      itemManagementExportsOnly || itemManagementScopeOnly || itemManagementMetadataOnly || pdfBookmarksOnly
    const itemManagementCompanions = []
    if (itemManagementOnly || argv.includes('--mcp-citations')) for (const [index, arg] of argv.entries()) {
      if (arg !== '--item-management-addon') continue
      const source = path.resolve(argv[index + 1])
      const zip = await JSZip.loadAsync(await readFile(source))
      const id = JSON.parse(await zip.file('manifest.json').async('string')).applications?.zotero?.id
      if (typeof id !== 'string' || !/^[\w.@{}+-]+$/.test(id) || [pluginID, COMPANION_ID, '.', '..'].includes(id)) {
        throw new Error('Invalid isolated item-management add-on ID')
      }
      await copyFile(source, path.join(extensionsDir, `${id}.xpi`))
      itemManagementCompanions.push(id)
    }
    const upgradeXpi = upgradeFrom ? path.join(smokeRoot, "upgrade.xpi") : undefined
    if (upgradeXpi) await copyFile(artifact, upgradeXpi)
    const wordFixture = new JSZip().file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Synthetic Word evidence</w:t></w:r></w:p></w:body></w:document>')
    const companionConfig = {
      mcpPapers: argv.includes('--mcp-workflows') ? await createMcpPapers(smokeRoot) : undefined,
      mcpOnly: argv.includes('--mcp-only'), mcpPort: Number(argValue(argv, '--mcp-port') ?? 28769),
      semanticDir: argValue(argv, '--mcp-semantic-dir') ? path.resolve(argValue(argv, '--mcp-semantic-dir')) : undefined,
      semanticDownload: argv.includes('--mcp-semantic-download'),
      semanticOffline: argv.includes('--mcp-semantic-offline'),
      semanticReplay: Boolean(replay),
      semanticFixture: argv.includes('--mcp-semantic-benchmark') ? { titles:corpus(argv.includes('--mcp-semantic-1k')?1000:10000), topics } : undefined,
      mcpClients: argv.includes('--mcp-clients'), mcpRestart: Boolean(restart),
      mcpCrash: argv.includes('--mcp-crash'),
      mcpLifecycle: argv.includes('--mcp-lifecycle'),
      mcpWorkflows: argv.includes('--mcp-workflows'),
      mcpCitations: argv.includes('--mcp-citations'),
      mcpSettings: argv.includes('--mcp-settings'), mcpScope: argv.includes('--mcp-scope'),
      simpleReadingOnly: argv.includes('--simple-reading-only'),
      simpleReadingInterruptionOnly: argv.includes('--simple-reading-interruption-only'), closeBeforePanel: argv.includes('--simple-reading-close-before-panel'), closeDelayMs: Number(argValue(argv, '--simple-reading-close-delay-ms') ?? 0), secondPdfPath,
      longPdfOnly: argv.includes('--long-pdf-only'), longPdfPath, documentPerformanceOnly: argv.includes('--document-performance-only'),
      evidenceOnly: argv.includes('--evidence-only'),
      wordBytes: argv.includes('--chat-files-only') ? Array.from(await wordFixture.generateAsync({ type: 'uint8array' })) : undefined,
      pluginID, profileDir, dataDir, pdfPath, referencePdfPath, reportPath, origin: stub.origin, upgradeXpi,
      translationPapers: argValue(argv, '--translation-papers') ? path.resolve(argValue(argv, '--translation-papers')) : undefined,
      token: SYNTHETIC_TOKEN, sentences: PDF_SENTENCES, translationMarker: TRANSLATION_MARKER,
      figureCaption: FIGURE_CAPTION, figureMarker: FIGURE_MARKER,
      figureFollowupPrompt: FIGURE_FOLLOWUP_PROMPT, figureFollowupMarker: FIGURE_FOLLOWUP_MARKER,
      figureCurrentMarker: FIGURE_CURRENT_MARKER,
      captureMarker: CAPTURE_MARKER, captureCurrentMarker: CAPTURE_CURRENT_MARKER,
      markdown: {
        marker: MARKDOWN_MARKER,
        user: createMarkdownFixture("user", stub.origin),
        assistant: createMarkdownFixture("assistant", stub.origin),
      },
      machineOnly: argv.includes('--machine-only'), machineLive: argv.includes('--machine-live'),
      pdfReflowOnly: argv.includes('--pdf-reflow-only'),
      translationFilesOnly: argv.includes('--translation-files-only'), pdfTranslationOnly: argv.includes('--pdf-translation-only'), pdfStatusOnly: argv.includes('--pdf-status-only'), pdfAI: argv.includes('--pdf-ai'), pdfPartial: argv.includes('--pdf-partial'), pdfViewerFixture: argValue(argv, '--pdf-viewer-fixture') ? path.resolve(argValue(argv, '--pdf-viewer-fixture')) : undefined, pdfEngineArchive: argValue(argv, '--pdf-engine-archive') ? path.resolve(argValue(argv, '--pdf-engine-archive')) : undefined, pdfEngineSettingsCheck: argv.includes('--pdf-engine-settings-check'), pdfEngineOnly: argv.includes('--pdf-engine-only'), pdfEngineSetupOnly: argv.includes('--pdf-engine-setup-only'),
      sidebarRecoveryOnly: argv.includes('--sidebar-recovery-only'), sidebarHostCollapseOnly: argv.includes('--sidebar-host-collapse-only'), sidebarUIOnly: argv.includes('--sidebar-ui-only'),
      classificationOnly: argv.includes('--classification-only'), lineageOnly: argv.includes('--lineage-only'),
      itemManagementOnly, itemManagementFollowups, itemManagementAttachmentsOnly, itemManagementExportsOnly, itemManagementScopeOnly, itemManagementMetadataOnly, pdfBookmarksOnly,
      itemManagementCompanions, itemManagementExtended: argv.includes('--item-management-extended'),
      expectedZoteroVersion: argValue(argv, '--expected-zotero-version'),
      settingsHostsOnly: argv.includes('--settings-hosts-only'), lifecycleOnly: argv.includes('--lifecycle-only'),
      modelThinkingOnly: argv.includes('--model-thinking-only'), byokThinkingOnly: argv.includes('--byok-thinking-only'),
      figuresOnly: argv.includes('--figures-only'), restart,
      jadenseModeOnly: argv.includes('--jadense-mode-only'),
      webdavOnly: argv.includes('--webdav-only'),
      webdavCapsule: webdav?.capsule,
      webdavFixture: webdavPeerFixture?.path || path.join(smokeRoot, 'mock-webdav.json'),
      webdavPeer: Boolean(webdavPeerFixture),
      chatFilesOnly: argv.includes('--chat-files-only'), cloudOCROnly: argv.includes('--cloud-ocr-only'), settingsSimplificationOnly: argv.includes('--settings-simplification-only'), featureSettingsOnly: argv.includes('--webdav-only') || argv.includes('--settings-simplification-only') || argv.includes('--feature-settings-only') || argv.includes('--analysis-annotation-settings-only'), analysisAnnotationSettingsOnly: argv.includes('--analysis-annotation-settings-only'), engineStorageOnly: argv.includes('--engine-storage-only'), engineStorageParent: argValue(argv, '--engine-storage-parent'),
      analysisRuntimeOnly: argv.includes('--analysis-runtime-only'), diagnosticsOnly: argv.includes('--diagnostics-only'),
      selectionOnly: argv.includes('--selection-only'), modelToastOnly: argv.includes('--model-toast-only'),
      literatureOnly: argv.includes('--literature-only') || argv.includes('--analysis-runtime-only'),
      ocrOnly: argv.includes('--ocr-only'), ocrGeometry: argv.includes('--ocr-geometry'),
      chatSidebarOnly: argv.includes('--chat-sidebar-only'), shellOnly: argv.includes('--shell-only'), titlebarOnly: argv.includes('--titlebar-only'),
      screenshots: argv.includes('--screenshots'), screenshotDir: smokeRoot, appearanceLanguage,
      documentsOnly: argv.includes('--documents-only'), analysisOnly: argv.includes('--analysis-only'), sidebarOnly: argv.includes('--sidebar-only'),
      documentRestart: argv.includes('--document-restart'),
    }
    await writeCompanion(extensionsDir, companionConfig)
    await writeFile(path.join(profileDir, "user.js"), [
      'user_pref("extensions.autoDisableScopes", 0);',
      'user_pref("extensions.enabledScopes", 15);',
      'user_pref("extensions.update.enabled", false);',
      ...(itemManagementOnly || argv.includes('--mcp-only') ? [
        'user_pref("extensions.zotero.retractions.enabled", false);',
        'user_pref("extensions.zotero.automaticScraperUpdates", false);',
        'user_pref("app.update.disabledForTesting", true);',
      ] : []),
      // Seed explicit before-values without Linter rewriting them during fixture creation.
      ...(itemManagementCompanions.some(id => id.startsWith('zotero-format-metadata@'))
        ? ['user_pref("extensions.zotero.formatmetadata.lint.onAdded", false);'] : []),
      'user_pref("extensions.jadenseInZotero.quickStartShown", true);',
      `user_pref("intl.locale.requested", ${JSON.stringify(argValue(argv, "--host-language") ?? "zh-CN")});`,
      ...(argValue(argv, "--display-scale") === "1.5" ? ['user_pref("layout.css.devPixelsPerPx", "1.5");'] : []),
      'user_pref("extensions.jadenseInZotero.displayLanguage", ' + JSON.stringify(appearanceLanguage || "zh-CN") + ');',
      "",
    ].join("\n"))
    const stdoutPath = path.join(smokeRoot, 'zotero.stdout.log')
    const stderrPath = path.join(smokeRoot, 'zotero.stderr.log')
    stdout = await open(stdoutPath, 'w')
    stderr = await open(stderrPath, 'w')
    const engineEnvironment = { ...process.env }
    if (argv.includes('--mcp-only')) Object.assign(engineEnvironment, { TEMP:smokeRoot, TMP:smokeRoot, TMPDIR:smokeRoot })
    if (argv.includes('--pdf-engine-archive')) {
      const home = path.join(smokeRoot, 'empty-home'); await mkdir(home)
      Object.assign(engineEnvironment, { PATH: path.join(process.env.SystemRoot, 'System32'), HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, UV_CACHE_DIR: path.join(home, 'uv-cache'), UV_PYTHON_INSTALL_DIR: path.join(home, 'python'), PYTHONNOUSERSITE: '1' })
      delete engineEnvironment.PYTHONPATH; delete engineEnvironment.PYTHONHOME
    }
    const runPhase = async config => {
      if(argv.includes('--measure-local')) Object.assign(config,{measureLocal:true,launchedAt:Date.now()})
      await writeFile(path.join(profileDir, 'smoke-config.json'), JSON.stringify(config))
      child = spawn(executable, ['-no-remote', '-profile', profileDir, '-datadir', dataDir, '-ZoteroDebugText'], {
        windowsHide: true, detached: process.platform === 'linux', env: engineEnvironment, stdio: ['ignore', stdout.fd, stderr.fd],
      })
      let spawnError, previousStage
      child.once('error', error => { spawnError = error })
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (spawnError) throw spawnError
        const result = await readFile(config.reportPath, 'utf8').then(JSON.parse).catch(() => undefined)
        if (result?.stage && result.stage !== previousStage) {
          previousStage = result.stage
          console.log(`Research smoke: ${previousStage}`)
          if (previousStage === 'mcp-client-ready') await verifyClients(profileDir, config.mcpPort)
        }
        if (result?.state === 'failed') throw new Error(`${result.error}\nManager: ${result.managerStatus}`)
        if (result?.state === 'passed') return result
        await delay(250)
      }
      throw new Error(`Research smoke timed out at ${previousStage ?? 'companion startup'}`)
    }
    const report = await runPhase(companionConfig)
    if (webdav) {
      if (![...webdav.objects.keys()].some(path => path.includes('/chat/writers/'))) throw new Error('WebDAV chat missing')
      report.checks.push(webdav.capsule ? 'webdav-native-zip' : 'webdav-fetch')
    }
    if (report.validateInstallation) {
      const failures = validateInstalledSmokeLog({
        stdout: await readFile(stdoutPath, 'utf8'), stderr: await readFile(stderrPath, 'utf8'), pluginId: pluginID,
      })
      if (failures.length) throw new Error(failures.join('\n'))
      report.checks.push('installed-startup-registration')
    }
    if (restart) {
      await stopIsolatedProcess(child, profileDir)
      child = undefined
      if (process.platform==='win32' && companionConfig.mcpOnly) {
        // File handles in content processes can outlive the application after
        // the simulated crash. Never remove the lock or touch another profile.
        const deadline=Date.now()+20000
        for (;;) {
          try {
            const lock=await open(path.join(profileDir,'parent.lock'),'r+')
            await lock.close()
            break
          } catch (error) {
            if(error.code==='ENOENT') break
            if(Date.now()>deadline) throw new Error('The isolated Zotero profile is still locked')
            await delay(250)
          }
        }
      }
      if (argv.includes('--mcp-semantic-save') && argv.includes('--keep-temp') && !replay) await saveSemanticCheckpoint(smokeRoot,companionConfig)
      if (restart === 'webdavResume') await main(argv, { path: companionConfig.webdavFixture, drive: webdav })
      const before = stub.requests.length
      const restored = await runPhase({
        ...companionConfig, upgradeXpi: undefined, resuming: true, [restart]: true,
        reportPath: path.join(smokeRoot, 'restart-report.json'),
      })
      const requests = stub.requests.slice(before)
      if (webdav && (webdav.objects.size !== 1 || ![...webdav.objects.keys()][0].includes('/retired.'))) {
        throw new Error('WebDAV cleanup failed')
      }
      if (restart === 'analysisResume' && requests.some(row => ['analysis-jadense', 'analysis-byok'].includes(row.kind))) {
        throw new Error('Cold restart regenerated completed analysis')
      }
      if (restart === 'longPdfResume' && requests.some(row => row.kind === 'long-pdf-summary')) {
        throw new Error('Cold restart unnecessarily regenerated document summaries')
      }
      if (restart === 'resumeOnly' && requests.filter(row => row.kind === 'document-performance-translation').length !== 1) {
        throw new Error('Native resume must translate only the remaining chunk')
      }
      report.checks.push(...restored.checks)
    }
    if (stub.failures.length) throw new Error(stub.failures.join("\n"))
    if (argv.includes('--sidebar-recovery-only') || companionConfig.settingsSimplificationOnly) {
      if (stub.requests.some(request => !['model-catalog', 'account-profile', 'points-status'].includes(request.kind))) throw new Error('Sidebar recovery dispatched a business request')
      report.checks.push('no-generation-or-upload-request')
    }
    for (const kind of report.expectedRequests ?? []) {
      if (stub.requests.filter(row => row.kind === kind).length !== 1) throw new Error('Expected one request for ' + kind)
    }
    if (stub.requests.some((request) => request.kind === "points-check-in")) throw new Error("Plugin UI must never dispatch a direct check-in POST")
    report.checks.push("no-plugin-check-in-post")
    await writeFile(reportPath, JSON.stringify(report, null, 2))
    passed = true
    if (argv.includes("--hold-open")) { console.log(`Isolated Manager held open: ${smokeRoot}`); await delay(900_000) }
    console.log(`Research XPI smoke passed: ${report.checks.join(", ")}.`)
  } finally {
    await writeFile(path.join(smokeRoot, "request-summary.json"), JSON.stringify({ requests: stub.requests, failures: stub.failures }, null, 2))
    if (child) await stopIsolatedProcess(child, profileDir)
    await Promise.all([stdout?.close(), stderr?.close()])
    await new Promise((resolve) => stub.server.close(resolve))
    if (passed && !argv.includes("--keep-temp") && !argv.includes("--screenshots")) {
      await removeSmokeRoot(smokeRoot)
    } else {
      console.log(`Research smoke artifacts: ${smokeRoot}`)
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
}
