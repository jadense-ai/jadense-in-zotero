/** 浮窗交互的合成几何回归：覆盖标题拖动、四边缩放、视口约束、键盘等价操作和卸载。 */
import { describe, expect, it, vi } from "vitest"
import { makeTranslationWindowInteractive, translationGlassBackground, matchesTranslationHistory, matchesTranslationSource } from "./document-ui"
import type { TranslationRecord } from "@/chat/translation-history"
import type { DocumentTask } from "./document-store"

it("filters local translation history by normalized keywords, type and inclusive date range", () => {
  const now = Date.parse("2026-09-11T12:00:00Z")
  const record: TranslationRecord = { id: "selection", createdAt: "2026-09-04T12:00:00Z", source: { itemID: 1, title: "Frequency Comb", citation: "Ada 2026", text: "光谱原文", itemKey: "PDF001" }, result: { sourceLanguage: "en", targetLanguage: "zh", text: "翻译结果" } }
  expect(matchesTranslationHistory(record, "  ＦＲＥＱＵＥＮＣＹ ada 翻译  ", "selection", 7, now)).toBe(true)
  expect(matchesTranslationHistory(record, "PDF001 光谱", "all", 0, now)).toBe(true)
  expect(matchesTranslationHistory(record, "comb missing", "all", 0, now)).toBe(false)
  expect(matchesTranslationHistory(record, "", "full", 0, now)).toBe(false)
  expect(matchesTranslationHistory(record, "", "all", 7, now + 1)).toBe(false)
  const task = { source: { itemID: 1, title: "Frequency Comb", itemKey: "PDF001" }, createdAt: record.createdAt } as DocumentTask
  expect(matchesTranslationHistory(task, "comb", "full", 30, now)).toBe(true)
  expect(matchesTranslationHistory(task, "", "selection", 0, now)).toBe(false)
})

class TestDocument extends EventTarget {
  defaultView = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 })
  createElementNS(_namespace: string, tagName: string) { return new TestElement(this, tagName) }
}
class TestElement extends EventTarget {
  dataset: Record<string, string> = {}
  attributes = new Map<string, string>()
  properties = new Map<string, string>()
  style = { left: "100px", top: "80px", width: "430px", height: "350px", right: "", setProperty: (name: string, value: string) => this.properties.set(name, value) }
  children: TestElement[] = []
  parent?: TestElement
  hidden = false
  autoHeight = 350
  clientLeft = 1
  clientTop = 1
  constructor(readonly ownerDocument: TestDocument, readonly tagName: string) { super() }
  setAttribute(key: string, value: string) { this.attributes.set(key, value) }
  append(child: TestElement) { this.children.push(child); child.parent = this }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this) }
  contains(target: TestElement): boolean { return target === this || this.children.some(child => child.contains(target)) }
  querySelector(selector: string) { return this.children.find(child => child.tagName === selector) }
  closest(selector: string): TestElement | null {
    if (selector === "[data-jdx-resize]" ? Boolean(this.dataset.jdxResize) : selector.split(",").includes(this.tagName)) return this
    return this.parent?.closest(selector) ?? null
  }
  getBoundingClientRect() {
    const left = parseFloat(this.style.left), top = parseFloat(this.style.top)
    const width = parseFloat(this.style.width), height = this.style.height ? parseFloat(this.style.height) : this.autoHeight
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  setPointerCapture = vi.fn(() => { throw new Error("synthetic pointer") })
}
function event(target: EventTarget, name: string, properties: Record<string, unknown>) {
  const value = new Event(name, { cancelable: true })
  for (const [key, entry] of Object.entries(properties)) Object.defineProperty(value, key, { value: entry })
  target.dispatchEvent(value)
  return value
}
function fixture(preferences?: Parameters<typeof makeTranslationWindowInteractive>[2], heightMode: 'auto' | 'manual' = 'manual') {
  const doc = new TestDocument(), root = new TestElement(doc, "aside"), header = new TestElement(doc, "header")
  const button = new TestElement(doc, "button"); root.append(header); header.append(button)
  const configured = preferences && {
    read: () => ({ heightMode, ...preferences.read() }),
    save: preferences.save,
  }
  const control = makeTranslationWindowInteractive(root as unknown as HTMLElement, header as unknown as HTMLElement, configured)
  const down = (target: TestElement) => event(root, "pointerdown", { target, button: 0, pointerId: 1, clientX: 0, clientY: 0 })
  const move = (dx: number, dy: number) => event(doc, "pointermove", { pointerId: 1, clientX: dx, clientY: dy })
  const resize = (direction: string, dx: number, dy: number) => {
    down(root.children.find(child => child.dataset.jdxResize === direction)!); move(dx, dy); event(doc, "pointerup", {})
  }
  return { doc, root, header, button, control, down, move, resize }
}

