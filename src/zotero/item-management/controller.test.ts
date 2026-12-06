import { describe, expect, it, vi } from 'vitest'
import type { ItemRef, ItemSnapshot, LookupResult } from '@/item-management/model'
import type { ZoteroManagerWindow } from '../manager-window'
import { ItemManagementController, itemManagementInvocation } from './controller'
import type { BatchReceipt } from './receipts'
import type { ItemWrite } from './writer'

const snapshot: ItemSnapshot = {
  libraryID: 1, itemKey: 'BOOK0001', itemID: 7, editable: true, itemType: 'journalArticle',
  supportedFields: ['DOI'], fields: { DOI: 'doi:10.1234/record' }, title: 'Synthetic item', firstAuthor: 'Example', year: '2024', extra: '',
}
const nativeItem = (id: number) => ({ id, key: `BOOK000${id}`, libraryID: 1, isRegularItem: () => true })

function setup() {
  const window = { ZoteroPane: { getSelectedItems: vi.fn(() => [nativeItem(2)]) } }
  const receipt: BatchReceipt = { id: 'apply-first', version: 1, operation: 'apply', createdAt: new Date().toISOString(), results: [] }
  const services = {
    host: { snapshot: vi.fn(async (_ref: ItemRef) => snapshot), libraryName: () => 'Synthetic library', openItem: vi.fn(async () => {}) },
    writer: {
      ready: Promise.resolve(), storageAvailable: true, list: () => [],
      apply: vi.fn(async (_rows: readonly ItemWrite[]) => receipt), undo: vi.fn(async () => receipt), acknowledge: vi.fn(async () => true),
    },
    provider: { lookup: vi.fn(async (): Promise<LookupResult> => ({ candidates: [], statuses: [] })) },
    receiptsChanged: vi.fn(),
  }
  const controller = new ItemManagementController(services, window as unknown as ZoteroManagerWindow, [snapshot], vi.fn())
  return { controller, services, window }
}

describe('item management window controller', () => {
  it('takes native menu context first and falls back to the event window selection', () => {
    const other = { getMainWindow: vi.fn() }
    const window = { ZoteroPane: { getSelectedItems: vi.fn(() => [nativeItem(3)]) } }
    const event = { target: { ownerDocument: { defaultView: window } } } as unknown as Event
    expect(itemManagementInvocation(other, event, { items: [nativeItem(1)] }).refs[0].itemID).toBe(1)
    expect(itemManagementInvocation(other, event, { items: [] }).refs).toEqual([])
    expect(itemManagementInvocation(other, event, {}).refs[0].itemID).toBe(3)
    expect(other.getMainWindow).not.toHaveBeenCalled()
  })

  it('scans the frozen references locally until the user refreshes the native selection', async () => {
    const { controller, services, window } = setup()
    await controller.repreview()
    expect(services.host.snapshot.mock.calls[0][0]).toMatchObject({ itemKey: snapshot.itemKey })
    expect(window.ZoteroPane.getSelectedItems).not.toHaveBeenCalled()
    expect(services.provider.lookup).not.toHaveBeenCalled()
    expect(services.writer.apply).not.toHaveBeenCalled()
    await controller.refresh()
    expect(services.host.snapshot.mock.calls[1][0]).toMatchObject({ itemKey: 'BOOK0002' })
  })

  it('rejects unknown, stale or repeated selection IDs and coalesces an active apply', async () => {
    const { controller, services } = setup()
    await controller.repreview()
    const plan = controller.getState().plan
    const id = plan.items[0].changes[0].id
    await controller.apply(plan.version - 1, [id])
    await controller.apply(plan.version, ['invented'])
    await controller.apply(plan.version, [id, id])
    expect(services.writer.apply).not.toHaveBeenCalled()
    const apply = controller.apply(plan.version, [id])
    expect(controller.apply(plan.version, [id])).toBe(apply)
    await apply
    expect(services.writer.apply).toHaveBeenCalledTimes(1)
    expect(services.writer.apply.mock.calls[0][0][0].changes[0]).toMatchObject({ field: 'DOI', before: 'doi:10.1234/record', after: '10.1234/record' })
    await controller.apply(plan.version, [id])
    expect(services.writer.apply).toHaveBeenCalledTimes(1)
  })

  it('discards metadata returned after cancellation without losing the local plan', async () => {
    const { controller, services } = setup()
    await controller.repreview()
    let resolve!: (value: LookupResult) => void
    services.provider.lookup.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    expect(controller.describeLookup()).toEqual([{
      ref: { libraryID: 1, itemKey: snapshot.itemKey, itemID: 7 },
      kind: 'doi', doi: '10.1234/record', providers: ['doi', 'crossref', 'datacite'],
    }])
    const lookup = controller.lookup()
    await Promise.resolve()
    controller.cancel()
    resolve({ candidates: [], statuses: [{ provider: 'doi', stage: 'resolution', status: 'resolved', checkedAt: 1 }] })
    await lookup
    expect(controller.getState().plan.items[0].lookup).toBeUndefined()
    expect(controller.getState().plan.items[0].changes[0].field).toBe('DOI')
  })
})
