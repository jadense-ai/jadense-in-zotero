import type { OnboardingExample } from "./onboarding-demo-types"

export const libraryExamples = {
  classification: {
    stages: [
      {
        label: 'onboarding-library-examples.selected-papers',
        surface: "workspace",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: 'onboarding-library-examples.street-trees-and-pavement-cooling',
                detail: 'onboarding-library-examples.compares-midday-temperatures-in-shade-and-sun',
                folderFrom: 'onboarding-library-examples.to-read',
              },
              {
                title: 'onboarding-library-examples.estimating-canopy-cover-from-street-photos',
                detail: 'onboarding-library-examples.uses-image-segmentation-to-estimate-canopy-cover',
                folderFrom: 'onboarding-library-examples.methods-notes',
              },
              {
                title: 'onboarding-library-examples.community-pilot-for-heat-alerts',
                detail: 'onboarding-library-examples.evaluates-sms-warnings-and-community-response',
                folderFrom: 'onboarding-library-examples.policy-list',
              },
            ],
          },
        ],
      },
      {
        label: 'onboarding-library-examples.review-before-applying',
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: 'onboarding-library-examples.street-trees-and-pavement-cooling',
                checkbox: true,
                checked: true,
                folderFrom: 'onboarding-library-examples.to-read',
                folderTo: 'onboarding-library-examples.urban-microclimate',
                tone: "success",
              },
              {
                title: 'onboarding-library-examples.estimating-canopy-cover-from-street-photos',
                checkbox: true,
                checked: true,
                folderFrom: 'onboarding-library-examples.methods-notes',
                folderTo: 'onboarding-library-examples.remote-sensing',
                tone: "success",
              },
              {
                title: 'onboarding-library-examples.community-pilot-for-heat-alerts',
                checkbox: true,
                checked: false,
                stayFolder: 'onboarding-library-examples.policy-list',
                tone: "muted",
              },
            ],
            footer: 'onboarding-library-examples.keeps-original-folders-and-applies-only-checked',
          },
        ],
      },
    ],
  },
  "frontier-radar": {
    stages: [
      {
        label: 'onboarding-library-examples.your-research-interests',
        surface: "workspace",
        blocks: [
          {
            kind: "radar-interests",
            interests: [
              'onboarding-library-examples.retrieval-augmented-generation',
              'onboarding-library-examples.open-domain-qa',
              'onboarding-library-examples.evidence-retrieval',
            ],
            details: [
              { label: 'onboarding-library-examples.sources', value: 'onboarding-library-examples.recent-papers-from-arxiv-openalex' },
              { label: 'onboarding-library-examples.screening', value: 'onboarding-library-examples.matches-your-topics-with-a-short-reason' },
            ],
            source: 'onboarding-library-examples.no-model-yet-try-the-built-in',
          },
        ],
      },
      {
        label: 'onboarding-library-examples.papers-worth-reading',
        surface: "result",
        blocks: [
          {
            kind: "radar-cards",
            cards: [
              {
                title: 'onboarding-library-examples.retrieval-augmented-generation-for-knowledge-intensive-nlp',
                meta: ["arXiv · 2026-03", "arXiv · 2026-03"],
                badge: 'onboarding-library-examples.strong-match',
                badgeTone: "strong",
                reason: 'onboarding-library-examples.combines-retrieved-evidence-directly-with-generation-for',
                saved: 'onboarding-library-examples.saved-to-qa-evidence',
              },
              {
                title: 'onboarding-library-examples.dense-passage-retrieval-for-open-domain-qa',
                meta: ["arXiv · 2026-02", "arXiv · 2026-02"],
                badge: 'onboarding-library-examples.key-baseline',
                badgeTone: "neutral",
                reason: 'onboarding-library-examples.benchmarks-dense-retrieval-against-bm25-as-an',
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
        label: 'onboarding-library-examples.selected-in-zotero',
        surface: "workspace",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: 'onboarding-library-examples.street-trees-and-pavement-cooling',
                detail: 'onboarding-library-examples.journal-article-readable-pdf-attached',
                attachment: 'onboarding-library-examples.pdf',
              },
              {
                title: 'onboarding-library-examples.estimating-canopy-cover-from-street-photos',
                detail: 'onboarding-library-examples.conference-paper-metadata-only',
                attachment: 'onboarding-library-examples.metadata',
              },
            ],
            footer: 'onboarding-library-examples.target-jadense-urban-climate-list-include-pdfs',
          },
        ],
      },
      {
        label: 'onboarding-library-examples.synced-to-jadense',
        surface: "result",
        blocks: [
          {
            kind: "checklist",
            items: [
              {
                title: 'onboarding-library-examples.street-trees-and-pavement-cooling',
                detail: 'onboarding-library-examples.metadata-and-pdf-uploaded-for-cross-device',
                status: 'onboarding-library-examples.synced',
                tone: "success",
              },
              {
                title: 'onboarding-library-examples.estimating-canopy-cover-from-street-photos',
                detail: 'onboarding-library-examples.metadata-uploaded-no-pdf-attachment',
                status: 'onboarding-library-examples.synced',
                tone: "success",
              },
            ],
            footer: 'onboarding-library-examples.jadense-urban-climate-list-supports-recurring-collection',
          },
        ],
      },
    ],
  },
} as const satisfies Record<string, OnboardingExample>
