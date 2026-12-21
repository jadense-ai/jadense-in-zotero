# 在 Zotero 裡開始使用 Jadense

[简体中文](quick-start.md) · [English](quick-start.en.md) · [日本語](quick-start.ja.md) · [한국어](quick-start.ko.md)

[Jadense in Zotero v2.0.0](../README.zh-CN.md) 支援繁體中文介面，您可以分別指定顯示語言、AI 回覆語言與預設翻譯目標語言。

## 安裝與設定

1. 從 [GitHub Releases](https://github.com/jadense-ai/jadense-in-zotero/releases/latest) 下載適用版本的 `.xpi` 檔案。在電腦版 Zotero 的「工具」選單開啟外掛管理員，從齒輪選單選擇從檔案安裝，然後重新啟動 Zotero。
2. 從「工具 → Jadense」開啟工作臺。第一次使用時，可先在「幫助」試用內建的範例論文，無須提供帳號或金鑰。
3. 在「設定 → 常規」分別調整下列選項。

| 選項 | 使用方式 |
| --- | --- |
| 顯示語言 | 預設跟隨 Zotero。要固定使用繁體中文，請選取「繁體中文」並重新啟動 Zotero。 |
| AI 輸出語言 | 可跟隨介面、跟隨提問或指定語言。選擇跟隨提問時，沒有問題文字的文獻分析與定期評論會使用介面語言。 |
| 預設翻譯目標語言 | 可跟隨 Zotero 或指定語言。若曾在閱讀器中為這篇論文選擇翻譯方向，會優先沿用該設定。 |

先前的回答、筆記與譯文會保留原文。舉例來說，您可以使用繁體中文介面，讓 AI 用英文回答，並將某篇日文論文翻譯成韓文。

## 閱讀第一篇論文

在「設定 → 功能配置 → 選文翻譯」選擇翻譯服務。開啟能選取文字的 PDF，選取一個句子並啟動翻譯。若想向 AI 提問，請在 BYOK 設定新增提供商，核對網址後再輸入自己的 API 金鑰。新增模型並在功能設定中指定對話模型。開啟論文後，試著詢問研究方法，並回到原文核對證據。

一般文字 PDF 不需要 OCR。掃描檔可使用本機 OCR。雲端 OCR 會上傳文件或頁面影像，線上翻譯和 AI 也會將所需內容傳送至所選服務。處理機密資料前，請先確認服務商的資料保存規範。

[英文操作示範](media/zotero-tour.en.mp4) · [完整指南（简体中文）](usage-guide.md) · [隱私說明（简体中文）](privacy.md) · [回報問題](https://github.com/jadense-ai/jadense-in-zotero/issues/new/choose)
