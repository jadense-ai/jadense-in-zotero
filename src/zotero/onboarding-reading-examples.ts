import type { OnboardingExample } from "./onboarding-demo-types"

const sourceTitle = ["Urban Street Tree Shade and Pavement Temperature", "城市街道树荫与路面温度"] as const
const translatedTitle = ["城市街道树荫与路面温度", "Urban Street Tree Shade and Pavement Temperature"] as const
const journalSourceP3 = ["Urban Forestry & Urban Greening · p. 3", "城市林业与城市绿化 · 第 3 页"] as const
const journalTranslatedP3 = ["城市林业与城市绿化 · 第 3 页", "Urban Forestry & Urban Greening · p. 3"] as const
const journalSourceP6 = ["Urban Forestry & Urban Greening · p. 6", "城市林业与城市绿化 · 第 6 页"] as const
const journalTranslatedP6 = ["城市林业与城市绿化 · 第 6 页", "Urban Forestry & Urban Greening · p. 6"] as const

const enLegend = [["Shade", "Shade"], ["Sun", "Sun"]] as const
const zhLegend = [["树荫", "树荫"], ["日照", "日照"]] as const
const sourceLegend = [enLegend[0], enLegend[1]] as const
const translatedLegend = [zhLegend[0], zhLegend[1]] as const

const methodsEnglish = [
  {
    heading: ["2. Field measurements", "2. Field measurements"],
    text: ["Across six streets, we paired 18 shaded and sunlit sites by pavement material and recorded readings on three clear days.", "Across six streets, we paired 18 shaded and sunlit sites by pavement material and recorded readings on three clear days."],
  },
  {
    heading: ["2.1 Timing & controls", "2.1 Timing & controls"],
    text: ["Between 12:00 and 14:00, each shaded site and its sunlit partner were measured at the same time.", "Between 12:00 and 14:00, each shaded site and its sunlit partner were measured at the same time."],
    highlight: ["measured at the same time", "measured at the same time"],
    highlightTone: "amber" as const,
  },
  {
    heading: ["2.2 Surface sensor", "2.2 Surface sensor"],
    text: ["An infrared thermometer logged pavement temperature while ambient air temperature was recorded separately.", "An infrared thermometer logged pavement temperature while ambient air temperature was recorded separately."],
  },
] as const

const sourceMethodsForTranslation = [
  {
    heading: ["2. Field measurements", "2. 实地测量"],
    text: ["Across six streets, we paired 18 shaded and sunlit sites by pavement material over three clear days.", "在 6 条街道按路面材料配对 18 个树荫与日照测点，连续 3 个晴天采样。"],
  },
  {
    heading: ["2.1 Timing & controls", "2.1 测量时间与条件"],
    text: ["Between 12:00 and 14:00, each shaded site and its sunlit partner were measured simultaneously.", "12:00 至 14:00，每组树荫与日照测点同时读数。"],
  },
  {
    heading: ["2.2 Surface sensor", "2.2 传感器记录指标"],
    text: ["The infrared thermometer measured pavement surface temperature. Air temperature was recorded separately.", "红外测温仪记录路面表面温度，环境气温另行记录。"],
    highlight: ["measured pavement surface temperature", "红外测温仪记录路面表面温度"],
    highlightTone: "jade" as const,
  },
] as const

const translatedMethods = [
  {
    heading: ["2. 实地测量", "2. Field measurements"],
    text: ["在 6 条街道上按路面材料配对 18 个树荫与日照测点，在 3 个晴天进行成对测量。", "Across six streets, we paired 18 shaded and sunlit sites by pavement material over three clear days."],
  },
  {
    heading: ["2.1 测量时间与条件", "2.1 Timing & controls"],
    text: ["在 12:00 至 14:00 之间，每组树荫测点与日照测点同步读数。", "Between 12:00 and 14:00, each shaded site and its sunlit partner were measured simultaneously."],
  },
  {
    heading: ["2.2 传感器记录指标", "2.2 Surface sensor"],
    text: ["红外测温仪专门记录路面表面温度，环境气温则另行记录。", "The infrared thermometer measured pavement surface temperature. Air temperature was recorded separately."],
    highlight: ["红外测温仪专门记录路面表面温度", "measured pavement surface temperature"],
    highlightTone: "jade" as const,
  },
] as const

