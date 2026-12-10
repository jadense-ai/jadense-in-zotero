/** 帮助更新边界测试：真实版本委托 Gecko，网络失败不进入业务流程。 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { checkLatestRelease, compareGeckoVersions, installedPluginVersion, LATEST_RELEASE_API, openHelpLink, releaseNotes, releaseSummary, REPOSITORY_URL, visibleReleaseNotes } from "./manager-help"
import { supportsIntegratedTitlebar } from "./manager-titlebar"

afterEach(() => vi.useRealTimers())
const stable = { tag_name: "v0.4.10", draft: false, prerelease: false }

describe("manual release checks", () => {
  it("reads installed version, delegates Gecko version comparison and rejects unreadable metadata", async () => {
    const getAddonByID = vi.fn().mockResolvedValue({ version: "0.4.9" })
    expect(await installedPluginVersion("installed-id", { ChromeUtils: { importESModule: () => ({ AddonManager: { getAddonByID } }) } })).toBe("0.4.9")
    const compare = vi.fn().mockReturnValue(-1)
    const result = releaseSummary({ ...stable, arbitrary: { ignored: true }, html_url: "javascript:evil()" }, "0.4.9", (a, b) => compareGeckoVersions(a, b, { Services: { vc: { compare } } }))
    expect(compare).toHaveBeenCalledWith("0.4.9", "0.4.10")
    expect(result.state).toBe("available")
    expect(result.url).toBe(`${REPOSITORY_URL}/releases/tag/v0.4.10`)
    for (const [order, state] of [[0, "latest"], [1, "ahead"], [-1, "available"]] as const) {
      expect(releaseSummary(stable, "0.4.10", () => order).state).toBe(state)
    }
    for (const payload of [null, {}, { ...stable, prerelease: true }, { ...stable, draft: true }, { ...stable, tag_name: "release/unknown" }]) {
      expect(() => releaseSummary(payload, "0.4.4", () => 0)).toThrow()
    }
  })

  it("extracts bilingual release notes safely and sanitizes raw HTML", () => {
    const body = `## 本次更新\n\n- **新增** [对照翻译](https://example.invalid) 与导出。\n- 修复更新弹窗。\n\n## What's new\n\n- Add parallel translation and export.\n\n## 操作与配置\n- 不应进入摘要。`
    const result = releaseSummary({ ...stable, body }, "0.4.9", () => -1)
    expect(result.notes).toEqual({ zhCN: ["新增 对照翻译 与导出。", "修复更新弹窗。"], enUS: ["Add parallel translation and export."] })
    expect(visibleReleaseNotes(result.notes, "en-US")).toEqual({ items: ["Add parallel translation and export."], language: "en-US" })
    expect(releaseNotes("## 本次更新\n- <img src=x onerror=alert(1)>文本").zhCN).toEqual(["文本"])
    expect(visibleReleaseNotes({ zhCN: ["中文摘要"], enUS: [] }, "en-US")).toEqual({ items: ["中文摘要"], language: "zh-CN" })
  })

  it("uses credential-free GET and contains HTTP, network, JSON, version and timeout failures", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...stable, assets: [], future: true }) })
    expect((await checkLatestRelease("0.4.4", () => -1, request)).state).toBe("available")
    expect(request).toHaveBeenCalledWith(LATEST_RELEASE_API, expect.objectContaining({ credentials: "omit", signal: expect.any(AbortSignal) }))
    for (const status of [403, 404, 429, 500]) {
      await expect(checkLatestRelease("0.4.4", () => 0, vi.fn().mockResolvedValue({ ok: false, status }))).rejects.toThrow(`GitHub ${status}`)
    }
    await expect(checkLatestRelease("0.4.4", () => 0, vi.fn().mockRejectedValue(new Error("offline")))).rejects.toThrow("offline")
    await expect(checkLatestRelease("0.4.4", () => 0, vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error("JSON") } }))).rejects.toThrow("JSON")
    await expect(installedPluginVersion("missing", {})).rejects.toThrow()
    expect(() => compareGeckoVersions("1", "2", {})).toThrow()

    vi.useFakeTimers()
    const hanging = vi.fn((_url, options) => new Promise<Response>((_resolve, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")))))
    const timedOut = expect(checkLatestRelease("0.4.4", () => 0, hanging)).rejects.toThrow("aborted")
    await vi.advanceTimersByTimeAsync(10_000)
    await timedOut
  })

  it("opens fixed repository links via system browser and detects Windows integrated titlebar support", () => {
    const launchURL = vi.fn()
    openHelpLink({ launchURL }, REPOSITORY_URL)
    expect(launchURL).toHaveBeenCalledWith("https://github.com/jadense-ai/jadense-in-zotero")
    expect(() => openHelpLink(null, REPOSITORY_URL)).toThrow()
    expect(supportsIntegratedTitlebar("WINNT", "10.0.4", "22631")).toBe(true)
    expect(supportsIntegratedTitlebar("Darwin")).toBe(false)
    expect(supportsIntegratedTitlebar("Linux")).toBe(false)
  })
})
