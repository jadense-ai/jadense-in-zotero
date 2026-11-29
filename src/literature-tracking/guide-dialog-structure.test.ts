// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { showGuide } from "./dialog"

// jsdom 未实现 <dialog> 的 showModal/close；补齐最小行为以验证指南结构。
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", "") }
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")) }

describe("frontier radar quick start dialog", () => {
  it("renders profile options collapsed by default, expands on demand, and opens focused at the top", () => {
    showGuide(document, () => {})
    const dialog = document.querySelector("dialog.lt-guide[open]") as HTMLDialogElement | null
    expect(dialog).toBeTruthy()
    const rows = Array.from(dialog!.querySelectorAll<HTMLDetailsElement>("details.lt-guide-option"))
    expect(rows).toHaveLength(7)
    expect(rows.every(row => !row.open)).toBe(true)
    for (const row of rows) {
      expect(row.querySelector("summary svg.lt-chevron")).toBeTruthy()
      expect(row.querySelector(".lt-collapsible-body")?.textContent?.length).toBeGreaterThan(0)
    }
    expect(dialog!.textContent).toContain("多个短语表示匹配任一兴趣")
    expect(document.activeElement).toBe(dialog)
    expect(dialog!.scrollTop).toBe(0)
    rows[0]!.querySelector("summary")!.click()
    expect(rows[0]!.open).toBe(true)
    expect(rows.slice(1).every(row => !row.open)).toBe(true)
  })
})
