import {
  EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString,
  type PDFObject,
} from 'pdf-lib'

export type PDFBookmark = {
  id: string
  title: string
  originalPage?: number
  destination: 'original' | number
  children: PDFBookmark[]
}

export type PDFBookmarksErrorCode = 'unavailable' | 'not-pdf' | 'file-size' | 'encrypted' | 'signed' | 'outline-invalid' |
  'draft-invalid' | 'stale-file' | 'read-only' | 'reader-open' | 'destination-exists' | 'backup-unavailable' | 'write-failed'

export class PDFBookmarksError extends Error {
  constructor(readonly code: PDFBookmarksErrorCode) { super(code) }
}

const name = PDFName.of
const maxOutlineDepth = 80
const maxOutlineNodes = 10_000
const outlineName = name('Outlines'), firstName = name('First'), lastName = name('Last'), countName = name('Count')
const nextName = name('Next'), prevName = name('Prev'), parentName = name('Parent'), titleName = name('Title')
const actionName = name('A'), destName = name('Dest')
const dict = (value: PDFObject | undefined) => value instanceof PDFDict ? value : undefined
const array = (value: PDFObject | undefined) => value instanceof PDFArray ? value : undefined

function decoded(value: PDFObject | undefined): string | undefined {
  if (value instanceof PDFHexString || value instanceof PDFString || value instanceof PDFName) return value.decodeText()
}

function containsSignature(document: PDFDocument) {
  const permissions = dict(document.catalog.lookup(name('Perms')))
  if (permissions && permissions.keys().length) return true
  // Rewriting byte offsets invalidates document signatures and certification signatures.
  const stack = document.context.enumerateIndirectObjects().map(([, object]) => object)
  const seen = new Set<PDFObject>()
  while (stack.length) {
    const object = stack.pop()!
    if (seen.has(object)) continue
    seen.add(object)
    if (object instanceof PDFDict) {
      if (object.has(name('ByteRange')) && (object.has(name('Contents')) || object.get(name('Type')) === name('Sig')) ||
        object.get(name('FT')) === name('Sig') && Boolean(object.lookup(name('V')))) return true
      for (const value of object.values()) stack.push(value)
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) stack.push(value)
    }
  }
  return false
}

function namesByTarget(document: PDFDocument) {
  const destinations = new Map<string, PDFObject>()
  const oldDictionary = dict(document.catalog.lookup(name('Dests')))
  for (const [key, value] of oldDictionary?.entries() ?? []) destinations.set(key.decodeText(), value)
  const root = dict(dict(document.catalog.lookup(name('Names')))?.lookup(name('Dests')))
  const stack = root ? [root] : []
  const seen = new Set<PDFDict>()
  for (;;) {
    const current = stack.pop()
    if (!current) break
    if (seen.has(current)) continue
    seen.add(current)
    const names = array(current.lookup(name('Names')))
    if (names) for (let i = 0; i + 1 < names.size(); i += 2) {
      const key = decoded(names.lookup(i))
      if (key) destinations.set(key, names.get(i + 1))
    }
    const children = array(current.lookup(name('Kids')))
    if (children) for (const child of children.asArray()) {
      const node = dict(document.context.lookup(child))
      if (node) stack.push(node)
    }
  }
  return destinations
}

function pageResolver(document: PDFDocument) {
  const pages = new Map(document.getPages().map((page, index) => [page.ref.tag, index + 1]))
  const named = namesByTarget(document)
  return (item: PDFDict) => {
    const action = dict(item.lookup(actionName))
    let value = item.lookup(destName) ?? (action?.get(name('S')) === name('GoTo') ? action.lookup(name('D')) : undefined)
    const targetName = decoded(value)
    if (targetName) value = document.context.lookup(named.get(targetName))
    if (value instanceof PDFDict) value = value.lookup(name('D'))
    const target = array(value)?.get(0)
    return target instanceof PDFRef ? pages.get(target.tag) : undefined
  }
}

type NativeBookmark = { object: PDFDict; ref: PDFRef; collapsed: boolean }

