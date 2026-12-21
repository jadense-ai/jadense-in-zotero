/** 单篇和批量收藏共用原生文库/分类树；选择仅保存在弹窗内，确认后才执行写入。 */
import { createChevron } from '@/zotero/ui/chevron'
import { uiText as t } from '@/zotero/ui-preferences'
import type { ImportHost } from './import'
import { element as el, button } from './dialog'

export type Destination = { libraryID: number; collectionID?: number }
type Node = Destination & { key: string; label: string; editable: boolean; children: Node[] }

/** 顶栏图标按钮保留可访问名称及原生悬停提示。 */
export function favoriteIcon(doc: Document, download: boolean, action: () => void) {
  const label=download?t('favorite-dialog.save-with-pdf'):t('favorite-dialog.save-to-zotero')
  const control=button(doc,'',action);control.classList.add('lt-icon-button');control.title=label;control.setAttribute('aria-label',label)
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true')
  const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',download?'M5 3h9v6M5 3v18l5-3 4 3v-5M18 8v8m-3-3 3 3 3-3M15 20h6':'M6 3h12v18l-6-4-6 4V3Z');svg.append(path);control.append(svg)
  return control
}

export function chooseFavoriteDestination(doc: Document, host: ImportHost, count: number, download: boolean, save: (destination: Destination) => Promise<void>) {
  const opener=doc.activeElement as HTMLElement|null,dialog=el(doc,'dialog','lt-dialog lt-favorite-dialog')
  const title=el(doc,'h2','',download?t('favorite-dialog.save-and-download-pdf'):t('favorite-dialog.save-to-zotero-2'));title.id='lt-favorite-title';dialog.setAttribute('aria-labelledby',title.id)
  const hint=el(doc,'p','lt-muted',t('favorite-dialog.save-papers-to-the-selected-library-or', { count }))
  const tree=el(doc,'div','lt-destination-tree');tree.setAttribute('role','tree');tree.setAttribute('aria-label',t('favorite-dialog.libraries-and-collections'))
  const selectedText=el(doc,'p','lt-muted'),feedback=el(doc,'p','lt-status');feedback.setAttribute('role','status')
  const roots:Node[]=[],expanded=new Set<string>();let selected:Node|undefined,focusKey='',busy=false,closed=false
  try {
    for(const library of host.Libraries.getAll()) {
      const root:Node={key:`library:${library.libraryID}`,libraryID:library.libraryID,label:library.name,editable:library.editable,children:[]};roots.push(root);expanded.add(root.key)
      try {
        const collections=host.Collections.getByLibrary(library.libraryID,true),nodes=new Map<number,Node>()
        for(const folder of collections)nodes.set(folder.id,{key:`collection:${folder.id}`,libraryID:library.libraryID,collectionID:folder.id,label:folder.name,editable:library.editable,children:[]})
        for(const folder of collections) {
          const node=nodes.get(folder.id)!,parent=folder.parentID?nodes.get(folder.parentID):undefined
          ;(parent&&parent!==node?parent:root).children.push(node)
        }
      } catch { feedback.textContent=t('favorite-dialog.some-collections-are-unavailable-you-can-still') }
    }
  } catch { feedback.textContent=t('favorite-dialog.unable-to-read-libraries-please-try-again') }
  selected=roots.find(node=>node.libraryID===host.Libraries.userLibraryID&&node.editable)??roots.find(node=>node.editable);focusKey=(selected??roots[0])?.key??''
  const cancel=button(doc,t('dialog.cancel'),()=>dialog.close())
  const confirm=button(doc,download?t('favorite-dialog.save-with-pdf'):t('favorite-dialog.save'),()=>{void(async()=>{
    if(busy||!selected)return
    const destination={libraryID:selected.libraryID,collectionID:selected.collectionID};busy=true;confirm.disabled=cancel.disabled=true;tree.setAttribute('aria-busy','true');renderTree()
    try{await save(destination);if(!closed)dialog.close()}catch(error){feedback.textContent=(error as Error).message}finally{busy=false;if(!closed){cancel.disabled=false;tree.removeAttribute('aria-busy');renderTree()}}
  })()},true)
  function renderTree(focus=false) {
    tree.replaceChildren();const visible:{node:Node;parent?:Node;depth:number}[]=[],seen=new Set<string>()
    const visit=(nodes:Node[],depth:number,parent?:Node)=>{for(const node of nodes){if(seen.has(node.key))continue;seen.add(node.key);visible.push({node,parent,depth});if(expanded.has(node.key))visit(node.children,depth+1,node)}};visit(roots,1)
    const focusNode=(key:string)=>{focusKey=key;renderTree(true)}
    for(const {node,parent,depth} of visible) {
      const row=button(doc,'',()=>{if(busy)return;focusKey=node.key;if(node.editable)selected=node;renderTree(true)})
      row.className='lt-tree-node';row.dataset.key=node.key;row.style.paddingInlineStart=`${(depth-1)*20+8}px`;row.tabIndex=node.key===focusKey?0:-1
      row.setAttribute('role','treeitem');row.setAttribute('aria-level',String(depth));row.setAttribute('aria-label',node.label);row.setAttribute('aria-selected',String(selected===node));row.setAttribute('aria-disabled',String(!node.editable||busy))
      const siblings=parent?.children??roots;row.setAttribute('aria-setsize',String(siblings.length));row.setAttribute('aria-posinset',String(siblings.indexOf(node)+1))
      if(node.children.length)row.setAttribute('aria-expanded',String(expanded.has(node.key)))
      const twist=el(doc,'span','lt-tree-twist');twist.setAttribute('aria-hidden','true');if(node.children.length)twist.append(createChevron(doc,'lt-tree-chevron',expanded.has(node.key)?'down':'right'));twist.addEventListener('click',event=>{if(busy||!node.children.length)return;event.stopPropagation();if(expanded.has(node.key))expanded.delete(node.key);else expanded.add(node.key);focusNode(node.key)})
      row.append(twist,el(doc,'span','lt-tree-kind',node.collectionID===undefined?'▤':'▱'),el(doc,'span','lt-tree-label',node.label));if(!node.editable)row.append(el(doc,'span','lt-muted',t('favorite-dialog.read-only')))
      row.addEventListener('keydown',event=>{
        if(busy)return
        const index=visible.findIndex(v=>v.node===node);let next:string|undefined
        if(event.key==='ArrowDown')next=visible[Math.min(index+1,visible.length-1)]?.node.key
        else if(event.key==='ArrowUp')next=visible[Math.max(index-1,0)]?.node.key
        else if(event.key==='Home')next=visible[0]?.node.key
        else if(event.key==='End')next=visible.at(-1)?.node.key
        else if(event.key==='ArrowRight'){if(node.children.length&&!expanded.has(node.key)){expanded.add(node.key);next=node.key}else next=node.children[0]?.key}
        else if(event.key==='ArrowLeft'){if(node.children.length&&expanded.has(node.key)){expanded.delete(node.key);next=node.key}else next=parent?.key}
        else return
        event.preventDefault();if(next)focusNode(next)
      });tree.append(row)
    }
    confirm.disabled=busy||!selected;selectedText.textContent=selected?t('favorite-dialog.destination', { label: selected.label }):t('favorite-dialog.no-writable-library-available')
    if(focus)Array.from(tree.querySelectorAll<HTMLButtonElement>('button')).find(row=>row.dataset.key===focusKey)?.focus()
  }
  const footer=el(doc,'div','lt-dialog-footer');footer.append(cancel,confirm);dialog.append(title,hint,tree,selectedText,feedback,footer)
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault()})
  const cleanup=()=>{if(closed)return;closed=true;dialog.remove();if(opener?.isConnected)opener.focus();else doc.querySelector<HTMLElement>('.lt-list-title input')?.focus()};dialog.addEventListener('close',cleanup,{once:true})
  renderTree();doc.body.append(dialog);dialog.showModal();tree.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  return()=>{dialog.close();cleanup()}
}
