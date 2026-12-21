import type { OnboardingExample } from "./onboarding-demo-types"

const studyEn = ["Urban Street Tree Shade and Pavement Temperature", "Urban Street Tree Shade and Pavement Temperature"] as const
const resultsEn = [
  "At 13:00, mean pavement temperature was 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—a difference of 4.2\u00A0°C.",
  "At 13:00, mean pavement temperature was 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—a difference of 4.2\u00A0°C.",
] as const
const methodsText = 'onboarding-research-examples.18-matched-sites-on-6-streets-measured' as const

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
  actionLabel: 'onboarding-research-examples.explain-figure',
} as const

export const researchExamples = {
  "paper-chat": {
    stages: [
      {
        label: 'onboarding-research-examples.ask-about-the-paper',
        surface: "workspace",
        blocks: [
          {
            kind: "chat",
            question: 'onboarding-research-examples.how-much-cooler-was-the-shade-and',
            answer: [
              'onboarding-research-examples.the-mean-gap-peaked-at-4-2',
              { cite: "1" },
              'onboarding-research-examples.the-study-measured-matched-shaded-and-sunlit',
              { cite: "2" },
              ["。", "."],
            ],
            citation: {
              cite: "1",
              location: 'onboarding-research-examples.pdf-p-4-3-1-pavement-temperature',
              quote: resultsEn,
            },
          },
        ],
      },
      {
        label: 'onboarding-research-examples.jump-straight-to-the-page',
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
        label: 'onboarding-research-examples.capture-a-figure-in-pdf',
        surface: "reader",
        blocks: [
          { kind: "chart", chart },
          {
            kind: "text",
            label: 'onboarding-research-examples.auto-linked-p-2-methods',
            text: methodsText,
          },
        ],
      },
      {
        label: 'onboarding-research-examples.explained-with-paper-context',
        surface: "result",
        blocks: [
          {
            kind: "chat",
            attachments: ['onboarding-research-examples.fig-1-p-4', 'onboarding-research-examples.paper-linked'],
            question: 'onboarding-research-examples.when-is-the-gap-widest-and-how',
            answer: [
              'onboarding-research-examples.cooling-peaked-at-13-00-4-2',
            ],
          },
          {
            kind: "table",
            columns: ['onboarding-research-examples.time', 'onboarding-features.shade', 'onboarding-features.sun', 'onboarding-research-examples.gap'],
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
        label: 'onboarding-research-examples.analysis-details',
        chrome: {
          kind: "tabs",
          tabs: [
            { label: 'analysis-workspace.summary' },
            { label: 'onboarding-research-examples.notes', active: true },
          ],
        },
        surface: "workspace",
        blocks: [
          {
            kind: "notes",
            items: [
              {
                category: 'onboarding-research-examples.methods',
                tone: "method",
                page: 'onboarding-research-examples.p-2',
                text: 'onboarding-research-examples.18-matched-pairs-across-6-streets-over',
              },
              {
                category: 'onboarding-research-examples.evidence',
                tone: "evidence",
                page: 'onboarding-research-examples.p-4',
                text: 'onboarding-research-examples.at-13-00-shade-averaged-31-2',
              },
              {
                category: 'onboarding-research-examples.finding',
                tone: "result",
                page: 'onboarding-research-examples.p-6',
                text: 'onboarding-research-examples.blocking-direct-sun-drives-cooling-evapotranspiration-may',
              },
            ],
          },
        ],
      },
      {
        label: 'onboarding-research-examples.saved-as-native-highlights',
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
              category: 'onboarding-research-examples.evidence',
              tone: "evidence",
              text: 'onboarding-research-examples.4-2-c-cooling-at-13-00',
            },
          },
        ],
      },
    ],
  },
  "scanned-ocr": {
    stages: [
      {
        label: 'onboarding-research-examples.scanned-image-page',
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
        label: 'onboarding-research-examples.extracted-text-table',
        surface: "result",
        blocks: [
          {
            kind: "excerpt",
            label: 'onboarding-research-examples.recognized-text',
            text: ["Clear-sky paired sites, mean shade and sun readings (°C).", "Clear-sky paired sites, mean shade and sun readings (°C)."],
          },
          {
            kind: "table",
            columns: ['onboarding-research-examples.time', 'onboarding-research-examples.shade-c', 'onboarding-research-examples.sun-c'],
            rows: chart.points.map(point => [point.label, [point.shade.toFixed(1), point.shade.toFixed(1)], [point.sun.toFixed(1), point.sun.toFixed(1)]]),
          },
          {
            kind: "text",
            text: 'onboarding-research-examples.clean-text-and-tables-ready-for-paper',
          },
        ],
      },
    ],
  },
  "reference-verification": {
    stages: [
      {
        label: 'onboarding-research-examples.citations-in-pdf',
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
        label: 'onboarding-research-examples.verify-import-cleanly',
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["[1] Lin & Zhou (2024)", "[1] Lin & Zhou (2024)"],
                detail: 'onboarding-research-examples.street-tree-canopies-road-thermal-env',
                doi: "DOI 10.0000/ufug.2024.001",
                checkbox: true,
                checked: true,
                status: 'onboarding-research-examples.exact-match',
                tone: "success",
              },
              {
                title: ["[2] Zhang (2023)", "[2] Zhang (2023)"],
                detail: 'onboarding-research-examples.matched-road-temperature-measurements',
                skipped: true,
                status: 'onboarding-research-examples.in-library-skipped',
                tone: "muted",
              },
              {
                title: ["[3] Wu (2022)", "[3] Wu (2022)"],
                detail: 'onboarding-research-examples.candidate-found-edit-or-verify-again',
                checkbox: true,
                checked: false,
                status: 'onboarding-research-examples.needs-review',
                tone: "pending",
              },
            ],
            footer: 'onboarding-research-examples.1-selected-doi-deduplication',
            footerAction: 'onboarding-research-examples.import-to-microclimate',
          },
        ],
      },
    ],
  },
} as const satisfies Record<string, OnboardingExample>
