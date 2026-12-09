---
version: 1
slug: "content-theme-css"
primary_target: "content/theme.css"
related_targets: ["content/manager.css","content/preferences.css","content/reader-workspace.css","content/settings.css","content/ui.css","content/status.css","content/toast.css","content/chat.css","content/lineage.css","content/onboarding.css","content/classification.css"]
---

# Surface Brief — Unified Light & Dark Theme System

- **Scope:** All plugin-owned UI surfaces across `content/*.css`, `src/zotero/`, and `src/literature-tracking/` (Manager workbench, Reader workspace & floating panels/toolbars, Native Preferences pane, Item-pane sync panel, Citation Lineage, Frontier Radar, Classification, Item Management, PDF Bookmarks, Chat History, Onboarding, Status, and Toasts).
- **Visitor mode:** Operate (desktop research reading, translation, AI chat, analysis, and library-management workbench inside Zotero 8–10).
- **Audience & job:** Academic researchers spending hours reading papers in both daylight and late-night dark environments, switching between Zotero's native UI, PDFs, AI chat, notes, and settings.
- **Constraints:** Preserve existing layout, controls, interactions, keyboard accessibility, single-source Jadense logo, and strict Zotero host/PDF isolation. Completely remove green tint from all backgrounds, chrome surfaces, neutral layers, borders, and neutral text. Jade green serves strictly as a restrained, WCAG-accessible functional accent.

## Direction contract

- **THESIS:** Replace the green-tinted "brand chrome" theme with a pure, low-fatigue scholarly neutral architecture—Bindery Linen in light mode and Inkstone Graphite in dark mode—where papers, figures, and semantic signals own color and jade green acts strictly as an optical-grade functional seal.
- **OWN-WORLD:** Light mode pairs pure white reading canvas (`#FFFFFF`) with warm-neutral stone-linen chrome (`#F5F5F4`), deep neutral ink (`#18181B`), clean hairlines (`#E4E4E2`), and deep legible jade (`#0E7A55` with white on-accent ink). Dark mode uses three-step zero-green Inkstone luminance (`#131416` shell rail, `#1A1B1E` reading canvas, `#23252A` elevated surfaces/composer, `#25272C`/`#2D3037` subtle/press), soft paper-white ink (`#ECEEF1`), muted graphite (`#9499A3`), clean hairlines (`#2C2F36`), and luminous functional jade (`#2FD198` fill with `#062318` ink; `#5BE2B1` accent text) plus independent amber (`#E5A93B`/`#F2C36B` dark, `#B4690E`/`#8F5106` light), crimson (`#F28B82` / `#B92B22`), and info blue (`#79B0F5` / `#2563EB`) semantics.
- **STORY:** Researchers open Jadense in Zotero day or night, immediately trust its quiet native-grade hierarchy, read dense bilingual text and figures without color-cast fatigue, and recognize active actions, focus, and status signals at a glance.
- **FIRST VIEWPORT:** The Manager shell presents the 36px top bar and 260px sidebar in the recessed rail tone framing the rounded 8px main content panel, with active navigation, message thread, elevated composer card, and primary jade send action cleanly layered in both light and dark modes, matching `.impeccable/mocks/decision/assigned.html`.
- **FORM:** Bindery Linen & Inkstone (grounded candidate 5 of 7, raised with unified cross-surface luminance steps, hairline/tabular metadata discipline, zero-cast figure neutrality, and independent semantic signals); `seed:e42a9be87dd924d7`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
