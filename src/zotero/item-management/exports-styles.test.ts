// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from '../runtime'
import type { ItemExportFiles } from './exports-files'
import { ItemStyleLibrary } from './exports-styles'

const id = 'https://example.invalid/styles/jadense-fixture'
const parent = 'https://example.invalid/styles/jadense-parent'
const output = '/synthetic/copied.csl'
const installed = '/profile/styles/jadense-fixture.csl'
const pathFor = (styleID: string) => '/profile/styles/' + styleID.split('/').at(-1) + '.csl'
const xml = (styleID = id, heading = 'Synthetic CSL', parentID?: string) =>
  `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
    <info><title>${heading}</title><id>${styleID}</id>${parentID ? `<link rel="independent-parent" href="${parentID}"/>` : ''}</info>
  </style>`
type Style = { styleID: string; title: string; path: string; source?: string; remove(): Promise<void> }

function setup() {
  const paths = new Map<string, string>()
  let nextText: string | undefined
  const styles = new Map<string, Style>()
  const getStyle = vi.fn((id: string) => styles.get(id) ?? false)
  const register = (csl: string, path: string) => {
    const doc = new DOMParser().parseFromString(csl, 'application/xml')
    const styleID = doc.getElementsByTagName('id')[0].textContent!
    const title = doc.getElementsByTagName('title')[0].textContent!
    const source = doc.getElementsByTagName('link')[0]?.getAttribute('href') ?? undefined
    styles.set(styleID, { styleID, title, source, path, remove: vi.fn(async () => { styles.delete(styleID); paths.delete(path) }) })
  }
  const reinit = vi.fn(async () => {
    for (const [path, contents] of paths) if (path.startsWith('/profile/styles/')) register(contents, path)
  })
  const validate = vi.fn(async (_text: string) => {})
  const chooseDestination = vi.fn(async () => ({ path: output, digest: null }))
  const replace = vi.fn(async (path: string, text: string) => { paths.set(path, text); return 'fixture hash' })
  const native = {
    Styles: {
      init: vi.fn(async () => {}),
      reinit, get: getStyle, validate, getVisible: () => [...styles.values()], getAll: () => Object.fromEntries(styles),
    },
    getStylesDirectory: () => ({ path: '/profile/styles' }),
    File: { getValidFileName: (value: string) => value },
  }
  const library = new ItemStyleLibrary(native as ZoteroLike, {
    pickLocal: async () => nextText,
    chooseDestination, replace, fingerprint: async (path: string) => paths.has(path) ? 'original hash' : null,
    readText: async (path: string) => paths.get(path)!,
    childPath: (parent: string, filename: string) => parent + '/' + filename,
  } as unknown as ItemExportFiles)
  return {
    library, paths, styles, native, chooseDestination, replace,
    pick: (text: string) => { nextText = text },
    add: (text: string, styleID: string) => { paths.set(pathFor(styleID), text); register(text, pathFor(styleID)) },
  }
}

describe('local Zotero CSL styles', () => {
  it('validates before installation and distributes the source of a dependent style', async () => {
    const f = setup()
    const dependent = xml(id, 'Synthetic dependent style', parent)
    f.add(xml(parent, 'Existing parent'), parent)
    f.pick(dependent)
    const review = await f.library.review(window)
    expect(review).toMatchObject({ id, parentID: parent, requiresParent: false })
    expect(f.native.Styles.validate).toHaveBeenCalledWith(dependent)
    await expect(f.library.install(window, review!)).resolves.toMatchObject({ id, parentID: parent })
    expect(f.paths.get(installed)).toBe(dependent)
    expect(await f.library.list()).toHaveLength(2)
    expect(await f.library.exportStyle(window, id)).toBe(true)
    expect(f.paths.get(output)).toBe(dependent)
    const remove = f.styles.get(id)?.remove
    await f.library.remove(window, id)
    expect(remove).toHaveBeenCalledOnce()
    expect(f.styles.has(id)).toBe(false)
    expect(f.styles.has(parent)).toBe(true)
    await f.library.stop()
  })

  it('neither resolves missing parents through the network nor installs a copied approval object', async () => {
    const f = setup()
    f.pick(xml(id, 'Synthetic dependent style', parent))
    const review = await f.library.review(window)
    expect(review).toMatchObject({ requiresParent: true })
    await expect(f.library.install(window, { ...review!, requiresParent: false })).rejects.toMatchObject({ styleCode: 'invalid' })
    await expect(f.library.install(window, review!)).rejects.toMatchObject({ styleCode: 'dependency' })
    expect(f.replace).not.toHaveBeenCalled()
    expect(f.native.Styles.reinit).not.toHaveBeenCalled()
    await f.library.stop()
  })

  it('preserves an already installed style with the same ID even after preview', async () => {
    const f = setup()
    f.pick(xml())
    const review = await f.library.review(window)
    expect(review).toMatchObject({ installed: false })
    const replacement = xml(id, 'Installed elsewhere after preview')
    f.add(replacement, id)
    await expect(f.library.install(window, review!)).rejects.toMatchObject({ styleCode: 'existing' })
    expect(f.paths.get(installed)).toBe(replacement)
    await f.library.stop()
  })

  it('rejects unsafe XML and CSL that Zotero reports as invalid before creating a review', async () => {
    const f = setup()
    f.pick('<!DOCTYPE style>' + xml())
    await expect(f.library.review(window)).rejects.toMatchObject({ styleCode: 'invalid' })
    expect(f.native.Styles.validate).not.toHaveBeenCalled()
    f.pick(xml())
    f.native.Styles.validate.mockRejectedValueOnce(new Error('Invalid CSL'))
    await expect(f.library.review(window)).rejects.toMatchObject({ styleCode: 'invalid' })
    expect(f.replace).not.toHaveBeenCalled()
    await f.library.stop()
  })
})
