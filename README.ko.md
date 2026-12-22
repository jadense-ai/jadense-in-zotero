<p align="center">
  <img src="docs/images/jadense-logo.svg" width="128" height="118" alt="Jadense in Zotero Logo">
</p>
<h1 align="center">Jadense in Zotero</h1>
<p align="center">Zotero에서 PDF를 번역하고 AI 답변의 근거를 원문에서 확인하며 새 논문을 찾아보세요.</p>
<p align="center">
  <a href="https://www.zotero.org/download/"><img src="https://img.shields.io/badge/Zotero-8%20%7C%209%20%7C%2010%20%7C%2011-bb2222" alt="Zotero 8 / 9 / 10 / 11"></a>
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/latest"><img src="https://img.shields.io/github/v/release/jadense-ai/jadense-in-zotero" alt="GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-16a36a" alt="Apache License 2.0"></a>
  <a href="docs/usage-guide.en.md#byok-provider"><img src="https://img.shields.io/badge/BYOK-supported-16a36a" alt="BYOK supported"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong>
</p>

<p align="center">
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0.xpi"><strong>v2.1.0 플러그인 다운로드 (.xpi)</strong></a> ·
  <a href="https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/jadense-in-zotero-v2.1.0-windows-x64-offline.zip">Windows x64 오프라인 패키지 (.zip)</a> ·
  <a href="docs/quick-start.ko.md">빠른 시작</a> ·
  <a href="docs/media/zotero-tour.en.mp4">36초 소개 영상(영어)</a>
</p>

> **v2.0.0부터 한국어 화면을 지원합니다.** 설정 → 일반에서 표시 언어를 한국어로 바꾸고 Zotero를 다시 시작하세요. 화면은 한국어로 두고 AI 답변은 영어로 받으면서 논문은 일본어로 번역할 수 있습니다.

Jadense in Zotero는 **데스크톱용 Zotero 8–11**에서 사용하는 오픈 소스 플러그인입니다. PDF를 읽다가 원문과 번역을 나란히 비교하고, 그림에 관해 질문하거나 참고문헌을 확인할 수 있습니다. 가입 없이 예시 논문으로 튜토리얼을 시작하거나 내 컴퓨터에서 문서를 읽을 수 있습니다.

