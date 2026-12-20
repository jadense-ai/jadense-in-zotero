/**
 * Installed-XPI smoke 日志判定测试。
 * 上游模拟 Zotero 冷启动输出，下游确保插件注册标记必需且运行时拒绝错误会使 smoke 失败。
 */
import { describe, expect, it } from "vitest"

import {
  INSTALLED_SMOKE_LOCALIZATION_MARKER,
  INSTALLED_SMOKE_MANAGER_MARKER,
  INSTALLED_SMOKE_START_MARKER,
  validateInstalledSmokeLog,
} from "../../scripts/smoke-installed-xpi.mjs"

const pluginId = "jadense-in-zotero@jadense.cn"

function passingLogLines() {
  return [
    `Plugin ${pluginId} registered preference pane jadense-in-zotero-preferences`,
    INSTALLED_SMOKE_LOCALIZATION_MARKER,
    INSTALLED_SMOKE_MANAGER_MARKER,
    INSTALLED_SMOKE_START_MARKER,
  ]
}

describe("installed-XPI smoke log validation", () => {
  it("requires plugin registration, startup and manager initialization", () => {
    expect(validateInstalledSmokeLog({ stdout: passingLogLines().join("\n"), stderr: "", pluginId })).toEqual([])
    for (const marker of passingLogLines()) {
      const stdout = passingLogLines().filter(line => line !== marker).join("\n")
      expect(validateInstalledSmokeLog({ stdout, stderr: "", pluginId })).toHaveLength(1)
    }
  })

  it("rejects installed runtime errors", () => {
    for (const runtimeError of [
      'ItemPaneSectionAPI: Error: Option must have .header["l10nID"]',
      "MenuAPI: Error: menu localization failed",
      "[Jadense in Zotero] Manager failed to initialize",
      "TypeError: fetch called on an object that does not implement interface Window",
      "[Jadense in Zotero] Chrome content registration was unavailable; manager and preferences chrome URLs may not load.",
    ]) {
      expect(validateInstalledSmokeLog({ stdout: passingLogLines().join("\n"), stderr: runtimeError, pluginId })).toContain(`Rejected Zotero log line: ${runtimeError}`)
    }
  })
})
