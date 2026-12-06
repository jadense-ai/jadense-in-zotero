type DOI =
  | { kind: "empty" | "suspicious" }
  | { kind: "long" | "short"; value: string; canonical: string }

const resolver = /^(?:https?:\/\/)?(?:doi\.org|dx\.doi\.org|shortdoi\.org)\//iu
const invisible = /[\p{Cc}\p{Cf}\p{Cs}]/u
const longDOI = /^10\.\d{4,}(?:\.\d+)*\/.+$/u
const shortDOI = /^10\/[a-z0-9]+$/iu
const foldASCII = (s: string) => s.replace(/[A-Z]/g, letter => letter.toLowerCase())

/** Item fields can contain suffix punctuation or literal percent sequences. Decode only an explicit resolver URL. */
export function parseDOI(raw: string): DOI {
  let value = raw.trim().replace(/^doi:\s*/iu, "")
  if (!raw.trim()) return { kind: "empty" }
  if (invisible.test(value)) return { kind: "suspicious" }
  if (resolver.test(value)) {
    try {
      const url = new URL(/^https?:/iu.test(value) ? value : `https://${value}`)
      if (value.includes("\\") || /(?:\/|%2f)(?:(?:\.|%2e){1,2})(?:\/|[?#]|$)/iu.test(value)) {
        return { kind: "suspicious" }
      }
      value = decodeURIComponent(url.pathname.slice(1))
      if (url.hostname !== "dx.doi.org" && /^[a-z0-9]+$/iu.test(value)) value = `10/${value}`
    } catch {
      return { kind: "suspicious" }
    }
  }
  if (invisible.test(value) || value.trim() !== value) return { kind: "suspicious" }
  if (longDOI.test(value) && value.slice(value.indexOf("/") + 1).trim()) return { kind: "long", value, canonical: foldASCII(value) }
  if (shortDOI.test(value)) return { kind: "short", value, canonical: foldASCII(value) }
  return { kind: "suspicious" }
}

export function extraDOIs(extra: string): string[] {
  return Array.from(extra.matchAll(/^[ \t]*DOI[ \t]*:[ \t]*([^\r\n]+)$/gimu), match => match[1].trim()).filter(Boolean)
}