[설치와 업데이트](#install) · [첫 논문 읽기](#first-paper) · [언어 설정](#languages) · [AI 연결](#byok) · [데이터 처리](#privacy) · [최근 버전](#recent-releases) · [자주 묻는 질문](#help)

<a id="install"></a>

## 설치와 업데이트

1. Windows, macOS, Linux에서는 위의 `jadense-in-zotero-v2.1.0.xpi`를 내려받습니다. XPI 파일은 압축을 풀지 않고 그대로 사용합니다.
2. Zotero의 도구 → 플러그인에서 톱니바퀴 메뉴를 열고 파일로 플러그인을 설치하는 항목을 선택합니다. 내려받은 XPI를 지정한 뒤 Zotero를 다시 시작합니다.
3. 도구 → Jadense에서 작업 공간을 엽니다. 도움말에서 예시 논문을 사용하는 대화형 튜토리얼을 실행할 수 있습니다.

v2.1.0은 데스크톱용 Zotero 8.0–11.\*을 지원합니다. 배포된 v2.1.0은 Zotero 8.0–11.x에서 사용할 수 있습니다. 웹 라이브러리와 모바일 앱에서는 사용할 수 없습니다. 브라우저 확장 프로그램을 추가하거나 Python을 직접 설치할 필요가 없습니다.

### Windows x64 오프라인 패키지

약 6 GiB의 여유 공간을 확보하고 바깥쪽 ZIP만 풉니다. 위 절차에 따라 안에 있는 XPI를 설치합니다. 설정의 외부 의존성 항목에서 필요한 엔진 ZIP을 압축된 상태로 각각 가져옵니다. PDF의 원래 배치를 유지하려면 PDF 엔진을, 스캔한 페이지에서 글자를 읽으려면 OCR 엔진을 선택합니다.

[설치 안내(영어)](docs/installation.en.md) · [PDF 엔진(영어)](docs/pdf-engine.en.md) · [로컬 OCR(영어)](docs/local-ocr.en.md) · [배포 파일 SHA-256](https://github.com/jadense-ai/jadense-in-zotero/releases/download/v2.1.0/DISTRIBUTION-SHA256SUMS)

### 이전 버전에서 업데이트하기

Zotero를 완전히 종료한 뒤 프로필과 라이브러리를 백업합니다. 기존 플러그인 ID가 `jadense-in-zotero@jadense.cn`이면 같은 프로필에 새 XPI를 설치합니다. 기존 설정, 기록, API 키와 로컬 엔진은 유지됩니다. 초기 버전인 `jadense-in-zotero@jadense.com`을 사용 중이라면 기존 플러그인을 먼저 비활성화하세요. 프로필 폴더는 그대로 두세요.

<a id="first-paper"></a>

## 첫 논문 읽기

텍스트를 선택할 수 있는 PDF를 엽니다. 설정 → 기능 설정 → 선택 영역 번역에서 번역 서비스를 고른 다음 문장을 하나 선택해 번역해 보세요. 키 없이 사용할 수 있는 서비스는 Bing, Google, Microsoft Edge, Google GTX, MyMemory, 로컬 LibreTranslate입니다. LibreTranslate는 컴퓨터에서 서비스를 먼저 실행해야 합니다.

| 하려는 일 | 사용 방법 | 필요한 항목 |
| --- | --- | --- |
| 짧은 구절 번역 | 본문을 선택해 번역을 열고 수식이나 용어를 확인합니다. | 번역 서비스 또는 AI 모델 |
| 논문 구조 파악 | Zotero의 PDF 개요에서 제목을 번역하고 원문과 번갈아 봅니다. | 선택 영역 번역과 같은 서비스 |
| 글자 크기를 바꿔 가며 읽기 | 읽기 모드에서 왼쪽 원문과 오른쪽의 한 단으로 정리된 본문을 함께 봅니다. | 읽기는 로컬에서 가능하며 번역 시 별도의 서비스를 선택합니다. |
| 도표와 번역문 비교 | 대조 번역에서 스크롤을 동기화하고 번역본이나 원문 대조 PDF를 별도 파일로 내보냅니다. | PDF 엔진과 번역 서비스 또는 AI 모델 |
| 스캔 문서 읽기 | 페이지 이미지에서 텍스트를 인식합니다. | 로컬 OCR 또는 클라우드 OCR |

![선택 영역 번역, 새 논문 검색, 그림 캡처와 논문 분류를 보여 주는 영어 화면](docs/images/readme-showcase-collage.en.png)

<a id="languages"></a>

## 화면, AI 응답, 번역 언어 설정

설정 → 일반에서 아래 세 가지 항목을 따로 지정할 수 있습니다.

- **표시 언어**는 기본적으로 Zotero를 따릅니다. 한국어, 영어, 중국어 간체, 중국어 번체, 일본어 중 하나로 고정할 수도 있습니다. 표시 언어를 변경한 뒤에는 Zotero를 다시 시작합니다.
- **AI 응답 언어**는 화면이나 질문의 언어를 따르거나 특정 언어로 고정할 수 있습니다. 질문 언어를 따르도록 설정해도 논문 분석이나 정기 리뷰처럼 질문이 없는 작업에서는 표시 언어를 사용합니다.
- **기본 번역 언어**는 Zotero를 따르거나 원하는 언어로 지정합니다. 논문별로 저장한 번역 방향이 우선합니다. 이미 저장한 답변과 노트, 번역문은 그대로 유지됩니다.

같은 화면에서 테마와 글자 크기를 바꿀 수 있습니다. 선택 영역 번역은 `Ctrl+Alt+T`, 화면 일부 캡처는 `Ctrl+Alt+S`로 실행합니다. macOS에서는 Ctrl 대신 ⌘를 사용합니다. 설정에서 단축키를 변경할 수 있습니다.

<a id="byok"></a>

## AI 연결하기

1. 설정 → BYOK에서 OpenAI, Anthropic, Google Gemini, DeepSeek 중 하나를 선택하거나 호환 API 주소를 직접 입력합니다. 새 연결의 키 입력란은 비어 있습니다. 요청을 보낼 주소를 확인한 뒤 해당 서비스의 API 키를 입력하고 저장합니다.
2. 공급자가 지정한 모델 ID를 추가하고 연결을 테스트합니다. 테스트 요청에도 요금이 부과될 수 있습니다.
3. 기능 설정에서 대화용 모델과 번역용 모델을 선택합니다. 그림에 관해 질문하려면 이미지 입력을 지원하는 대화 모델이 필요합니다. 논문 분석은 기본적으로 대화 모델을 사용합니다.

브라우저에서 ChatGPT 구독이나 Jadense 계정을 인증해 연결할 수도 있습니다. 요금과 이용 조건은 선택한 서비스에 따라 다릅니다. [연결 안내(영어)](docs/usage-guide.en.md#byok-provider)

## 답변의 근거 확인과 관련 논문 찾기

- **논문에 질문하기**에서 근거 표시를 켠 뒤 “효과가 가장 컸던 조건은 무엇인가요?”라고 질문해 보세요. 인용 번호에 마우스를 올리면 원문이 나타나고, 클릭하면 해당 PDF 위치로 이동합니다. 다른 Zotero 항목이나 PDF, DOCX, Markdown 파일을 함께 참고할 수 있습니다.
- **그림과 수식**은 영역을 지정해 캡처하고 질문할 수 있습니다. Zotero 10.0.1 이상에서는 자동으로 감지된 그림을 바로 선택할 수도 있습니다.
- **논문 분석**에서 요약과 노트를 읽고 Zotero 하이라이트를 통해 원문을 확인합니다. 직접 작성한 주석은 유지됩니다. 중단된 분석은 기록에서 이어서 진행할 수 있습니다.
- **참고문헌과 라이브러리 정리**에서는 추출한 서지 정보를 Zotero 및 Crossref 자료와 대조합니다. DOI와 저자, 중복 여부를 검토한 뒤 가져오세요. 분류할 컬렉션과 메타데이터 변경 사항도 적용 전에 미리 볼 수 있습니다.
- **새 논문 검색**에서는 arXiv, PubMed, OpenAlex 등 13개 학술 정보원에서 관심 주제를 검색합니다. 먼저 논문 36편으로 구성된 오프라인 데모를 실행해 보세요. 매일 자동 검색을 실행하려면 Zotero를 켜 두어야 합니다.
- **인용 관계 탐색**은 그래프, 시간순 보기, 목록을 지원합니다. OpenAlex 조회를 허용하기 전에 어떤 정보가 전송되는지 확인하세요.

<a id="privacy"></a>

## 데이터 저장과 전송

기본적으로 대화 기록, 노트, 번역문, 설정은 로컬 Zotero 프로필에 저장됩니다. 인증 정보는 Zotero 로그인 관리자가 보관합니다. 문제를 신고할 때 프로필 폴더나 미공개 논문을 첨부하지 마세요.

온라인 번역은 선택한 서비스로 텍스트를 보냅니다. AI 기능은 질문에 필요한 구절이나 이미지를 전송하고, 클라우드 OCR은 확인을 받은 뒤 페이지 이미지나 PDF를 전송합니다. 오프라인 패키지를 설치해도 외부 서비스를 사용하려면 인터넷 연결이 필요합니다. 익명 제품 개선 프로그램은 기본적으로 꺼져 있습니다.

**WebDAV 동기화(시험 제공)**도 기본적으로 꺼져 있습니다. 같은 Zotero 개인 계정과 비공개 HTTPS 폴더를 사용하면 다른 컴퓨터에서 완료된 대화를 이어 갈 수 있습니다. 이전 대화와 사용자 지정 명령은 따로 선택합니다. 폴더 읽기 권한이 있는 사람은 대화 본문을 볼 수 있습니다. 첨부 PDF, 이미지, 모델 설정과 인증 정보는 동기화하지 않습니다.

[개인정보 안내(영어)](docs/privacy.en.md) · [WebDAV 설정(영어)](docs/usage-guide.en.md#webdav-sync)

<a id="recent-releases"></a>

## 최근 버전

<!-- release-summary:start -->
- [v2.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.1.0) — Zotero 11을 지원합니다. 승인한 로컬 MCP 클라이언트에서 문헌을 검색하고 PDF 인용문을 페이지별로 확인할 수 있습니다.
- [v2.0.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v2.0.0) — 한국어, 일본어, 중국어 번체 화면을 추가했습니다. 세 가지 언어 설정을 분리하고 모델 공급자 네 곳의 연결 설정을 제공합니다.
- [v1.2.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.2.0) — WebDAV를 통해 완료된 대화와 사용자 지정 명령을 동기화할 수 있습니다.
- [v1.1.1](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.1) — 전체 기록을 보존하면서 긴 대화에서 보낼 내용을 로컬로 정리합니다. 중단된 논문 분석을 이어 가는 기능도 개선했습니다.
- [v1.1.0](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v1.1.0) — 선택적으로 참여하는 제품 개선 프로그램을 추가하고 논문 분석에서 지원하는 출력 형식을 늘렸습니다.

[전체 변경 기록](CHANGELOG.md)
<!-- release-summary:end -->

<a id="help"></a>

## 자주 묻는 질문과 지원

**설치 직후 번역이 되지 않으면 어떻게 하나요?** 기본 AI 번역에는 모델 설정이 필요합니다. 키 없이 시작하려면 기능 설정에서 번역 서비스를 선택합니다. 선택 영역과 문서 전체의 번역 서비스는 따로 설정합니다.

**AI 답변과 번역문을 그대로 인용해도 되나요?** 수치, 수식, 결론은 해당 페이지의 원문과 대조하세요. 스캔 이미지나 복잡한 단 구성 때문에 글자가 잘못 추출될 수 있습니다.

[자주 묻는 질문(영어)](docs/faq.en.md) · [버그 및 번역 문제 신고](https://github.com/jadense-ai/jadense-in-zotero/issues/new/choose) · [개발 참여](CONTRIBUTING.en.md) · [보안 문제 비공개 신고](SECURITY.en.md) · [자율 후원](support/README.md)

문제를 신고할 때는 운영체제, Zotero와 플러그인 버전, 언어 설정, 재현 절차를 알려 주세요. API 키와 개인 정보, 미공개 자료는 제외해 주세요.

## 라이선스

프로젝트에서 직접 작성한 클라이언트 코드와 문서는 [Apache-2.0](LICENSE)으로 배포합니다. `content/pdf-translation/`의 Python 레이아웃 처리 어댑터에는 AGPL-3.0-or-later가 적용됩니다. 외부 라이브러리, 모델과 이미지의 라이선스는 [제3자 고지](THIRD_PARTY_NOTICES.md)를 참고하세요.