const sourceResults = [
  {
    heading: ["3. Results", "3. 测量结果"],
    text: ["At 13:00, pavement averaged 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—the widest paired gap.", "13:00 时树荫均温 31.2\u00A0°C，日照处 35.4\u00A0°C，配对温差全天最大。"],
  },
  {
    heading: ["3.1 Afternoon profile", "3.1 午后时段对比"],
    text: ["Shade stayed cooler across all three times; Figure\u00A01 compares the six group means.", "三个时段树荫下均更凉爽，图\u00A01 用同一标尺对比了六组均值。"],
  },
] as const

const translatedResults = [
  {
    heading: ["3. 测量结果", "3. Results"],
    text: ["13:00 时树荫均温 31.2\u00A0°C，日照处 35.4\u00A0°C，配对温差全天最大。", "At 13:00, pavement averaged 31.2\u00A0°C in shade and 35.4\u00A0°C in sun—the widest paired gap."],
  },
  {
    heading: ["3.1 午后时段对比", "3.1 Afternoon profile"],
    text: ["三个时段树荫下均更凉爽，图\u00A01 用同一标尺对比了六组均值。", "Shade stayed cooler across all three times; Figure\u00A01 compares the six group means."],
  },
] as const

const temperaturePoints = [
  { label: ["12:00", "12:00"], shade: 30.9, sun: 34.3 },
  { label: ["13:00", "13:00"], shade: 31.2, sun: 35.4 },
  { label: ["14:00", "14:00"], shade: 32.0, sun: 35.7 },
] as const

const formulaParts = {
  left: "ΔT",
  terms: [["T", "sun"], ["T", "shade"]] as const,
  result: "35.4 − 31.2 = 4.2\u00A0°C",
}

const selectionSource = [
  "At 13:00, mean pavement temperature was 31.2\u00A0°C in shade and 35.4\u00A0°C in direct sun. Canopy cover limits direct radiation, while evapotranspiration may also contribute to cooling.",
  "13:00 时，树荫下的平均路面温度为 31.2\u00A0°C，日照处为 35.4\u00A0°C。树冠覆盖能减少太阳直射，蒸散也可能带来降温。",
] as const
const selectionTranslation = [selectionSource[1], selectionSource[0]] as const

