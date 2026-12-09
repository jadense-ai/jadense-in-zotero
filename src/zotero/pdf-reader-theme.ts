export type PDFReaderTheme = {
  id: string
  background: string
  foreground: string
  invertImages: boolean
  dark: boolean
}

type ThemeSource = {
  id?: unknown
  background?: unknown
  foreground?: unknown
  invertImages?: unknown
}

type ThemeWindow = Window & { theme?: ThemeSource | null }

const DARK_BACKGROUND = "#2e3440"
const DARK_FOREGROUND = "#d8dee9"
const LIGHT_BACKGROUND = "#ffffff"
const LIGHT_FOREGROUND = "#111510"

function hexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const color = value.trim()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(color)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase()
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/iu.exec(color)
  if (long) return `#${long[1]}${long[2]}${long[3]}`.toLowerCase()
  const rgb = /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)/iu.exec(color)
  if (!rgb) return undefined
  return `#${rgb.slice(1, 4).map(value => Math.max(0, Math.min(255, Math.round(Number(value)))).toString(16).padStart(2, "0")).join("")}`
}

function luminance(color: string): number {
  const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255)
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
}

function cssColor(win: ThemeWindow, name: string): string | undefined {
  const root = win.document?.documentElement
  if (!root) return undefined
  const inline = hexColor(root.style?.getPropertyValue?.(name))
  if (inline) return inline
  try {
    return hexColor(win.getComputedStyle?.(root).getPropertyValue(name))
  } catch {
    return undefined
  }
}

function themeText(win: ThemeWindow): string | undefined {
  const root = win.document?.documentElement
  if (!root) return undefined
  try {
    return hexColor(win.getComputedStyle?.(root).color)
  } catch {
    return undefined
  }
}

function themeSource(win: ThemeWindow): ThemeSource | null {
  try {
    const value = win.theme
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}

export function readPDFReaderTheme(win: ThemeWindow | null | undefined): PDFReaderTheme {
  if (!win) {
    return { id: "light", background: LIGHT_BACKGROUND, foreground: LIGHT_FOREGROUND, invertImages: false, dark: false }
  }
  const source = themeSource(win)
  const root = win.document?.documentElement
  const scheme = root?.dataset?.colorScheme || root?.getAttribute?.("data-color-scheme") || ""
  const fallbackDark = /^dark$/iu.test(scheme)
  const background = hexColor(source?.background)
    ?? cssColor(win, "--background-color")
    ?? (fallbackDark ? DARK_BACKGROUND : LIGHT_BACKGROUND)
  const foreground = hexColor(source?.foreground)
    ?? cssColor(win, "--text-color")
    ?? themeText(win)
    ?? (fallbackDark ? DARK_FOREGROUND : LIGHT_FOREGROUND)
  const dark = luminance(background) < luminance(foreground)
  const id = typeof source?.id === "string" && source.id ? source.id : fallbackDark ? "dark" : "light"
  return {
    id,
    background,
    foreground,
    invertImages: Boolean(source?.invertImages),
    dark,
  }
}

export function observePDFReaderTheme(win: ThemeWindow, onChange: (theme: PDFReaderTheme) => void): () => void {
  const root = win.document?.documentElement
  if (!root) {
    onChange(readPDFReaderTheme(win))
    return () => {}
  }
  let stopped = false
  let key = ""
  const update = () => {
    if (stopped) return
    try {
      const theme = readPDFReaderTheme(win)
      const next = `${theme.id}\0${theme.background}\0${theme.foreground}\0${theme.invertImages ? 1 : 0}`
      if (next === key) return
      key = next
      onChange(theme)
    } catch {
      // The reader window can be released while the final polling callback is queued.
    }
  }
  const timer = setInterval(update, 500)
  let media: MediaQueryList | undefined
  try {
    media = win.matchMedia?.("(prefers-color-scheme: dark)")
  } catch {
    media = undefined
  }
  try {
    media?.addEventListener?.("change", update)
  } catch {
    media = undefined
  }
  update()
  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    try {
      media?.removeEventListener?.("change", update)
    } catch {
      // The reader window may already be unloaded.
    }
  }
}