describe("shared translation floating geometry", () => {
  it('restores preferred geometry after a temporary viewport contraction without saving the clamp', () => {
    const save = vi.fn(), geometry = { left: 500, top: 400, width: 430, height: 350 }
    const f = fixture({ read: () => ({ placement: 'remember', geometry }), save })
    f.control.open()
    f.doc.defaultView.innerWidth = 320; f.doc.defaultView.innerHeight = 240
    f.control.clamp()
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 8, top: 8, width: 304, height: 224 })
    expect(save).not.toHaveBeenCalled()
    f.doc.defaultView.innerWidth = 1000; f.doc.defaultView.innerHeight = 800
    f.control.clamp()
    expect(f.root.getBoundingClientRect()).toMatchObject(geometry)
    event(f.header, 'keydown', { key: 'ArrowLeft', target: f.header })
    expect(save).toHaveBeenLastCalledWith({ ...geometry, left: 490 }, true, 'manual')
    f.control.remove()
  })
  it('sizes to content by default and keeps an explicit height only after a vertical resize', () => {
    const geometry = { left: 100, top: 80, width: 430, height: 500 }
    const f = fixture({ read: () => ({ placement: 'remember', heightMode: 'auto', geometry }), save: vi.fn() })
    f.root.autoHeight = 260
    f.control.open()
    expect(f.root.dataset.heightMode).toBe('auto')
    expect(f.root.style.height).toBe('')
    expect(f.root.getBoundingClientRect().height).toBe(260)
    f.root.autoHeight = 390
    f.control.clamp()
    expect(f.root.getBoundingClientRect().height).toBe(390)
    f.resize('se', 30, 0)
    expect(f.root.dataset.heightMode).toBe('auto')
    expect(f.root.style.height).toBe('')
    f.resize('s', 0, 30)
    expect(f.root.dataset.heightMode).toBe('manual')
    expect(f.root.getBoundingClientRect().height).toBe(420)
    f.control.remove()
  })
  it('positions below selection, flips above near the bottom, and contains oversized windows', () => {
    const f = fixture({ read: () => ({ placement: 'selection', geometry: { left: 8, top: 8, width: 430, height: 350 } }), save: vi.fn() })
    let top = 100
    f.control.open(() => ({ left: 900, top, bottom: top + 20 }))
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 562, top: 128 })
    top = 700; f.control.clamp()
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 562, top: 342 })
    f.control.open(() => ({ left: NaN, top: NaN, bottom: NaN }))
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 8, top: 8 })
    f.control.remove()
  })
  it("moves a title drag, ignores interactive controls, and stops on pointer cancellation", () => {
    const f = fixture()
    f.down(f.button); f.move(200, 100)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 100, top: 80 })
    f.down(f.header); f.move(100, 50)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 200, top: 130, width: 430, height: 350 })
    event(f.doc, "pointercancel", {}); f.move(300, 300)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 200, top: 130 })
    f.control.remove()
  })

  it("resizes from every edge while preserving the opposite anchor", () => {
    const f = fixture()
    f.resize("e", 70, 0)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 100, width: 500 })
    f.resize("s", 0, 60)
    expect(f.root.getBoundingClientRect()).toMatchObject({ top: 80, height: 410 })
    f.resize("w", -40, 0)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 60, right: 600, width: 540 })
    f.resize("n", 0, -30)
    expect(f.root.getBoundingClientRect()).toMatchObject({ top: 50, bottom: 490, height: 440 })
    f.resize("nw", -500, -500)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 8, top: 8, right: 600, bottom: 490 })
    f.resize("se", 5000, 5000)
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 8, top: 8, right: 992, bottom: 792 })
    f.resize("se", -5000, -5000)
    expect(f.root.getBoundingClientRect()).toMatchObject({ width: 300, height: 220 })
    f.control.remove()
  })

  it("provides keyboard movement and resizing, clamps viewport changes, and cleans up listeners", () => {
    const f = fixture()
    event(f.header, "keydown", { key: "ArrowRight", target: f.header })
    event(f.header, "keydown", { key: "ArrowDown", shiftKey: true, target: f.header })
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 110, top: 80, height: 360 })
    f.doc.defaultView.innerWidth = 500
    f.doc.defaultView.innerHeight = 460
    event(f.doc.defaultView, "resize", {})
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 62, top: 80 })
    f.down(f.header)
    f.control.remove(); f.move(100, 100)
    event(f.header, "keydown", { key: "ArrowLeft", target: f.header })
    expect(f.root.getBoundingClientRect()).toMatchObject({ left: 62, top: 80 })
    expect(f.root.children).toEqual([f.header])
  })

  it("bounds the upward appearance menu to the actual floating height and large footer", () => {
    const f = fixture(), footer = new TestElement(f.doc, "footer")
    footer.style.height = "68px"; f.root.append(footer)
    f.resize("se", -500, -500)
    expect(f.root.getBoundingClientRect().height).toBe(220)
    expect(f.root.properties.get("--jdx-window-menu-max-height")).toBe("132px")
    f.resize("s", 0, 150)
    expect(f.root.properties.get("--jdx-window-menu-max-height")).toBe("282px")
    f.control.remove()
  })

  it("accepts a wrapped title target while leaving header form controls to their native keys", () => {
    const f = fixture()
    const wrappedHeader = { closest: () => null }
    event(f.header, "keydown", { key: "ArrowRight", shiftKey: true, target: wrappedHeader })
    expect(f.root.getBoundingClientRect().width).toBe(440)
    event(f.header, "keydown", { key: "ArrowRight", shiftKey: true, target: f.button })
    expect(f.root.getBoundingClientRect().width).toBe(440)
    f.control.remove()
  })

  it("aligns native live PDF backgrounds for both panes and releases removed frames without modifying them", () => {
    const doc = new TestDocument(), root = new TestElement(doc, "aside")
    const primary = new TestElement(doc, "iframe"), secondary = new TestElement(doc, "iframe")
    primary.style.left = "0px"; primary.style.top = "40px"; primary.style.width = "500px"
    secondary.style.left = "500px"; secondary.style.top = "40px"; secondary.style.width = "500px"
    let frames = [primary, secondary]
    const register = vi.fn()
    Object.assign(doc, { mozSetImageElement: register, querySelectorAll: () => frames })
    const control = translationGlassBackground(root as unknown as HTMLElement)
    const background = root.children[0], [first, second] = background.children
    expect(first.style).toMatchObject({ left: "-101px", top: "-41px", width: "500px" })
    expect(second.style.left).toBe("399px")
    expect(register.mock.calls.map(call => call[1])).toEqual([primary, secondary])
    expect(primary.attributes.size).toBe(0)
    root.style.left = "130px"; control.sync()
    expect(first.style.left).toBe("-131px")
    expect(register).toHaveBeenCalledTimes(2)
    frames = [primary]; control.sync()
    expect(background.children).toEqual([first])
    expect(register.mock.calls[2][1]).toBeNull()
    control.remove()
    expect(root.children).toEqual([])
    expect(register.mock.calls[3][1]).toBeNull()
  })
})

/** 不同附件、文库与复用 ID 不混入当前 PDF；旧记录兼容本地 ID。 */
it("scopes selection history to the current PDF attachment", () => {
  const current = { itemID: 42, libraryID: 1, itemKey: "PDF42" }
  const source = { ...current, text: "selected text" }
  expect(matchesTranslationSource(source, current)).toBe(true)
  expect(matchesTranslationSource({ ...source, itemID: 43 }, current)).toBe(false)
  expect(matchesTranslationSource({ ...source, libraryID: 2 }, current)).toBe(false)
  expect(matchesTranslationSource({ ...source, itemKey: "OTHER" }, current)).toBe(false)
  expect(matchesTranslationSource({ itemID: 42, text: "legacy" }, current)).toBe(true)
})