async function readBookmarks(bytes: Uint8Array) {
  let document: PDFDocument
  try {
    // Gecko IOUtils reads into its own realm. PDF-lib checks byte buffers with instanceof.
    const localBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    document = await PDFDocument.load(localBytes, { updateMetadata: false, throwOnInvalidObject: true })
  } catch (error) {
    // Some PDF-lib distributions inherit Error without retaining the subclass prototype.
    const encrypted = error instanceof EncryptedPDFError ||
      String((error as { message?: string })?.message).startsWith('Input document to `PDFDocument.load` is encrypted.')
    throw new PDFBookmarksError(encrypted ? 'encrypted' : 'not-pdf')
  }
  let pageCount: number
  try { pageCount = document.getPageCount() }
  catch { throw new PDFBookmarksError('not-pdf') }
  if (pageCount < 1) throw new PDFBookmarksError('not-pdf')
  const root = document.catalog.lookup(outlineName)
  if (root && !(root instanceof PDFDict)) throw new PDFBookmarksError('outline-invalid')
  const candidate = pageResolver(document)
  const existing = new Map<string, NativeBookmark>()
  const traverse = (parent: PDFDict, depth: number): PDFBookmark[] => {
    const children: PDFBookmark[] = []
    for (let ref = parent.get(firstName); ref; ) {
      if (depth > maxOutlineDepth || existing.size >= maxOutlineNodes || !(ref instanceof PDFRef) || existing.has(ref.tag)) {
        throw new PDFBookmarksError('outline-invalid')
      }
      const object = dict(document.context.lookup(ref))
      if (!object) throw new PDFBookmarksError('outline-invalid')
      const title = object.lookup(titleName)
      if (!(title instanceof PDFString || title instanceof PDFHexString)) throw new PDFBookmarksError('outline-invalid')
      const count = object.lookup(countName)
      existing.set(ref.tag, { object, ref, collapsed: count instanceof PDFNumber && count.asNumber() < 0 })
      children.push({ id: ref.tag, title: title.decodeText(), originalPage: candidate(object), destination: 'original', children: traverse(object, depth + 1) })
      ref = object.get(nextName)
    }
    return children
  }
  const rows = root ? traverse(root, 1) : []
  return { document, root, existing, rows, pageCount, signed: containsSignature(document) }
}

export async function inspectPDFBookmarks(bytes: Uint8Array) {
  const { rows, pageCount, signed } = await readBookmarks(bytes)
  return { rows, pageCount, signed }
}

/** Rewrite only the outline tree. Unchanged destinations, action dictionaries, colors and flags are kept. */
export async function writePDFBookmarks(bytes: Uint8Array, rows: PDFBookmark[]) {
  const { document, existing, root, rows: original, pageCount, signed } = await readBookmarks(bytes)
  if (signed) throw new PDFBookmarksError('signed')
  const unchanged = (a: PDFBookmark[], b: PDFBookmark[]): boolean => a.length === b.length &&
    a.every((row, index) => row.id === b[index].id && row.title === b[index].title && row.destination === 'original' && unchanged(row.children, b[index].children))
  if (unchanged(rows, original)) return bytes
  const used = new Set<string>()
  const validate = (level: PDFBookmark[], depth: number) => {
    for (const row of level) {
      if (!row || typeof row.id !== 'string' || !row.id || used.has(row.id) || used.size >= maxOutlineNodes ||
          depth > maxOutlineDepth || typeof row.title !== 'string' || !row.title.trim() || !Array.isArray(row.children)) {
        throw new PDFBookmarksError('draft-invalid')
      }
      if (row.destination === 'original' ? !existing.has(row.id) :
        !Number.isInteger(row.destination) || row.destination < 1 || row.destination > pageCount) {
        throw new PDFBookmarksError('draft-invalid')
      }
      used.add(row.id)
      validate(row.children, depth + 1)
    }
  }
  validate(rows, 1)
  const context = document.context
  const outline = root ?? context.obj({ Type: 'Outlines' })
  const outlineRef = context.getObjectRef(outline) ?? context.register(outline)
  const pages = document.getPages()
  const setOrDelete = (object: PDFDict, key: PDFName, value: PDFObject | undefined) => {
    if (value) object.set(key, value)
    else object.delete(key)
  }
  const link = (owner: PDFDict, ownerRef: PDFRef, group: PDFBookmark[]) => {
    const nodes = group.map(row => {
      const original = existing.get(row.id)
      const object = original?.object ?? context.obj({})
      return { row, object, ref: original?.ref ?? context.register(object), collapsed: original?.collapsed ?? false }
    })
    let visible = 0
    for (const [index, node] of nodes.entries()) {
      const { row, object, ref, collapsed } = node
      object.set(titleName, PDFHexString.fromText(row.title))
      object.set(parentName, ownerRef)
      setOrDelete(object, prevName, nodes[index - 1]?.ref)
      setOrDelete(object, nextName, nodes[index + 1]?.ref)
      if (row.destination !== 'original') {
        object.delete(actionName)
        object.set(destName, context.obj([pages[row.destination - 1].ref, 'Fit']))
      }
      const children = link(object, ref, row.children)
      setOrDelete(object, countName, children ? PDFNumber.of(collapsed ? -children : children) : undefined)
      visible += 1 + (collapsed ? 0 : children)
    }
    setOrDelete(owner, firstName, nodes[0]?.ref)
    setOrDelete(owner, lastName, nodes.at(-1)?.ref)
    return visible
  }
  const visible = link(outline, outlineRef, rows)
  if (visible) {
    outline.set(countName, PDFNumber.of(visible))
    document.catalog.set(outlineName, outlineRef)
  } else {
    document.catalog.delete(outlineName)
    context.delete(outlineRef)
  }
  for (const [id, { ref }] of existing) if (!used.has(id)) context.delete(ref)
  return document.save({ addDefaultPage: false, updateFieldAppearances: false })
}
