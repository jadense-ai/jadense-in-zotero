import { describe, expect, it } from "vitest"
import { restartPhase } from "../../scripts/smoke-research.mjs"

describe("research smoke launch plan", () => {
  it("runs the core workflow and individual scenarios in one process by default", () => {
    expect(restartPhase([])).toBeUndefined()
    for (const flag of [
      "--long-pdf-only", "--feature-settings-only", "--analysis-runtime-only",
      "--simple-reading-only", "--pdf-translation-only", "--jadense-mode-only", "--webdav-only",
    ]) {
      expect(restartPhase([flag, "--documents-only"])).toBeUndefined()
      expect(restartPhase([flag, "--restart"])).toBeDefined()
    }
  })

  it("resumes only the requested scenario and never starts another peer from the peer", () => {
    expect(restartPhase(["--documents-only", "--document-restart"])).toBe("resumeOnly")
    expect(restartPhase(["--feature-settings-only", "--restart"])).toBe("featureSettingsResume")
    const webdav = ["--webdav-only", "--restart"]
    expect(restartPhase(webdav)).toBe("webdavResume")
    expect(restartPhase(webdav, true)).toBeUndefined()
  })

  it("rejects incompatible restart requests before launching Zotero", () => {
    expect(() => restartPhase(["--restart"])).toThrow()
    expect(() => restartPhase(["--long-pdf-only", "--document-restart"])).toThrow()
    expect(() => restartPhase(["--restart", "--feature-settings-only", "--webdav-only"])).toThrow()
    expect(() => restartPhase(["--restart", "--pdf-translation-only", "--pdf-viewer-fixture", "demo"])).toThrow()
  })
})
