import type { PDFReaderTheme } from './pdf-reader-theme'

/** 阅读器自有浮层的浅深色变量；只匹配插件标记的容器，不改宿主控件或 PDF 页面。 */
export const READER_UI_THEME_CSS = `
[data-jadense-reader-theme] {color:var(--jdx-reader-text,CanvasText);}
[data-jadense-reader-theme][data-theme="light"] {
  color-scheme:light;--jdx-reader-text:#18181b;--jdx-reader-muted:#5b5d63;
  --jdx-reader-background:#ffffff;--jdx-reader-surface:#f5f5f4;
  --jdx-reader-selection-surface:#ffffff;--jdx-reader-selection-border:rgba(24,24,27,.12);--jdx-reader-selection-shadow:rgba(18,18,22,.12);--jdx-reader-selection-shadow-sm:rgba(18,18,22,.06);
  --jdx-reader-mode-track:rgba(24,24,27,.06);--jdx-reader-mode-active:#ffffff;--jdx-reader-swatch-border:rgba(24,24,27,.16);
  --jdx-reader-hover:rgba(24,24,27,.06);--jdx-reader-active:rgba(24,24,27,.11);
  --jdx-reader-accent:#0e7a55;--jdx-reader-accent-soft:rgba(14,122,85,.10);
  --jdx-reader-border:rgba(24,24,27,.16);--jdx-reader-line:rgba(24,24,27,.11);
  --jdx-reader-error:#b92b22;--jdx-reader-warning:#b4690e;
}
[data-jadense-reader-theme][data-theme="dark"] {
  color-scheme:dark;--jdx-reader-text:#eceef1;--jdx-reader-muted:#9499a3;
  --jdx-reader-background:#1a1b1e;--jdx-reader-surface:#23252a;
  --jdx-reader-selection-surface:#23252a;--jdx-reader-selection-border:rgba(236,238,241,.14);--jdx-reader-selection-shadow:rgba(0,0,0,.48);--jdx-reader-selection-shadow-sm:rgba(0,0,0,.28);
  --jdx-reader-mode-track:rgba(236,238,241,.08);--jdx-reader-mode-active:#32353d;--jdx-reader-swatch-border:rgba(255,255,255,.18);
  --jdx-reader-hover:rgba(236,238,241,.08);--jdx-reader-active:rgba(236,238,241,.14);
  --jdx-reader-accent:#5be2b1;--jdx-reader-accent-soft:rgba(47,209,152,.14);
  --jdx-reader-border:rgba(236,238,241,.16);--jdx-reader-line:rgba(236,238,241,.11);
  --jdx-reader-error:#f28b82;--jdx-reader-warning:#e5a93b;
}
[data-jadense-reader-theme] [data-reading-budgets]{display:grid;gap:10px;min-width:0}
[data-jadense-reader-theme] .jdx-reading-model-summary,[data-jadense-reader-theme] .jdx-reading-budget-row{display:grid;gap:5px;min-width:0;padding:8px;border:1px solid var(--jdx-reader-line);border-radius:6px;background:var(--jdx-reader-surface)}
[data-jadense-reader-theme] .jdx-reading-model-summary{grid-template-columns:auto minmax(0,1fr);align-items:center}
[data-jadense-reader-theme] .jdx-reading-budget-label{display:block;color:var(--jdx-reader-muted);font-size:11px;line-height:1.3}
[data-jadense-reader-theme] .jdx-reading-model-value{min-width:0;overflow-wrap:anywhere;font-size:12px;font-weight:600}
[data-jadense-reader-theme] .jdx-reading-model-hint{grid-column:1/-1;color:var(--jdx-reader-muted);font-size:11px}
[data-jadense-reader-theme] .jdx-reading-model-hint:empty{display:none}
[data-jadense-reader-theme] .jdx-reading-budget-row{display:block}
[data-jadense-reader-theme] .jdx-reading-budget-row label{display:grid;gap:6px}
[data-jadense-reader-theme] .jdx-reading-budget-row input{background:var(--jdx-reader-background);border:1px solid var(--jdx-reader-border);border-radius:6px;min-height:32px;padding:4px 8px;color:var(--jdx-reader-text)}
[data-jadense-reader-theme] .jdx-reading-budget-row p{margin:6px 0 0;color:var(--jdx-reader-muted);font-size:11px;line-height:1.45}
`

function channels(color: string): [number, number, number] {
  return [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16)) as [number, number, number]
}

function mix(first: string, second: string, amount: number): string {
  const a = channels(first), b = channels(second)
  return `#${a.map((value, index) => Math.round(value + (b[index] - value) * amount).toString(16).padStart(2, "0")).join("")}`
}

function alpha(color: string, value: number): string {
  return `rgba(${channels(color).join(", ")}, ${value})`
}

/** 将插件控件映射到当前原文主题，避免译文工具栏与 PDF 纸张出现两套配色。 */
export function applyReaderTheme(root: HTMLElement, theme: PDFReaderTheme): void {
  root.dataset.theme = theme.dark ? "dark" : "light"
  root.dataset.pdfReaderTheme = theme.id
  root.style.colorScheme = theme.dark ? "dark" : "light"
  root.style.setProperty("--jdx-reader-background", theme.background)
  root.style.setProperty("--jdx-reader-text", theme.foreground)
  root.style.setProperty("--jdx-reader-muted", mix(theme.background, theme.foreground, theme.dark ? .68 : .6))
  root.style.setProperty("--jdx-reader-surface", mix(theme.background, theme.foreground, theme.dark ? .08 : .045))
  root.style.setProperty("--jdx-reader-hover", alpha(theme.foreground, .08))
  root.style.setProperty("--jdx-reader-active", alpha(theme.foreground, .14))
  root.style.setProperty("--jdx-reader-border", alpha(theme.foreground, .18))
  root.style.setProperty("--jdx-reader-line", alpha(theme.foreground, .12))
}
