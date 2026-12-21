# Your first paper

[README](../README.md) · [Install](installation.en.md) · [Full guide](usage-guide.en.md) · [Privacy](privacy.en.md) · [简体中文](quick-start.md) · [繁體中文](quick-start.zh-TW.md) · [日本語](quick-start.ja.md) · [한국어](quick-start.ko.md)

Start with a PDF you can select text in. For a paper you cannot share, use the offline tutorial or local Reading mode before choosing any network service.

## Choose your languages

Open **Settings → General**. Choose each language separately.

| Setting | How it works |
| --- | --- |
| Display language | Follow Zotero or choose English, 简体中文, 繁體中文, 日本語 or 한국어. Restart Zotero once. Other interface languages fall back to English. |
| AI response language | Match the interface, follow your question, or choose a specific language. Analysis and scheduled reviews have no question, so the question option uses the interface language for them. |
| Default translation language | Follow the Zotero language when supported, or choose a target. A language pair saved for a paper takes priority, including its sibling PDF attachments. |

For example, choose an English interface, Korean AI responses and Traditional Chinese translations. You can still read one paper in Japanese by changing the target in the reader. Existing answers and annotations keep their original text.

![Three language preferences in the English workbench](images/languages.en.png)

## Try a translation

1. Open **Settings → Feature settings → Selection translation**. Select **Translation service** and choose an available service. For AI translation, configure a [model](usage-guide.en.md#byok-model) instead.
2. Highlight one sentence in the PDF and choose the translation action. Use automatic source detection if you switch between languages often.
3. For a whole paper, set the document translation service separately. Open Reading mode for a reflowed translation, or prepare the [layout engine](pdf-engine.en.md) for a parallel PDF.

## Tour a sample study

[Watch the 36-second silent walkthrough](media/zotero-tour.en.mp4) · [English captions](media/zotero-tour.en.vtt)

The interactive tutorial uses a synthetic paper about street trees and surface temperature. Open it from Help to follow along without sending a paper to a service.

| Time | What happens |
| --- | --- |
| 0:00 | Reading mode presents the two-column paper as one adjustable column. |
| 0:06 | A selected sentence is translated. AI mode also explains evapotranspiration. |
| 0:12 | The parallel PDF preserves the chart and formula beside the original. |
| 0:18 | A question about the peak cooling effect leads to a citation on page 4. |
| 0:24 | The figure shows a gap of 4.2 °C at 13:00. The explanation relates it to the sampling method. |
| 0:30 | Paper analysis links its findings to passages that you can check in Zotero. |

![An answer with a link back to the sample study](images/paper-chat.en.png)

<a id="backup"></a>
## Upgrades and local data

The plugin keeps shared settings in `jadense-settings.sqlite` in your Zotero profile. Credentials are managed separately through Zotero. A previous build may read older preferences left from before migration. Keep the database and a private backup if you plan to return to a newer build. Close Zotero before copying files.

If an analysis stops, resume it from analysis history. A saved job keeps the language chosen when it started. Start a new analysis to generate a different language.
