# PDF 版面解析与翻译引擎安装指南

[返回 README](../README.md) · [English](pdf-engine.en.md) · [安装指南](installation.md) · [使用对照翻译](usage-guide.md#pdf-translation-060)

版面解析引擎负责识别 PDF 布局并排版译文（使用 BabelDOC 0.6.4），与识别扫描文字的 OCR 相互独立。日常划词翻译、大纲翻译、简阅模式与 AI 问答**不需要**此引擎。使用对照翻译除准备引擎外，还需在功能配置中选定翻译服务或模型；扫描页保持原文，安装此引擎不等于启用 OCR。

## 1. 从设置自动安装

1. 打开工作台 **设置 → 外置依赖配置 → 版面解析引擎**；也可从 **设置 → 功能配置 → 对照翻译** 内的外置依赖入口跳转。
2. 点击 **准备 PDF 翻译引擎**，等待依赖、模型和字体准备完成。首次使用对照翻译也会触发准备流程。
3. 看到 **PDF 翻译引擎已就绪** 后即可使用。已有安装可点击 **检测已安装引擎**，检测本身不下载、不调用翻译服务。

Windows x64 正式版可自动下载预构建引擎包；网络不可用时按下文导入完整离线套装中的引擎 ZIP。自动下载支持中断续传并校验结果；手动导入离线包时，插件会直接解压并校验 Python、模型、字体及 PDF 渲染，通过后才替换旧引擎。

安装目录显示在设置页中，默认位于 Zotero **profile** 下的 `jadense-pdf-translation/`（也可在同一设置页自定义存储父目录）。单独导入建议预留至少 **3 GiB** 磁盘空间，供下载、解压和替换时保留旧环境。

## 2. 手动下载与离线导入（Windows x64 推荐）

自动下载较慢或受限时，前往 [v0.8.4 Release](https://github.com/jadense-ai/jadense-in-zotero/releases/tag/v0.8.4)（或工作台 **帮助 → 检查更新** 中的网盘入口）下载 `jadense-in-zotero-v0.8.4-windows-x64-offline.zip`，复制到目标电脑并**仅解压最外层 ZIP**。

1. 从解压目录安装其中的 `jadense-in-zotero-v0.8.4.xpi`，重启 Zotero。
2. 打开 **设置 → 外置依赖配置 → 版面解析引擎 → 导入离线包**，选择解压目录中的 `jadense-pdf-engine-*.zip`，**不要解压这个引擎 ZIP**。
3. 等待显示 **PDF 翻译引擎已就绪**。导入或修复会保留 `tasks/` 中已有成果与原 PDF。

完整包已包含 Python、依赖、模型和字体，无需管理员权限、预装 Python 或 uv。非 Windows x64 平台请勿使用此离线包。

插件以 `-ExecutionPolicy Bypass` 在独立 PowerShell 子进程中运行安装器，Windows 默认执行策略通常无需修改。若出现脚本或文件被拦截，请按 [离线套装环境排查](usage-guide.md#windows-x64-zip-离线安装) 查看执行策略、Windows 安全中心保护历史记录与具体拦截程序。

若报缺少 VC++ 运行库，或自定义 Zotero profile 路径极深导致 DLL 加载错误，按同一指南检查官方 x64 运行库及路径。若从极旧版本遇到 `Unexpected UTF-8 BOM`，先升级至当前版本插件后再重新导入原始引擎 ZIP。

## 3. 库内备用源：用随库安装器手动安装

库内备用源即 [content/pdf-translation/](../content/pdf-translation/) 中的安装器、锁文件与适配器源码，**不是预打包的完整 ZIP 或模型镜像**，执行时仍需联网下载第三方依赖与模型资产。

先点击 **检测已安装引擎** 让插件自动部署安装文件（尚未安装时提示缺少引擎属正常现象），再复制设置页显示的安装目录并关闭正在运行的排版任务。若内置安装文件缺失，可从同版本仓库源码复制以下文件到该目录：`pyproject.toml`、`uv.lock`、`worker.py`、`batch_adapter.py`、`progressive_pipeline.py`、`chinese_typesetting.py`、`install.ps1`、`install.sh`、`install-bundle.ps1`、`install-environment.ps1`、`install-stage.ps1`、`install-network.ps1`、`native-probe.py`、`bundles.json`。请勿跨版本混装。

<a id="windows"></a>

### Windows

将示例路径替换为设置中显示的真实目录，在 PowerShell 执行：

```powershell
$pdfRuntime = 'C:\path\to\profile\jadense-pdf-translation'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$pdfRuntime\install.ps1" $pdfRuntime
if ($LASTEXITCODE -ne 0) { throw '引擎依赖安装失败，请检查上方错误' }
@{ operation = 'prepare'; root = $pdfRuntime } | ConvertTo-Json -Compress | & "$pdfRuntime\.venv\Scripts\python.exe" -s "$pdfRuntime\worker.py"
@{ operation = 'check'; root = $pdfRuntime } | ConvertTo-Json -Compress | & "$pdfRuntime\.venv\Scripts\python.exe" -s "$pdfRuntime\worker.py"
```

### macOS / Linux

```sh
pdf_runtime='/path/to/profile/jadense-pdf-translation'
sh "$pdf_runtime/install.sh" "$pdf_runtime"
# 仅在安装成功后执行下面两步。
printf '{"operation":"prepare","root":"%s"}\n' "$pdf_runtime" | "$pdf_runtime/.venv/bin/python" -s "$pdf_runtime/worker.py"
printf '{"operation":"check","root":"%s"}\n' "$pdf_runtime" | "$pdf_runtime/.venv/bin/python" -s "$pdf_runtime/worker.py"
```

最后回到插件点击 **检测已安装引擎**。检测检查 BabelDOC 版本、资源哈希、模型加载和 PDF 渲染；历史安装记录不能代替检测通过。Windows x64 已有安装验收记录；macOS、Linux、Windows ARM64 尚未完成对应平台验收，不保证依赖可用性。

<a id="network-environment"></a>

## 网络、代理与单位环境

GitHub 首页、AI 接口与安装器下载是不同链路。Release 附件可能重定向到其他域名；旧式安装还需访问 Python、PyPI 及模型站。浏览器代理扩展不自动覆盖 PowerShell，PDF 引擎也不使用 OCR 下载源设置。受限网络优先采用上面的完整 ZIP 离线导入，不需要管理员权限或预装 Python/uv。

如需使用已获准的本机 HTTP 代理进行手动安装，先在设置中点击「检测已安装引擎」部署安装文件，再打开临时 **Windows PowerShell** 窗口，在同一窗口执行（端口和目录必须替换）：

```powershell
$pdfRuntime = 'C:\path\to\profile\jadense-pdf-translation'
$pdfProxy = 'http://127.0.0.1:7890' # 示例，替换为代理软件的实际 HTTP 端口
$env:HTTPS_PROXY = $pdfProxy
$env:HTTP_PROXY = $pdfProxy
[Net.WebRequest]::DefaultWebProxy = [Net.WebProxy]::new($pdfProxy)
& "$pdfRuntime\install.ps1" $pdfRuntime
if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请检查网络和代理，或导入完整包' }
@{ operation = 'prepare'; root = $pdfRuntime } | ConvertTo-Json -Compress | & "$pdfRuntime\.venv\Scripts\python.exe" -s "$pdfRuntime\worker.py"
if ($LASTEXITCODE -ne 0) { throw '模型准备失败，请检查下载错误，或导入完整包' }
@{ operation = 'check'; root = $pdfRuntime } | ConvertTo-Json -Compress | & "$pdfRuntime\.venv\Scripts\python.exe" -s "$pdfRuntime\worker.py"
```

这些设置仅影响该窗口及子进程，关闭窗口即结束；不保存系统配置。旧版 PowerShell 下载 uv 不保证识别 `HTTPS_PROXY`，因此显式设置 .NET 代理，并用 `&` 在同一进程运行脚本。此示例使用无需认证的本机 HTTP 端点，不是 SOCKS 端点。若执行策略阻止脚本，请按 [ZIP 指南的具体步骤](usage-guide.md#windows-x64-zip-离线安装)检查当前用户策略和拦截记录。

单位明确禁止 PowerShell/Python、外网下载或写入 profile 时，先通过 Windows 安全中心和事件查看器确定被拦截的程序与规则。证书错误应检查系统时间和受信任的单位证书。仅有“无法连接远程服务器”不能证明需要管理员权限。

## 4. 失败后的处理

| 现象 | 操作 |
| --- | --- |
| 自动安装下载失败 | 检查提示中的下载阶段；重试准备，或导入匹配的完整离线包。源码安装仍需要第三方下载源可达 |
| ZIP 解压失败 | 从同版本的官方完整套装重新取得引擎 ZIP 直接导入，并确认磁盘空间充足 |
| `Unexpected UTF-8 BOM` | 升级至当前版本插件（0.6.6+）并重新导入原始引擎 ZIP |
| 缺少模型、字体或资源哈希不符 | 点击修复引擎，或重新导入完整包，再检测 |
| 模型/DLL 加载失败 | 保留错误提示，检查系统运行库或企业子进程限制；更换翻译模型不能修复本机引擎 |
| 只有安装记录，没有就绪状态 | 点击检测；不要手工创建 ready 标记 |
| 已有译文但部分翻译失败 | 在任务中阅读/导出已有结果，再使用仅补缺；无需重装正常引擎 |

安装器错误输出记录在安装目录的 `install.log`（有错误输出时才写入）。分享前检查本机路径等个人信息。引擎只在本地排版；翻译文字按所选服务发送，OCR 下载源设置不会改变 PDF 排版引擎的下载源。

维护者可使用 [build-pdf-engine.py](../scripts/build-pdf-engine.py) 从锁定环境构建完整包，使用 [check-pdf-engine-install.py](../scripts/check-pdf-engine-install.py) 检查安装。源码目录附 [许可证](../content/pdf-translation/LICENSE)，依赖许可见 [第三方声明](../THIRD_PARTY_NOTICES.md)。仓库源码不是预装环境；不要把个人 profile、任务成果或凭据打进分发包。
