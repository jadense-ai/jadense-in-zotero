import type { OnboardingExample } from "./onboarding-demo-types"

const studyEn = ["Urban Street Tree Shade and Pavement Temperature", "Urban Street Tree Shade and Pavement Temperature"] as const
const resultsEn = [
  "At 13:00, mean pavement temperature was 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—a difference of 4.2\u00A0°C.",
  "At 13:00, mean pavement temperature was 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—a difference of 4.2\u00A0°C.",
] as const
const methodsText = [
  "6 条街道配对 18 个测点，连续 3 个晴天于 12:00、13:00、14:00 同步测量。",
  "18 matched sites on 6 streets, measured simultaneously at 12:00, 13:00, and 14:00 over 3 clear days.",
] as const

const chart = {
  title: ["Fig. 1. Mean pavement temperature (°C)", "Fig. 1. Mean pavement temperature (°C)"],
  legend: [["Shade", "Shade"], ["Sun", "Sun"]] as const,
  unit: "°C",
  points: [
    { label: ["12:00", "12:00"], shade: 30.9, sun: 34.3 },
    { label: ["13:00", "13:00"], shade: 31.2, sun: 35.4 },
    { label: ["14:00", "14:00"], shade: 32.0, sun: 35.7 },
  ],
  selected: true,
  peakCallout: ["+4.2\u00A0°C", "+4.2\u00A0°C"],
  actionLabel: ["图片解读", "Explain figure"],
} as const

