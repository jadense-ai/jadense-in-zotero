# Set up local OCR

[Installation](installation.en.md) · [Privacy](privacy.en.md) · [PDF layout](pdf-engine.en.md) · [中文](local-ocr.md)

Try selecting a line of text in the PDF first. If it works, ordinary reading, chat and translation usually need no OCR. For scanned papers, local OCR can supply text for analysis and reference extraction. The optional formula enhancement for selected text has a separate model. The PDF layout engine handles typesetting.

## Set up from Zotero

1. Open **Settings → External dependencies** and find OCR. Choose local OCR and check the storage location. Leave several gigabytes free.
2. Choose a reachable model source. Hugging Face, HF Mirror and ModelScope are options for model files. Python packages still come from the sources in the [lockfile](../content/ocr/uv.lock).
3. Enable local OCR. The installer prepares Python, dependencies and models, then runs a sample locally. Wait for the readiness check to finish. If a download stops, check the failing source in the log and retry. Completed files can be reused.
4. Enable OCR for the intended feature. Try a one-page sample before starting a large batch. Formula recognition can download CodeFormulaV2 on first use.

Recognition runs on the computer. An AI or translation service can still receive the resulting text when you use it. Cloud OCR sends PDFs or page images to the selected provider after confirmation. Check [data use](privacy.en.md) before processing sensitive documents.

## Windows x64 offline bundle

Download the matching Windows x64 bundle from [Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/latest). Extract the outer ZIP, install its XPI and restart Zotero. In local OCR settings, import the **jadense-ocr-engine-*.zip** archive without extracting it. Wait for verification. The full-page models are included. Formula enhancement may still need a download.

## Online setup by platform

| Platform | Requirements |
| --- | --- |
| Windows x64 | Windows PowerShell and permission to run the installer in your profile. Consult your administrator if execution is blocked. |
| macOS | The installer selects Intel or Apple Silicon tools for the active architecture. A compatible Python package must be available for the OS and architecture. Use a native session on Apple Silicon. |
| Linux | The installer targets glibc on x86_64 and aarch64. Verify the availability of sh, curl, tar, shasum, awk and cut. |

The installer uses CPython 3.12 and the pinned environment. It can reuse uv 0.9.3 or later. If needed, it downloads a dedicated uv binary and checks its digest. It needs network access for the runtime, package index and models. No GPU is required.

## Run the installer manually

The local log path in OCR settings identifies the runtime directory. The default is `jadense-ocr/v1` under the current Zotero **profile**. The library data directory is separate. For a custom location, use the directory shown in settings.

Wait for installation to stop, then exit Zotero. If files are missing, copy `install.ps1`, `install.sh`, `server.py`, `pyproject.toml` and `uv.lock` from [content/ocr](../content/ocr) **at the same tag or commit as the plugin**. Keep your normal user account. Replace the sample path below. Stop if any command fails.

### Windows PowerShell

```powershell
$runtime = 'C:\path\to\jadense-ocr\v1'
powershell.exe -NoProfile -File "$runtime\install.ps1" -RuntimeDirectory $runtime
if ($LASTEXITCODE -ne 0) { throw 'Setup failed' }
& "$runtime\.venv\Scripts\python.exe" "$runtime\server.py" --prepare-models $runtime
if ($LASTEXITCODE -ne 0) { throw 'Model setup failed' }
& "$runtime\.venv\Scripts\python.exe" "$runtime\server.py" --check-models $runtime
```

### macOS or Linux

```sh
runtime="/path/to/jadense-ocr/v1"
sh "$runtime/install.sh" "$runtime" &&
  "$runtime/.venv/bin/python" "$runtime/server.py" --prepare-models "$runtime" &&
  "$runtime/.venv/bin/python" "$runtime/server.py" --check-models "$runtime"
```

To override the model source for this terminal session, set `JADENSE_OCR_MODEL_SOURCE` to `default`, `hf-mirror` or `modelscope` before preparing the models. Restart Zotero and run the readiness check in settings.

## Troubleshooting

- **Download does not start.** Check whether the failing URL belongs to GitHub, the Python package index or a model host. A model mirror only affects the model download. Restart Zotero after changing proxy settings.
- **Missing package or library.** Check OS architecture, permissions, CPython 3.12 and the lockfile version. Use the repair action in settings. Copying an environment from another computer can leave absolute paths or incompatible binaries.
- **Empty or poor recognition.** Check the scan orientation and resolution and try a smaller sample. An OCR result can misread a formula or a citation. Compare it with the source page.
- **Still stuck.** Report the system, architecture, versions, failed stage and sanitized error code in a [public issue](https://github.com/jadense-ai/jadense-in-zotero/issues/new/choose). Keep your log, profile and documents private.
