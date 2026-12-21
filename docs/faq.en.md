# Frequently asked questions

[Installation](installation.en.md) · [Using the plugin](usage-guide.en.md) · [中文](faq.md)

## Why is my interface still in another language?

Restart Zotero after saving the display language. Closing only the workbench preserves the current session language. **Follow Zotero** reads Zotero's locale, which can differ from your operating system. If you see only two choices, update the plugin to v2.0.0 or later.

## Why did the translation target stay the same?

A paper can have its own language pair. Check the source and target in its reader first. The global target applies to papers without a saved pair. The AI response preference controls generated answers, analyses and reviews. It does not set translation direction.

## Why is one answer in a different language?

Quoted text and titles can retain the source language. An explicit request in the question can override the default. With **Follow the question**, tasks without a user question fall back to the interface language. Existing jobs preserve the language used when they began. The model may occasionally ignore instructions.

## Can I use the plugin without a Jadense account?

Yes. You can read text PDFs, try the offline examples, configure a translation service or connect your own model provider. A keyless online translator still receives text. Check the [data flows](privacy.en.md) before trying it on confidential material.

## Why does a model request fail?

| Symptom | What to check |
| --- | --- |
| 401 | Check the selected provider and key, or sign in again for account-based access. |
| 403 | Check the model permissions and any regional or organizational restrictions. |
| 404 | Check the model ID, protocol and final request URL for duplicated path segments. |
| 429 | Wait for the indicated retry time. Lower request frequency or concurrency if the limit persists. |
| A figure has no answer | Choose a chat model with image input and try a small capture. |
| Setup works but one feature fails | Inspect the model assigned to that feature. Discovery can have a separate model. |

## Why is a PDF missing text or pages?

Try selecting text in the original. Scans and broken text layers can require [OCR](local-ocr.en.md). The [layout engine](pdf-engine.en.md) arranges translated text. It does not recognize scans. Keep the original and compare it with the output.

## How do I report a problem?

Search [existing issues](https://github.com/jadense-ai/jadense-in-zotero/issues). Include your operating system, processor architecture, Zotero and plugin versions, language choices and reproducible steps with synthetic material. Remove credentials, paths, private content and identifiers. Use [private reporting](../SECURITY.en.md) for vulnerabilities.