export const researchExamples = {
  "paper-chat": {
    stages: [
      {
        label: ["围绕论文提问", "Ask about the paper"],
        surface: "workspace",
        blocks: [
          {
            kind: "chat",
            question: ["树荫比日照凉多少？怎么对比的？", "How much cooler was the shade, and how was it measured?"],
            answer: [
              ["13:00 的平均温差最大，达到 4.2\u00A0°C", "The mean gap peaked at 4.2\u00A0°C at 13:00"],
              { cite: "1" },
              ["。研究者在 3 个晴天的同一时段，对树荫和日照测点做了成对测量", ". The study measured matched shaded and sunlit sites at the exact same times over three clear days"],
              { cite: "2" },
              ["。", "."],
            ],
            citation: {
              cite: "1",
              location: ["PDF 第 4 页 · 3.1 Pavement temperature", "PDF p. 4 · 3.1 Pavement temperature"],
              quote: resultsEn,
            },
          },
        ],
      },
      {
        label: ["点引用跳回原文", "Jump straight to the page"],
        surface: "result",
        blocks: [
          {
            kind: "paper",
            title: studyEn,
            page: ["Urban Forestry · p. 4 / 8", "Urban Forestry · p. 4 / 8"],
            columns: true,
            sections: [
              {
                heading: ["3.1 Pavement temperature", "3.1 Pavement temperature"],
                text: resultsEn,
                highlight: ["a difference of 4.2\u00A0°C", "a difference of 4.2\u00A0°C"],
                highlightTone: "jade",
              },
              {
                heading: ["3.2 Afternoon profile", "3.2 Afternoon profile"],
                text: [
                  "Shaded sites stayed cooler across all three hours. The widest gap appeared at 13:00 when direct solar load peaked across open asphalt.",
                  "Shaded sites stayed cooler across all three hours. The widest gap appeared at 13:00 when direct solar load peaked across open asphalt.",
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  "figure-explanation": {
    stages: [
      {
        label: ["在 PDF 里框住图表", "Capture a figure in PDF"],
        surface: "reader",
        blocks: [
          { kind: "chart", chart },
          {
            kind: "text",
            label: ["自动附带第 2 页实验方法", "Auto-linked · p. 2 Methods"],
            text: methodsText,
          },
        ],
      },
      {
        label: ["结合全文讲明白", "Explained with paper context"],
        surface: "result",
        blocks: [
          {
            kind: "chat",
            attachments: [["图 1 · 第 4 页", "Fig. 1 · p. 4"], ["已关联全文", "Paper linked"]],
            question: ["温差何时最大？这组数据怎么测的？", "When is the gap widest, and how was it sampled?"],
            answer: [
              [
                "三个时段里 13:00 降温最明显（4.2\u00A0°C）。结合第 2 页方法可知，数据来自 6 条街道 18 组配对测点的同步采样。",
                "Cooling peaked at 13:00 (4.2\u00A0°C). From page 2, 18 pavement-matched pairs across 6 streets were measured simultaneously.",
              ],
            ],
          },
          {
            kind: "table",
            columns: [["时段", "Time"], ["树荫", "Shade"], ["日照", "Sun"], ["温差", "Gap"]],
            rows: [
              [["12:00", "12:00"], ["30.9\u00A0°C", "30.9\u00A0°C"], ["34.3\u00A0°C", "34.3\u00A0°C"], ["3.4\u00A0°C", "3.4\u00A0°C"]],
              [["13:00", "13:00"], ["31.2\u00A0°C", "31.2\u00A0°C"], ["35.4\u00A0°C", "35.4\u00A0°C"], ["4.2\u00A0°C", "4.2\u00A0°C"]],
              [["14:00", "14:00"], ["32.0\u00A0°C", "32.0\u00A0°C"], ["35.7\u00A0°C", "35.7\u00A0°C"], ["3.7\u00A0°C", "3.7\u00A0°C"]],
            ],
            highlighted: [1],
          },
        ],
      },
    ],
  },
  "paper-analysis": {
    stages: [
      {
        label: ["解析详情", "Analysis details"],
        chrome: {
          kind: "tabs",
          tabs: [
            { label: ["解析总结", "Summary"] },
            { label: ["解析笔记", "Notes"], active: true },
          ],
        },
        surface: "workspace",
        blocks: [
          {
            kind: "notes",
            items: [
              {
                category: ["研究方法", "Methods"],
                tone: "method",
                page: ["第 2 页", "p. 2"],
                text: ["6 条街道 18 组配对测点，连测 3 个晴天。", "18 matched pairs across 6 streets over 3 clear days."],
              },
              {
                category: ["关键证据", "Evidence"],
                tone: "evidence",
                page: ["第 4 页", "p. 4"],
                text: ["13:00 树荫均温 31.2\u00A0°C，日照 35.4\u00A0°C，温差 4.2\u00A0°C。", "At 13:00, shade averaged 31.2\u00A0°C vs. 35.4\u00A0°C in sun."],
              },
              {
                category: ["研究结论", "Finding"],
                tone: "result",
                page: ["第 6 页", "p. 6"],
                text: ["遮蔽直射是主要原因，蒸散可能进一步助益降温。", "Blocking direct sun drives cooling; evapotranspiration may add to it."],
              },
            ],
          },
        ],
      },
      {
        label: ["写入 Zotero 原页高亮", "Saved as native highlights"],
        surface: "result",
        blocks: [
          {
            kind: "paper",
            title: studyEn,
            page: ["Urban Forestry · p. 4 / 8", "Urban Forestry · p. 4 / 8"],
            columns: true,
            sections: [
              {
                heading: ["3.1 Pavement temperature", "3.1 Pavement temperature"],
                text: resultsEn,
                highlight: ["31.2\u00A0°C in shade and 35.4\u00A0°C in sun", "31.2\u00A0°C in shade and 35.4\u00A0°C in sun"],
                highlightTone: "amber",
              },
              {
                heading: ["3.2 Discussion", "3.2 Discussion"],
                text: [
                  "Matching pavement material controlled surface albedo across pairs.",
                  "Matching pavement material controlled surface albedo across pairs.",
                ],
              },
            ],
            noteCallout: {
              category: ["关键证据", "Evidence"],
              tone: "evidence",
              text: ["13:00 实测降温 4.2\u00A0°C，为全天最显著配对温差。", "4.2\u00A0°C cooling at 13:00 is the strongest paired difference."],
            },
          },
        ],
      },
    ],
  },
  "scanned-ocr": {
    stages: [
      {
        label: ["无文字层的扫描页", "Scanned image page"],
        surface: "reader",
        blocks: [
          {
            kind: "paper",
            title: ["Appendix A · Surface Temperature Log", "Appendix A · Surface Temperature Log"],
            page: ["Scanned PDF · p. 7", "Scanned PDF · p. 7"],
            scanned: true,
            sections: [
              { heading: ["Field notes", "Field notes"], text: ["Clear-sky paired sites, mean shade and sun readings (°C).", "Clear-sky paired sites, mean shade and sun readings (°C)."] },
            ],
            scannedTable: {
              headers: [["Time", "Time"], ["Shade (°C)", "Shade (°C)"], ["Sun (°C)", "Sun (°C)"]],
              rows: [
                ["12:00", "30.9", "34.3"],
                ["13:00", "31.2", "35.4"],
                ["14:00", "32.0", "35.7"],
              ],
            },
          },
        ],
      },
      {
        label: ["识别成正文与表格", "Extracted text & table"],
        surface: "result",
        blocks: [
          {
            kind: "excerpt",
            label: ["识别正文", "Recognized text"],
            text: ["Clear-sky paired sites, mean shade and sun readings (°C).", "Clear-sky paired sites, mean shade and sun readings (°C)."],
          },
          {
            kind: "table",
            columns: [["时段", "Time"], ["树荫 (°C)", "Shade (°C)"], ["日照 (°C)", "Sun (°C)"]],
            rows: chart.points.map(point => [point.label, [point.shade.toFixed(1), point.shade.toFixed(1)], [point.sun.toFixed(1), point.sun.toFixed(1)]]),
          },
          {
            kind: "text",
            text: ["已生成可复制文字与结构化表格，可直接衔接解析与引文提取。", "Clean text and tables ready for paper analysis and citation extraction."],
          },
        ],
      },
    ],
  },
  "reference-verification": {
    stages: [
      {
        label: ["PDF 文末引文", "Citations in PDF"],
        surface: "reader",
        blocks: [
          {
            kind: "paper",
            title: studyEn,
            page: ["Page 8 / 8 · References", "Page 8 / 8 · References"],
            sections: [
              { heading: ["[1] Lin & Zhou (2024)", "[1] Lin & Zhou (2024)"], text: ["Street tree canopies and the thermal environment of urban roads. Urban Forestry.", "Street tree canopies and the thermal environment of urban roads. Urban Forestry."] },
              { heading: ["[2] Zhang (2023)", "[2] Zhang (2023)"], text: ["Matched road temperature measurements under clear skies.", "Matched road temperature measurements under clear skies."] },
              { heading: ["[3] Wu (2022)", "[3] Wu (2022)"], text: ["Urban shade and pedestrian thermal comfort…", "Urban shade and pedestrian thermal comfort…"] },
            ],
          },
        ],
      },
      {
        label: ["核对并去重导入", "Verify & import cleanly"],
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["[1] Lin & Zhou (2024)", "[1] Lin & Zhou (2024)"],
                detail: ["街道树冠与城市道路热环境", "Street tree canopies & road thermal env."],
                doi: "DOI 10.0000/ufug.2024.001",
                checkbox: true,
                checked: true,
                status: ["精确匹配", "Exact match"],
                tone: "success",
              },
              {
                title: ["[2] Zhang (2023)", "[2] Zhang (2023)"],
                detail: ["晴天路面配对测温方法", "Matched road temperature measurements"],
                skipped: true,
                status: ["文库已有 · 自动跳过", "In library · Skipped"],
                tone: "muted",
              },
              {
                title: ["[3] Wu (2022)", "[3] Wu (2022)"],
                detail: ["已有候选记录，可编辑引文后重查", "Candidate found—edit or verify again"],
                checkbox: true,
                checked: false,
                status: ["待核对", "Needs review"],
                tone: "pending",
              },
            ],
            footer: ["已勾 1 条 · 按 DOI 去重", "1 selected · DOI deduplication"],
            footerAction: ["导入「城市微气候」", "Import to “Microclimate”"],
          },
        ],
      },
    ],
  },
} as const satisfies Record<string, OnboardingExample>
