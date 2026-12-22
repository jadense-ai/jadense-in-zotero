import { McpError, type Context, type Ref } from '../types'
import { checkPDF, duplicateFile } from './attachments'
import { assignFields, canonicalDOI, currentFields, existing, identifiers, validateFields } from './metadata'
import { canWrite, clean, collectionByID, fresh, hasTrash, lookup, native, readCollection, readItem,
  save, signature, transaction, type Collection, type Item } from './native'
import { checkCollection, collectionData, duplicateAnnotation, duplicateNote, members, tags,
  type Edit, type Effect } from './plan'
import { requireWrite, same, type Metadata } from './schema'

type Creation = Extract<Effect,{create:unknown}>
type Touch = (item: Item | Collection, types?:string[]) => void
type State = 'before' | 'applied' | 'undone' | 'conflict'

function editValue(ctx: Context, value: Item | Collection, edit: Edit, parent?: Item) {
  if (edit.type === 'collection') return collectionData(value as Collection)
  const item = value as Item
  switch (edit.type) {
    case 'metadata':
      requireWrite(item.isRegularItem() && item.itemTypeID === edit.itemTypeID, 'ITEM_TYPE_CHANGED')
      return currentFields(ctx,item,edit.before)
    case 'note':
      requireWrite(item.isNote(), 'EXPECTED_NOTE')
      return item.getNote()
    case 'tags': return tags(item,edit.names)
    case 'members': return members(ctx,item,edit.keys)
    case 'attach': {
      requireWrite(parent && parent.isRegularItem() && item.isPDFAttachment(), 'EXPECTED_DOCUMENT')
      return {parentKey:item.parentKey || null, own:members(ctx,item), group:members(ctx,parent,edit.keys)}
    }
  }
}

async function edited(ctx: Context, ref: Ref, edit: Edit) {
  const value = edit.type === 'collection' ? await readCollection(ctx,ref) : await readItem(ctx,ref,edit.type === 'attach')
  const parent = edit.type === 'attach' ? await readItem(ctx,edit.parent,true) : undefined
  return {value,parent}
}

function checkCreation(ctx: Context, value: Item | Collection, {create,ref}:Creation) {
  clean(ctx,value,create.type === 'copy')
  if (create.type === 'collection') {
    const collection = value as Collection
    requireWrite(same(collectionData(collection),create.values), 'CONTENT_CHANGED')
    requireWrite(!collection.getChildCollections().length && !collection.getChildItems().length,'NEW_DEPENDENCIES')
    return
  }
  const item = value as Item
  if (create.type === 'note') {
    requireWrite(item.isNote() && item.parentKey === create.parent.key && item.getNote() === create.html,'CONTENT_CHANGED')
    requireWrite(!item.getAttachments().length,'NEW_DEPENDENCIES')
  } else if (create.type === 'annotation') {
    const h = create.highlight
    requireWrite(item.isAnnotation() && item.parentKey === h.parent.key && item.annotationType === h.type &&
      item.annotationText === h.text && item.annotationColor === h.color && (item.annotationComment || '') === h.comment &&
      item.annotationPageLabel === h.pageLabel && same(JSON.parse(item.annotationPosition),h.position),'CONTENT_CHANGED')
  } else if (create.type === 'copy') {
    requireWrite(item.isStoredFileAttachment() && item.isPDFAttachment() && item.parentKey === create.file.parent.key,'CONTENT_CHANGED')
    requireWrite(!item.getAnnotations().length,'NEW_DEPENDENCIES')
  } else {
    requireWrite(item.isRegularItem() && native(ctx).ItemTypes.getName(item.itemTypeID) === create.itemType &&
      same(currentFields(ctx,item,create.fields),create.fields),'CONTENT_CHANGED')
    requireWrite(!item.getNotes().length && !item.getAttachments().length,'NEW_DEPENDENCIES')
  }
  requireWrite(item.key === ref.key && item.libraryID === ref.libraryID,'MISSING_OBJECT')
}

