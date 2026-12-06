export type DOITranslationHost = {
  Translate?: { Search: new () => {
    setIdentifier(value: { DOI: string }): void
    getTranslators(): Promise<unknown[]>
    setTranslator(value: unknown[]): void
    translate(options: { libraryID: false; saveAttachments: false }): Promise<unknown[]>
  } }
}

async function timeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Metadata lookup timed out")), milliseconds)
    })])
  } finally {
    clearTimeout(timer)
  }
}

/** Search translators return plain records when libraryID is false. */
export async function searchNativeDOI(host: DOITranslationHost, doi: string, milliseconds = 20000): Promise<unknown[]> {
  if (!host.Translate?.Search) throw new Error("Zotero DOI translators unavailable")
  const search = new host.Translate.Search()
  search.setIdentifier({ DOI: doi })
  search.setTranslator(await timeout(search.getTranslators(), milliseconds))
  return timeout(search.translate({ libraryID: false, saveAttachments: false }), milliseconds)
}
