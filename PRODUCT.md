# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Researchers, graduate students, and academic practitioners working inside Zotero desktop (8.0–10.0.*) during sustained multi-hour paper reading, translation, note-taking, citation analysis, and library curation sessions in both daylight and late-night dark environments.

## Product Purpose

Jadense in Zotero turns Zotero into an integrated desktop research reading and organization workbench: multi-mode PDF translation (selection, outline, streamlined reading, side-by-side layout-preserving PDF translation), source-grounded AI paper chat and figure interpretation, structured literature analysis with native Zotero highlights, optional local/cloud OCR, reference verification, AI collection classification, item metadata hygiene, citation-lineage exploration, and multi-source frontier literature radar. Success means the interface stays calm, legible, and low-fatigue across long reading sessions so users focus on papers and evidence rather than fighting UI chrome.

## Positioning

Open-source (Apache-2.0), local-first Zotero desktop workbench that works immediately without forcing an account: six built-in keyless translation engines, full BYOK (OpenAI / Anthropic / OpenAI-compatible) support, optional Jadense account sync, local SQLite conversation/history storage, and native Zotero annotations and PDF workflows.

## Operating Context

- Runs inside Zotero 8.0–10.0.* desktop (Gecko HTML/XHTML & XUL host) across Windows, macOS, and Linux, at 80–200% user font scaling and narrow-to-wide viewports (320×360px reader sidebars up to multi-monitor desktop windows).
- Users switch between Zotero's light and dark themes (or set an explicit plugin light/dark theme) while viewing white or dark-themed academic PDFs, often side by side with the Manager window, Reader sidebar, floating selection-translation window, Native Preferences pane, or standalone windows (Citation Lineage, Classification, Item Management, PDF Bookmarks, Chat History).
- Supports Simplified Chinese (`zh-CN`) and English (`en-US`) UI locales, including `Follow Zotero`, without altering source literature or AI output language.

## Capabilities and Constraints

- **Host isolation (strict):** Theme attributes and CSS custom properties apply only to plugin-owned roots. Never recolor Zotero host chrome, native PDF pages, Zotero native annotations, or third-party extension controls.
- **Unified multi-surface scope:** One coherent light/dark theme system governs all plugin-owned surfaces: Manager workbench (`chat`, `analysis`, `literature-tracking`, `sync`, `settings`, `guide`, `onboarding`), Reader workspace & floating panels/toolbars/figure overlays, Native Preferences pane, Item-pane sync panel, Citation Lineage, Classification, Item Management, PDF Bookmarks, Chat History, Status banners, and Toasts.
- **Native PDF theme coupling:** Full-document reading/translation bars that sit directly over or beside a themed PDF page continue to respect the active PDF reader theme where required, while plugin-owned UI surfaces follow the plugin light/dark palette.
- **Preserved behavior:** Visual refactoring must preserve user display preferences, reading position, multi-window behavior, keyboard navigation, saved credentials/history, and existing feature contracts.
- **Single-source brand pipeline:** Logo assets are synced from `icons/jadense-logo.svg` via `pnpm run brand:sync` and verified by `pnpm run brand:check`.

## Brand Commitments

- **Product identity:** Jadense in Zotero (攻玉).
- **Logo asset:** Preserve the existing Jadense jade-hook logo artwork and its single-source generation pipeline unchanged.
- **Color boundary (binding):** All background canvases, chrome surfaces, neutral layers, borders, and neutral text MUST completely shed the brand-green tint. Usability, visual calm, and readability take priority over tinting surfaces for brand character. Jade green is used strictly as a restrained functional accent (e.g., primary actions, active/selected states, keyboard focus, and live status signals), tuned for clear legibility in both light and dark themes.

## Evidence on Hand

- Existing plugin implementation across `content/*.css`, `content/*.xhtml`, `src/zotero/`, and `src/literature-tracking/`.
- Local browser verification harness (`scripts/preview-research.mjs`, `scripts/preview-classification.mjs`) and Zotero isolated-profile smoke scripts (`scripts/smoke-research.mjs`, `scripts/smoke-installed-xpi.mjs`).
- Existing design specification in `DESIGN.md` and user documentation in `README.md`, its Chinese, Japanese and Korean editions, and `docs/`.

## Product Principles

1. **Reading comfort over brand decoration:** The paper, translation, and AI evidence always own visual priority; chrome and surfaces stay neutral, layered, and quiet during long daylight and late-night sessions.
2. **One coherent token vocabulary across every surface:** Manager, Reader, Preferences, Item Pane, and standalone windows must feel like one desktop instrument, never a patchwork of mismatched dark/light palettes.
3. **Functional color only:** Every non-neutral color earns its place by communicating state, hierarchy, interaction, or data—never decorative surface tinting.
4. **Honest host citizenship:** Blend cleanly beside Zotero's native light and dark UI without ever leaking styles into Zotero chrome or PDF documents.
5. **Accessible by structure:** Legibility holds across light/dark modes, 80–200% font scaling, Chinese/English copy, keyboard focus, and forced-colors/high-contrast modes, never relying on color alone for status.

## Accessibility & Inclusion

- Both light and dark themes must meet WCAG AA text and UI-component contrast (including primary buttons, muted metadata, placeholders/borders, focus rings, semantic error/warning/success states, and selected rows).
- Preserve visible keyboard focus indicators, `prefers-reduced-motion`, and `@media (forced-colors: active)` support.
- Status feedback pairs color with explicit icons/symbols and clear Chinese/English copy rather than relying on color alone.
