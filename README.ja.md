<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">Zotero で PDF を翻訳し、AI の回答を原文と照らし合わせ、関連する新着論文をチェックできます。</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010%20%7C%2011-bb2222" alt="Zotero 8 / 9 / 10 / 11"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.en.md#byok-provider"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi"><strong>v2.1.0 をダウンロード（.xpi）</strong></a> ·
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip">Windows x64 オフライン版（.zip）</a> ·
  <a href="docs/quick-start.ja.md">クイックスタート</a> ·
  <a href="docs/media/zotero-tour.en.mp4">36 秒の紹介動画（英語）</a>
</p>

> **v2.0.0 から日本語で使えます。** 「設定 → 一般」で表示言語を「日本語」に変更し、Zotero を再起動してください。画面は日本語のまま、AI の回答は英語、論文の翻訳先は韓国語という組み合わせも可能です。

Jadense in Zotero は、デスクトップ版 **Zotero 8〜11** 向けのオープンソースプラグインです。PDF を開いたまま、原文と訳文の比較、図表に関する質問、参考文献の確認ができます。アカウント登録なしでチュートリアルやローカルでの閲覧を試せます。

[インストール](#install) · [最初の論文](#first-paper) · [言語の設定](#languages) · [AI の接続](#byok) · [データの扱い](#privacy) · [更新履歴](#recent-releases) · [よくある質問](#help)

<a id="install"></a>

## インストールと更新

1. Windows、macOS、Linux では、ページ上部から `jadense-in-zotero-v2.1.0.xpi` をダウンロードします。ファイルは圧縮されたまま使います。
2. Zotero の「ツール → プラグイン」を開き、歯車メニューでファイルからのインストールを選びます。ダウンロードした `.xpi` を指定し、Zotero を再起動します。
3. 「ツール → Jadense」からワークベンチを開きます。「ヘルプ」のチュートリアルではサンプル論文を使って操作を試せます。

v2.1.0 はデスクトップ版 Zotero 8.0〜11.\* に対応しています。Web ライブラリとモバイル版では使えません。ブラウザー拡張や Python の手動インストールは不要です。

### Windows x64 でオフライン版を使う場合

約 6 GiB の空き容量を用意し、外側の ZIP だけを展開します。同梱の XPI を上の手順でインストールします。「設定」の外部依存関係から、必要なエンジンの ZIP を圧縮したまま個別に読み込みます。PDF のレイアウトを保つには PDF エンジン、スキャン画像を読み取るには OCR エンジンを使います。

[インストールガイド（英語）](docs/installation.en.md) · [PDF エンジン（英語）](docs/pdf-engine.en.md) · [ローカル OCR（英語）](docs/local-ocr.en.md) · [配布ファイルの SHA-256](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/DISTRIBUTION-SHA256SUMS)

### 旧バージョンからの更新

Zotero を終了してプロファイルとライブラリをバックアップします。現在のプラグイン ID が `jadense-in-zotero@jadense.cn` なら、同じプロファイルに新しい XPI をインストールできます。設定、履歴、鍵、導入済みのエンジンは引き継がれます。初期の `jadense-in-zotero@jadense.com` をお使いの場合は、先に旧プラグインを無効にしてください。プロファイルはそのまま残します。

<a id="first-paper"></a>

## 最初の論文を読む

文字を選択できる PDF を開きます。「設定 → 機能設定 → 選択範囲の翻訳」で翻訳サービスを選び、本文の 1 文を選択して翻訳を実行します。API キーなしで使える選択肢は Bing、Google、Microsoft Edge、Google GTX、MyMemory、ローカルの LibreTranslate です。LibreTranslate を使うには、ローカルでサービスを起動しておきます。

| 目的 | 操作 | 必要なもの |
| --- | --- | --- |
| 数行だけ訳す | 本文を選択して翻訳を開く。数式や用語も確認できます | 翻訳サービスまたは AI モデル |
| 章立てを把握する | Zotero の PDF アウトラインで見出しを翻訳し、原文と切り替える | 選択範囲の翻訳と同じ接続 |
| 読みやすい文字サイズで通読する | リーディングモードで左に原文、右に折り返し表示した本文を並べる | 閲覧はローカルで可能。翻訳には別途サービスを選択 |
| 図表や数式と訳文を見比べる | 対訳表示でスクロールを同期し、翻訳版や対訳 PDF を別ファイルに書き出す | PDF エンジンと翻訳サービスまたは AI モデル |
| スキャンした資料を読む | OCR でページの文字を認識する | ローカル OCR またはクラウド OCR |

![選択範囲の翻訳、新着論文の検索、図表の読み取り、論文の分類（英語画面）](docs/images/readme-showcase-collage.en.png)

<a id="languages"></a>

## 表示、回答、翻訳の言語を選ぶ

「設定 → 一般」で次の 3 項目を個別に設定できます。

- **表示言語**は初期設定で Zotero に従います。日本語、英語、簡体字中国語、繁体字中国語、韓国語からも選べます。変更後に Zotero を再起動します。
- **AI の回答言語**は表示言語、質問の言語、指定した言語から選べます。質問に合わせる設定でも、論文分析や定期レビューでは表示言語が使われます。
- **既定の翻訳先言語**は Zotero に合わせるか、言語を指定します。論文ごとに保存した翻訳方向が優先されます。保存済みの回答、訳文、ノートは変わりません。

テーマと文字サイズも変更できます。選択範囲の翻訳は `Ctrl+Alt+T`、範囲のキャプチャーは `Ctrl+Alt+S` です。macOS では Ctrl の代わりに ⌘ を使います。ショートカットは設定で変更できます。

<a id="byok"></a>

## AI を接続する

1. 「設定 → BYOK」で OpenAI、Anthropic、Google Gemini、DeepSeek のいずれかのプリセットを選ぶか、互換 API の接続先を指定します。新しい接続のキー欄は空です。送信先 URL を確認してから API キーを入力し、保存します。
2. プロバイダーが指定するモデル ID を追加し、接続をテストします。テストでもリクエストが送信され、料金が発生する場合があります。
3. 機能設定でチャット用と翻訳用のモデルを選びます。図表には画像入力に対応したチャットモデルが必要です。論文分析には初期設定でチャットモデルが使われます。

ChatGPT サブスクリプションや Jadense アカウントをブラウザーで認証して利用する方法もあります。料金と利用条件は選択したサービスによって異なります。[接続ガイド（英語）](docs/usage-guide.en.md#byok-provider)

## 回答の根拠を確認し、関連論文を探す

- **論文への質問**では、根拠の表示を有効にし、「最大の効果が見られたのはどの条件ですか」と尋ねてみてください。回答の引用番号にポインターを合わせると該当箇所を確認でき、クリックすると PDF に移動します。別の論文や PDF、DOCX、Markdown ファイルも参照できます。
- **図表の読み取り**では、グラフや数式を範囲指定して質問します。Zotero 10.0.1 以降では自動検出された図も選べます。
- **論文分析**では要約とノートを確認し、Zotero のハイライトから原文に戻れます。手動で付けた注釈は残ります。中断した分析は履歴から再開できます。
- **参考文献とライブラリの整理**では、抽出した書誌情報を Zotero や Crossref と照合します。DOI、著者名、重複候補を確認してから取り込みます。分類先やメタデータの変更も適用前に確認できます。
- **新着論文の検索**では arXiv、PubMed、OpenAlex など 13 の学術情報源を対象に検索を実行できます。まず 36 件の論文を使ったオフラインデモを試せます。毎日の自動検索には Zotero の起動が必要です。
- **引用関係の探索**では、グラフ、時系列、一覧を切り替えられます。OpenAlex に問い合わせる前に送信内容を確認してください。

<a id="privacy"></a>

## データの保存先と外部送信

履歴、ノート、翻訳、設定は通常、ローカルの Zotero プロファイルに保存されます。認証情報は Zotero のログインマネージャーで管理されます。プロファイルや未公開の論文を問題報告に添付しないでください。

オンライン翻訳では選択したサービスに文章を送ります。AI は質問に必要な抜粋や画像を、クラウド OCR は確認後にページ画像や PDF を送信します。オフライン版でも外部サービスへの接続には通信が発生します。匿名の製品改善プログラムは初期設定で無効です。

**WebDAV 同期（試験提供）**も初期設定で無効です。同じ Zotero 個人アカウントと非公開の HTTPS フォルダーを使うと、完了した会話を別の PC で続けられます。過去の会話とカスタムコマンドは個別に選択します。フォルダーの読み取り権限を持つ人は本文を閲覧できます。添付 PDF、画像、モデル設定、認証情報は同期対象外です。

[プライバシー（英語）](docs/privacy.en.md) · [WebDAV の設定（英語）](docs/usage-guide.en.md#webdav-sync)

<a id="recent-releases"></a>

## 最近のリリース

<!-- release-summary:start -->
- [v2.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) — Zotero 11 に対応。許可したローカル MCP クライアントから文献を検索し、PDF の引用をページ単位で確認できます。
- [v2.0.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.0.0) — 日本語、韓国語、繁体字中国語の画面を追加。3 種類の言語設定を分け、4 社の接続プリセットを用意しました。
- [v1.2.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.2.0) — WebDAV で完了した会話とカスタムコマンドを同期できるようになりました。
- [v1.1.1](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.1) — 長い会話の履歴を保持したまま、送信する内容をローカルで整理します。論文分析の再開も改善しました。
- [v1.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.0) — 任意参加の製品改善プログラムを追加し、論文分析で扱える出力形式を増やしました。

[すべての変更履歴](CHANGELOG.md)
<!-- release-summary:end -->

<a id="help"></a>

## よくある質問とサポート

**インストール直後に翻訳できない場合は？** 初期設定の AI 翻訳にはモデルが必要です。API キーなしで試すには機能設定で翻訳サービスを選択します。選択範囲と文書全体の翻訳は別々に設定します。

**回答や訳文はそのまま引用できますか？** 数値、式、結論は該当ページの原文と照らし合わせてください。スキャン画像や複雑な段組みでは文字が正しく抽出されないことがあります。

[FAQ（英語）](docs/faq.en.md) · [不具合や翻訳の問題を報告](https://github.com/jadense-ai/jadense-in-zotero/issues/new/choose) · [開発への参加](CONTRIBUTING.en.md) · [脆弱性の非公開報告](SECURITY.en.md) · [任意の寄付](support/README.md)

報告には OS、Zotero とプラグインのバージョン、言語設定、再現手順を記載してください。API キー、個人情報、未公開の資料は除いてください。

## ライセンス

本プロジェクト独自のクライアントコードと文書は [Apache-2.0](LICENSE) で公開しています。`content/pdf-translation/` の Python レイアウト処理アダプターには AGPL-3.0-or-later が適用されます。外部ライブラリ、モデル、画像などのライセンスは[第三者の権利表示](THIRD_PARTY_NOTICES.md)をご覧ください。
