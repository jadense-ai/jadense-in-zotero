# Install Jadense in Zotero

[English home](../README.md) · [中文](installation.md) · [First steps](quick-start.en.md) · [Troubleshooting](faq.en.md)

Use Zotero **Desktop** on Windows, macOS or Linux. The source tree targets Zotero 8.0 through 10.0.x. The release notes for your download list its supported versions. Automatic figure detection requires a compatible reader in Zotero 10.0.1 or later. Manual capture is available on earlier supported versions.

## Choose a download

- For everyday use, get the **.xpi** from [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/latest). Expand **Assets**. Leave the file intact.
- For an offline Windows x64 installation, get the **windows-x64-offline.zip** from the same release. Reserve about 6 GiB for setup. Extract the outer archive once. It contains an XPI and compressed engine packages.
- On a restricted network, the plugin also lists Baidu and Quark mirrors under **Help → Check for updates**. Match the version and filename with the release.

The source archives on GitHub are for developers. To build the working branch, see [Contributing](../CONTRIBUTING.en.md). For the source used in v2.0.0, choose the [v2.0.0 tag](https://github.com/jadense-ai/jadense-in-zotero/tree/v2.0.0).

## Install or update

1. Open **Tools → Plugins** in Zotero Desktop. Choose **Install Plugin From File** from the gear menu.
2. Select the XPI. Confirm the installation and restart Zotero if asked.
3. Open **Tools → Jadense** or a PDF in your library. Open the workbench and choose **Help → Interactive tutorial**.
4. In **Settings → General**, check your interface, AI response and translation languages. Only a change to the interface requires restarting Zotero.

You can start with a text PDF and Reading mode. No browser extension, account, model key or Python installation is required for that step. Online translation and AI features have [separate service requirements](usage-guide.en.md).

## Optional engines

| Task | What to install |
| --- | --- |
| Read selectable text, use chat or translate selections | XPI only. Configure the service you choose. |
| Recognize scans locally | [Local OCR](local-ocr.en.md) |
| Produce a typeset, translated PDF | [PDF layout engine](pdf-engine.en.md) and a translation service |
| Use an offline Windows x64 bundle | Open **Settings → External dependencies**, choose the corresponding engine and import each inner ZIP without unpacking it. Wait for each check to finish. |

A local engine handles recognition or layout. Requests to a remote translation or AI service still require a connection.

## Verify a downloaded artifact

Download the checksum list from the same release. Run the command for your platform from the download folder, substituting the actual filename. Compare the complete result with the entry for that file.

| Platform | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash -Algorithm SHA256 -LiteralPath '.\plugin.xpi'` |
| macOS | `shasum -a 256 plugin.xpi` |
| Linux | `sha256sum plugin.xpi` |

If a value differs, discard the incomplete file and download it again.

## Back up before an upgrade

Quit Zotero completely and back up its profile and library data using your normal backup process. Include the plugin's settings, history and task directories. Keep that backup private. Installing an update over the existing plugin preserves the profile. If you need an older version, read [migration notes](quick-start.en.md#backup) first.
