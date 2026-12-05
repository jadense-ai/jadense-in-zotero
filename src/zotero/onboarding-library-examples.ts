import type { OnboardingExample } from "./onboarding-demo-types"

export const libraryExamples = {
  classification: {
    stages: [
      {
        label: ["选中待整理的文献", "Selected papers"],
        surface: "workspace",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["行道树下的路面降温", "Street trees and pavement cooling"],
                detail: ["对比树荫与日照下的正午路面温差", "Compares midday temperatures in shade and sun"],
                folderFrom: ["待读", "To read"],
              },
              {
                title: ["从街景照片估算树冠遮蔽", "Estimating canopy cover from street photos"],
                detail: ["利用图像分割估算街道树冠覆盖率", "Uses image segmentation to estimate canopy cover"],
                folderFrom: ["方法笔记", "Methods notes"],
              },
              {
                title: ["高温预警的社区试点", "Community pilot for heat alerts"],
                detail: ["探讨短信预警机制与社区响应", "Evaluates SMS warnings and community response"],
                folderFrom: ["政策待阅", "Policy list"],
              },
            ],
          },
        ],
      },
      {
        label: ["核对建议，确认后归入", "Review before applying"],
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["行道树下的路面降温", "Street trees and pavement cooling"],
                checkbox: true,
                checked: true,
                folderFrom: ["待读", "To read"],
                folderTo: ["城市微气候", "Urban microclimate"],
                tone: "success",
              },
              {
                title: ["从街景照片估算树冠遮蔽", "Estimating canopy cover from street photos"],
                checkbox: true,
                checked: true,
                folderFrom: ["方法笔记", "Methods notes"],
                folderTo: ["遥感方法", "Remote sensing"],
                tone: "success",
              },
              {
                title: ["高温预警的社区试点", "Community pilot for heat alerts"],
                checkbox: true,
                checked: false,
                stayFolder: ["政策待阅", "Policy list"],
                tone: "muted",
              },
            ],
            footer: ["默认保留原分类，只应用你勾选的条目", "Keeps original folders and applies only checked rows"],
          },
        ],
      },
    ],
  },
  "frontier-radar": {
    stages: [
      {
        label: ["你的研究兴趣", "Your research interests"],
        surface: "workspace",
        blocks: [
          {
            kind: "radar-interests",
            interests: [
              ["检索增强生成", "Retrieval-augmented generation"],
              ["开放域问答", "Open-domain QA"],
              ["证据检索与评估", "Evidence retrieval"],
            ],
            details: [
              { label: ["追踪来源", "Sources"], value: ["arXiv · OpenAlex 等近期新文", "Recent papers from arXiv & OpenAlex"] },
              { label: ["筛选方式", "Screening"], value: ["按兴趣初筛并写明推荐理由", "Matches your topics with a short reason"] },
            ],
            source: ["还没配模型时，也能先运行内置离线演示体验完整流程。", "No model yet? Try the built-in offline demo first."],
          },
        ],
      },
      {
        label: ["挑出值得读的新论文", "Papers worth reading"],
        surface: "result",
        blocks: [
          {
            kind: "radar-cards",
            cards: [
              {
                title: ["面向知识密集型任务的检索增强生成", "Retrieval-Augmented Generation for Knowledge-Intensive NLP"],
                meta: ["arXiv · 2026-03", "arXiv · 2026-03"],
                badge: ["高度相关", "Strong match"],
                badgeTone: "strong",
                reason: ["把外部检索证据融入生成模型，正好贴合你的开放域问答方向。", "Combines retrieved evidence directly with generation for open-domain QA."],
                saved: ["已收藏到「问答证据检索」", "Saved to “QA evidence”"],
              },
              {
                title: ["开放域问答的稠密段落检索", "Dense Passage Retrieval for Open-Domain QA"],
                meta: ["arXiv · 2026-02", "arXiv · 2026-02"],
                badge: ["推荐基线", "Key baseline"],
                badgeTone: "neutral",
                reason: ["对比稠密向量检索与 BM25，适合作为证据召回对照基线。", "Benchmarks dense retrieval against BM25 as an evidence recall baseline."],
              },
            ],
          },
        ],
      },
    ],
  },
  "literature-sync": {
    stages: [
      {
        label: ["在 Zotero 选中文献", "Selected in Zotero"],
        surface: "workspace",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["行道树下的路面降温", "Street trees and pavement cooling"],
                detail: ["期刊论文 · 附带可读 PDF 全文", "Journal article · Readable PDF attached"],
                attachment: ["含 PDF", "PDF"],
              },
              {
                title: ["从街景照片估算树冠遮蔽", "Estimating canopy cover from street photos"],
                detail: ["会议论文 · 仅包含题录信息", "Conference paper · Metadata only"],
                attachment: ["仅题录", "Metadata"],
              },
            ],
            footer: ["目标：攻玉「城市气候阅读清单」· 一并上传 PDF", "Target: Jadense “Urban climate list” · Include PDFs"],
          },
        ],
      },
      {
        label: ["同步到攻玉收藏夹", "Synced to Jadense"],
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: ["行道树下的路面降温", "Street trees and pavement cooling"],
                detail: ["已导入题录与 PDF 全文，换设备也能继续读", "Metadata and PDF uploaded for cross-device reading"],
                status: ["已同步", "Synced"],
                tone: "success",
              },
              {
                title: ["从街景照片估算树冠遮蔽", "Estimating canopy cover from street photos"],
                detail: ["已导入题录信息（原条目无 PDF 附件）", "Metadata uploaded (no PDF attachment)"],
                status: ["已同步", "Synced"],
                tone: "success",
              },
            ],
            footer: ["攻玉 · 城市气候阅读清单（支持绑定分类长期同步）", "Jadense · Urban climate list (supports recurring collection links)"],
          },
        ],
      },
    ],
  },
} as const satisfies Record<string, OnboardingExample>