/** Only a save observed inside this exact native transaction may establish ownership. */
async function inspectCreated(ctx:Context, effect:Creation, inTransaction=false) {
  const {ref,create} = effect
  const value = create.type === 'collection' ? await readCollection(ctx,ref) : await readItem(ctx,ref,create.type === 'copy')
  if (create.type === 'copy') await checkPDF(ctx,value as Item,create.file.hash)
  if (create.type === 'annotation') {
    const parent = await readItem(ctx,create.highlight.parent)
    requireWrite(parent.id === create.highlight.attachmentID,'PDF_VERSION_CHANGED')
    await checkPDF(ctx,parent,create.highlight.version)
  }
  const digest = await signature(ctx,value)
  checkCreation(ctx,value,effect)
  if (inTransaction) {
    effect.signature = digest
    // BBT fills a missing citationKey from a Notifier callback AFTER commit.
    // Predict the whole resulting object without changing BBT state or writing its key.
    if (create.type === 'import' && !create.fields.citationKey) {
      const manager = native(ctx).BetterBibTeX?.KeyManager
      let proposed
      try { proposed = manager?.propose?.(value as Item) } catch { /* remain conservative */ }
      if (typeof proposed === 'string' && proposed) effect.automaticSignature = await signature(ctx,value,proposed)
    }
  } else {
    requireWrite(effect.signature === digest || effect.automaticSignature === digest, 'CONTENT_CHANGED')
    // Commit to just the actual value: any subsequent manual change must block undo.
    effect.signature = digest
    delete effect.automaticSignature
  }
  return value
}

export async function inspect(ctx:Context,effect:Effect):Promise<State> {
  const {ref} = effect
  if ('create' in effect) {
    const value = await lookup(ctx,ref,effect.create.type === 'collection')
    if (!value) return 'before'
    if (value.deleted) return 'undone'
    await inspectCreated(ctx,effect)
    return 'applied'
  }
  const {edit} = effect
  const {value,parent} = await edited(ctx,ref,edit)
  const current = editValue(ctx,value,edit,parent)
  if (same(current, edit.before)) return 'before'
  if (same(current, edit.after)) return 'applied'
  return 'conflict'
}

export async function verifyOutcome(ctx:Context,effect:Effect,undo:boolean) {
  const expected = !undo ? 'applied' : 'create' in effect ? 'undone' : 'before'
  requireWrite(await inspect(ctx,effect) === expected,'READBACK_MISMATCH')
}

async function createNative(ctx:Context, effect:Creation, touch:Touch, destination?:string) {
  const {ref,create} = effect
  const host = native(ctx)
  canWrite(ctx,ref.libraryID,create.type === 'copy')
  if (create.type === 'collection') {
    const value = await fresh(ctx,ref,new host.Collection())
    requireWrite(!await checkCollection(ctx,ref,create.values),'COLLECTION_EXISTS')
    value.name = create.values.name
    if (create.values.parentKey) value.parentKey = create.values.parentKey
    await save(ctx,value)
    return
  }
  const type = create.type === 'import' ? create.itemType : create.type === 'copy' ? 'attachment' : create.type
  const item = await fresh(ctx,ref,new host.Item(type))
  switch (create.type) {
    case 'import': {
      const ids = identifiers({...create.fields,itemType:create.itemType} as Metadata)
      requireWrite(!await existing(ctx,ref.libraryID,ids),'DUPLICATE_FOUND')
      await validateFields(ctx,ref,item,create.fields)
      assignFields(ctx,item,create.fields)
      break
    }
    case 'note': {
      const parent = await readItem(ctx,create.parent)
      requireWrite(parent.isRegularItem() && !await duplicateNote(ctx,parent,create.html),'DUPLICATE_FOUND')
      clean(ctx,parent)
      touch(parent,['childItems'])
      item.parentID = parent.id
      item.setNote(create.html)
      item.setTags([{tag:'Jadense/MCP'}])
      break
    }
    case 'annotation': {
      const h = create.highlight
      const attachment = await readItem(ctx,h.parent)
      requireWrite(attachment.id === h.attachmentID && !await duplicateAnnotation(ctx,attachment,h),'DUPLICATE_FOUND')
      await checkPDF(ctx,attachment,h.version)
      clean(ctx,attachment)
      touch(attachment,['childItems'])
      item.parentID = attachment.id
      item.annotationType = h.type
      item.annotationAuthorName = ''
      item.annotationText = h.text
      item.annotationIsExternal = false
      item.annotationComment = h.comment
      item.annotationColor = h.color
      item.annotationPageLabel = h.pageLabel
      const [x,,,y] = h.position.rects[0]
      const padded = (n:number,size:number) => String(Math.max(0,Math.min(Math.round(n),10**size-1))).padStart(size,'0')
      item.annotationSortIndex = [padded(h.position.pageIndex,5),padded(999999-y*10,6),padded(x*10,5)].join('|')
      item.annotationPosition = JSON.stringify(h.position)
      item.setTags([{tag:'Jadense/MCP'}])
      break
    }
    case 'copy': {
      const {file} = create
      requireWrite(destination,'FILE_UNAVAILABLE')
      const parent = await readItem(ctx,file.parent,true)
      requireWrite(parent.isRegularItem(),'EXPECTED_DOCUMENT')
      if (file.source) await checkPDF(ctx,await readItem(ctx,file.source,true),file.hash)
      requireWrite(!await duplicateFile(ctx,parent,file.hash),'DUPLICATE_FOUND')
      clean(ctx,parent,true)
      if (file.doi) requireWrite(canonicalDOI(String(parent.getField('DOI'))) === file.doi, 'CONTENT_CHANGED')
      touch(parent,['childItems'])
      item.parentID = parent.id
      item.setField('title','PDF')
      item.attachmentLinkMode = host.Attachments.LINK_MODE_IMPORTED_FILE
      item.attachmentContentType = 'application/pdf'
      item.attachmentPath = destination
      break
    }
  }
  canWrite(ctx,ref.libraryID,create.type === 'copy')
  await save(ctx,item)
}