export const readingExamples = {
  "selection-translation": {
    stages: [
      {
        label: ["免密钥直译", "Keyless translation"],
        chrome: { kind: "badge", label: ["Bing · EN → 中文", "Bing · ZH → EN"] },
        surface: "reader",
        blocks: [
          {
            kind: "excerpt",
            text: selectionSource,
            emphasis: ["evapotranspiration", "蒸散"],
            tone: "selection",
          },
          {
            kind: "popup",
            flat: true,
            translation: selectionTranslation,
            showServices: true,
          },
        ],
      },
      {
        label: ["AI 语境精译", "AI translation"],
        chrome: { kind: "badge", label: ["附术语说明", "Term notes"], active: true },
        surface: "result",
        blocks: [
          {
            kind: "popup",
            aiMode: true,
            flat: true,
            translation: selectionTranslation,
            emphasis: ["蒸散", "evapotranspiration"],
            terms: [
              {
                term: ["蒸散 · evapotranspiration", "Evapotranspiration"],
                explain: ["植物蒸腾与地表水分蒸发的合称，都会吸收热量并促进降温。", "Combined moisture release from plants and surfaces that draws away heat."],
              },
              {
                term: ["太阳直射 · direct radiation", "Direct radiation"],
                explain: ["指未被树冠遮挡、直接照射到路面的太阳辐射。", "Sunlight reaching the pavement directly without canopy obstruction."],
              },
            ],
            note: ["原文用 may 限定蒸散的贡献，译文如实保留了这一措辞。", "Preserves the authors’ cautious “may” instead of overstating causation."],
          },
        ],
      },
    ],
  },
  reading: {
    stages: [
      {
        label: ["原 PDF", "Original PDF"],
        chrome: { kind: "reader", pills: [{ label: ["双栏原页", "Two-column"] }] },
        surface: "reader",
        blocks: [
          { kind: "paper", title: [sourceTitle[0], sourceTitle[0]], page: [journalSourceP3[0], journalSourceP3[0]], columns: true, sections: methodsEnglish },
        ],
      },
      {
        label: ["简阅正文", "Reading mode"],
        chrome: { kind: "reader", pills: [{ label: ["阅读", "Read"], active: true }, { label: ["Aa", "Aa"], control: true }] },
        surface: "result",
        blocks: [
          {
            kind: "paper",
            title: [sourceTitle[0], sourceTitle[0]],
            page: [journalSourceP3[0], journalSourceP3[0]],
            reflowed: true,
            sections: methodsEnglish.map(({ heading, text }) => ({ heading, text })),
          },
        ],
      },
    ],
  },
  "reading-translation": {
    stages: [
      {
        label: ["原 PDF", "Original PDF"],
        chrome: { kind: "reader", pills: [{ label: ["原页可批注", "Annotations active"] }] },
        surface: "reader",
        blocks: [
          { kind: "paper", title: sourceTitle, page: journalSourceP3, columns: true, sections: sourceMethodsForTranslation },
        ],
      },
      {
        label: ["简阅译文", "Translated view"],
        chrome: { kind: "reader", pills: [{ label: ["阅读", "Read"] }, { label: ["定位", "Locate"], active: true }] },
        surface: "result",
        blocks: [
          { kind: "paper", title: translatedTitle, page: journalTranslatedP3, reflowed: true, sections: translatedMethods },
          {
            kind: "text",
            text: ["第 3 / 8 页 · 点击段落即可定位左栏原页，中途暂停也能接着补译。", "Page 3 / 8 · Click any paragraph to locate the source page; pauses resume cleanly."],
          },
        ],
      },
    ],
  },
  "outline-translation": {
    stages: [
      {
        label: ["原目录", "Original outline"],
        chrome: { kind: "outline", title: ["PDF 大纲", "PDF outline"], translated: false },
        surface: "reader",
        blocks: [
          {
            kind: "outline",
            translated: false,
            items: [
              { text: ["1 Introduction", "1 引言"], page: "1", level: 0 },
              { text: ["2 Field measurements", "2 实地测量"], page: "3", level: 0, expanded: true },
              { text: ["2.1 Timing and controls", "2.1 测量时间与条件"], page: "3", level: 1 },
              { text: ["2.2 Sensor readings", "2.2 传感器读数"], page: "4", level: 1 },
              { text: ["3 Results", "3 测量结果"], page: "6", level: 0, expanded: true },
              { text: ["3.1 Across the afternoon", "3.1 午后时段对比"], page: "6", level: 1 },
            ],
          },
        ],
      },
      {
        label: ["译文目录", "Translated outline"],
        chrome: { kind: "outline", title: ["PDF 大纲", "PDF outline"], translated: true },
        surface: "result",
        blocks: [
          {
            kind: "outline",
            translated: true,
            items: [
              { text: ["1 引言", "1 Introduction"], page: "1", level: 0 },
              { text: ["2 实地测量", "2 Field measurements"], page: "3", level: 0, expanded: true },
              { text: ["2.1 测量时间与条件", "2.1 Timing and controls"], page: "3", level: 1 },
              { text: ["2.2 路面温度读数", "2.2 Pavement temperature readings"], page: "4", level: 1, edited: true },
              { text: ["3 测量结果", "3 Results"], page: "6", level: 0, expanded: true },
              { text: ["3.1 午后时段对比", "3.1 Across the afternoon"], page: "6", level: 1 },
            ],
          },
        ],
      },
    ],
  },
  "bilingual-pdf": {
    topBar: [
      { label: ["对照阅读", "Side by side"], active: true },
      { label: ["同步滚动", "Sync scroll"], pill: true },
      { label: ["第 6 / 8 页", "Page 6 / 8"] },
    ],
    stages: [
      {
        label: ["原 PDF", "Original PDF"],
        surface: "document",
        blocks: [
          {
            kind: "paper",
            title: sourceTitle,
            page: journalSourceP6,
            sections: sourceResults,
            columns: true,
            formula: formulaParts,
            chart: {
              title: ["Fig. 1. Pavement temp. (°C)", "图 1. 路面温度对比 (°C)"],
              legend: [
                [sourceLegend[0][0], translatedLegend[0][0]],
                [sourceLegend[1][0], translatedLegend[1][0]],
              ],
              unit: "°C",
              points: temperaturePoints,
            },
          },
        ],
      },
      {
        label: ["译文 PDF", "Translated PDF"],
        surface: "result",
        blocks: [
          {
            kind: "paper",
            title: translatedTitle,
            page: journalTranslatedP6,
            sections: translatedResults,
            columns: true,
            formula: formulaParts,
            chart: {
              title: ["图 1. 路面温度对比 (°C)", "Fig. 1. Pavement temp. (°C)"],
              legend: [
                [translatedLegend[0][0], sourceLegend[0][0]],
                [translatedLegend[1][0], sourceLegend[1][0]],
              ],
              unit: "°C",
              points: temperaturePoints,
            },
          },
        ],
      },
    ],
  },
} as const satisfies Record<string, OnboardingExample>