function setMembers(ctx:Context,item:Item,keys:string[],targets:string[],collections:Collection[]) {
  const keep = item.getCollections(true).filter(id => !keys.includes(collectionByID(ctx,item.libraryID,id).key))
  const chosen = collections.filter(c=>targets.includes(c.key)).map(c=>c.id)
  requireWrite(chosen.length === targets.length,'MISSING_COLLECTION')
  item.setCollections([...keep,...chosen])
}

async function applyEdit(ctx:Context,ref:Ref,edit:Edit,undo:boolean,touch:Touch) {
  const {value,parent} = await edited(ctx,ref,edit)
  const item = value as Item
  const direction = undo ? 'before':'after'
  if (edit.type === 'metadata') await validateFields(ctx,ref,item,edit[direction],undo)
  if (edit.type === 'collection') requireWrite(!await checkCollection(ctx,ref,edit[direction]),'COLLECTION_EXISTS')
  const collections: Collection[] = []
  if (edit.type === 'members' || edit.type === 'attach') {
    for (const key of edit.keys) collections.push(await readCollection(ctx,{libraryID:ref.libraryID,key}))
  }
  for (const collection of collections) clean(ctx,collection)
  if (parent) clean(ctx,parent,true)
  clean(ctx,value,edit.type === 'attach')
  requireWrite(same(editValue(ctx,value,edit,parent),undo ? edit.after:edit.before), 'CONTENT_CHANGED')
  touch(value)
  switch (edit.type) {
    case 'metadata': assignFields(ctx,item,edit[direction]); break
    case 'note': item.setNote(edit[direction]); break
    case 'tags': item.setTags([...item.getTags().filter(t=>!edit.names.includes(t.tag)),...edit[direction]]); break
    case 'members': setMembers(ctx,item,edit.keys,edit[direction],collections); break
    case 'collection': {
      const collection = value as Collection
      collection.name = edit[direction].name
      collection.parentKey = edit[direction].parentKey || false
      break
    }
    case 'attach': {
      if (!parent) throw new McpError('MISSING_OBJECT')
      // Native save transfers a standalone PDF's collections to its new parent.
      touch(parent)
      item.parentID = undo ? null : parent.id
      if (undo) setMembers(ctx,item,edit.keys,edit.before.own,collections)
      break
    }
  }
  await save(ctx,value)
  if (parent && edit.type === 'attach' && undo) {
    clean(ctx,parent,true)
    requireWrite(same(members(ctx,parent,edit.keys),edit.after.group),'CONTENT_CHANGED')
    setMembers(ctx,parent,edit.keys,edit.before.group,collections)
    if (parent.hasChanged()) await save(ctx,parent)
  }
}

export async function commit(ctx:Context, effect:Effect, undo:boolean, observed:()=>Promise<void>, destination?:string) {
  const {ref} = effect
  await transaction(ctx, async touch => {
    if ('create' in effect) {
      if (undo) {
        requireWrite(hasTrash(ctx,ref.libraryID),'NO_TRASH')
        const value = await inspectCreated(ctx,effect)
        touch(value)
        if (effect.create.type!=='collection' && value.parentID) {
          const parent=native(ctx).Items.get(value.parentID)
          if (parent && parent.libraryID===ref.libraryID) touch(parent,['childItems'])
        }
        value.deleted = true
        await save(ctx,value)
        await verifyOutcome(ctx,effect,true)
      } else {
        await createNative(ctx,effect,touch,destination)
        await inspectCreated(ctx,effect,true)
      }
    } else {
      await applyEdit(ctx,ref,effect.edit,undo,touch)
      await verifyOutcome(ctx,effect,undo)
    }
    ctx.check(ref.libraryID)
    await observed()
    ctx.check(ref.libraryID)
  })
  // Committed reads are distinct from in-transaction observations.
  await verifyOutcome(ctx,effect,undo)
}
