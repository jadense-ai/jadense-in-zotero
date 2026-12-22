# MCP 本地语义检索

## 使用

先在「设置 → 功能配置 → 本地 MCP」授权一个连接。书目检索、按页阅读和关键词全文检索可直接使用。首次启用语义检索时，选择内置模型的下载或离线导入方式。内置推理在 Zotero 的独立 Worker 内使用单线程 WASM，无需额外安装 Python、Node、云端账号或 API Key。

| 方式 | 操作 | 数据去向 |
| --- | --- | --- |
| 下载 | 中文 Zotero 从 ModelScope 下载，其他语言从 Hugging Face 下载。网络不通时可以改为离线导入 | 仅请求固定的权重和分词器文件。下载源及其分发网络会看到连接地址 |
| 离线 | 将 `jadense-minilm.zip` 解压，选择同时含有 `model_quantized.onnx`、`tokenizer.json`、`tokenizer_config.json` 的目录 | 安装与推理均不需要网络 |
| Ollama | 先在本机准备好可离线使用的嵌入模型，填入已安装的模型名和端口。默认访问 `http://127.0.0.1:11434/api/embed` | 用户选择的本机服务会收到查询及授权文献文本 |
| OpenAI 兼容 | 选择支持批量 `input`、按 `index` 返回向量且无需认证的本机嵌入服务，设置端口和模型名。默认访问 `http://127.0.0.1:1234/v1/embeddings` | 同上。服务端必须由用户信任并确保其不会转发内容 |

本地服务只接受回环地址，不跟随重定向。插件不自动代为拉取 Ollama 模型，不会在失败时自动改用云端。云端 Agent 仍可能把 MCP 工具结果发给它自己的模型提供方。

## 检索与证据

| 工具 | 适合的任务 |
| --- | --- |
| `semantic_search` | 提供 `query`，默认按向量和关键词混合召回。可以用 `mode` 选择 `semantic`、`keyword` 或 `hybrid`，用 `language` 指定目标语种，用 `refs` 或 `contextId` 锁定研究材料 |
| `search_fulltext` | 在 PDF 和已有 OCR 中查找词句。`phrase: true` 只保留短语命中。尚未建索引的 PDF 会按页分批读取，继续时只提交 `cursor` |
| `find_similar` 与 `get_related_papers` | 以一条文献 `ref` 为种子。后者还读取已有参考文献或文末参考文献并纳入明确匹配的引文关系 |
| `get_index_status` | 查看当前授权范围内的题名摘要、附件和无文字页覆盖情况。只查一个库时提供 `libraryID` |

MCP 示例请求参数如下。

```json
{"query":"高温对珊瑚白化的影响","language":"en","limit":10,"mode":"hybrid"}
```

`counter: true` 会适当提高否定或相反表述的排序。分数和否定词均不能证明论文支持或反驳一个结论。Agent 应调用 `read_source` 或 `search_evidence` 复核关键数字、物理页和来源版本，OCR 候选应通过 `render_pdf_page` 对照原图。未覆盖、无文字或已失效的部分应单独列出。全文结果每篇保留一个最佳片段，需要同篇多处证据时继续调用 `search_source`。

## 索引与恢复

- 启用后先处理题名、摘要，再按任务、当前选区和最近阅读顺序补全文。索引按当前配置中仍然有效的库授权并集建立。每次查询先按当前连接授权筛选，交付时再核验条目和附件摘要。不同连接不能交换游标。
- 同一条目有多份 PDF 时，`contextId` 保留当前阅读器绑定的附件。搜索返回的 `unavailable` 列出已失效的请求条目，`examined` 说明直接扫描的范围，`scopedOCR` 说明当前连接已有 OCR 的补充检索范围。若存在 `nextCursor`，可仅提交 `cursor` 继续。
- 每次嵌入提交一个小批次，全文任务让出前台查询和现有文档任务所需的资源。若本机没有可读文字，优先复用对应版本已保存的 OCR 提取成果，绝不因建索引自动启动付费 OCR。扫描件尚无 OCR 时会报告文字缺失。
- 原生文档任务按附件身份和修改时间匹配已有 OCR，仅作待核验的候选。通过 MCP 调用 OCR 获得的结果按当前授权版本单独检索，读取前核对 PDF 的 SHA-256。此类文字和向量不会写入共享索引。切换授权后需要在新的授权范围内重新取得成果。
- 索引保存在 Zotero profile 的 `jadense-mcp.sqlite`，包含文本片段、来源、页码和向量。模型文件按固定版本放在同一 profile 的 `jadense-minilm-<revision>` 下。请勿向别人分享这些文件或 profile。暂停会保留已完成结果和暂停状态。恢复时核验记录摘要、模型和文献身份，按需补建。插件关闭会终止 Worker。
- 空间预估按本机书目长度、模型维度和每个附件约 50 个片段估算。空间上限作用于所有索引记录的序列化数据，包含旧模型和已撤权的库所占空间。SQLite 页、写入日志及模型文件另计。磁盘不足、达到限额或写入失败时会停止新建索引。可以释放空间或调高上限后恢复。
- 切换模型前会检验模型响应。重建期间仍用原来的索引答复查询，新索引建成后才切换。候选模型发生错误时保留原配置。若本机服务本身替换了模型，旧向量无法再用于新查询，此时使用关键词，并重新选定可用的模型。保留多代索引需要额外磁盘空间。
- 清理索引保留模型。卸载模型停止对应推理，已有索引可单独清理。撤销连接只改变访问权，无需删改原文献。清理索引不会删除文献、笔记、原始文件和操作回执。SQLite 可在后续写入时重用空页，文件大小未必立即降低。

## 故障排查

| 状态 | 处理 |
| --- | --- |
| `MODEL_DOWNLOAD` | 下载失败或连续 90 秒未收到数据。检查当前网络，重试时会跳过已通过校验的文件。也可以在联网机器生成 ZIP 后离线导入 |
| `MODEL_CHECKSUM` | 文件大小或 SHA-256 与插件内清单不符。更换匹配的离线包，或重新下载 |
| `MODEL_UNAVAILABLE`、`MODEL_LOAD_FAILED`、`WORKER_FAILED` | 检查导入目录、可用内存及当前 Zotero 的 WASM SIMD 支持。关闭服务后重启并重试 |
| `LOCAL_MODEL_OFFLINE`、`LOCAL_MODEL_CONFIG` | 检查本机端口、模型名和嵌入 API 类型。不得使用云端模型名、隧道或代理 |
| `MODEL_CHANGED` | 本机服务返回的维度或探测向量变化。重新选择并验证目标模型，按新版本建索引 |
| `INDEX_LIMIT`、`INDEX_DISK_LOW`、`INDEX_STORAGE` | 调整空间上限，检查 profile 所在磁盘余量和写权限，再恢复 |
| `INDEX_NOT_READY` | 可先用关键词查找或直接读取已选附件。等候目标文献入库后再检索 |

## 版本与复验

内置模型采用 [paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) 的 [Xenova ONNX 量化版](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900)，384 维，按注意力掩码求均值再归一化。权重与分词器共 135,391,535 字节。插件按[固定清单](../src/mcp/semantic/model.json)校验每个文件。许可及来源见[第三方声明](../support/mcp-semantic/NOTICE.md)。推理使用 ONNX Runtime Web 1.22.0 和 Hugging Face Tokenizers.js 0.2.0。

在已连接网络的开发机上，从仓库根目录运行以下命令可生成离线包。第一条使用固定版本的 Hugging Face 文件，第二条使用 ModelScope 镜像，第三条只使用已备好的文件，任选一种。三种方式执行相同摘要检查，输出到 `reports/performance/jadense-minilm.zip`。

```powershell
node scripts/mcp-semantic-package.mjs
node scripts/mcp-semantic-package.mjs --mirror
node scripts/mcp-semantic-package.mjs --source <已下载目录>
```

在构建 XPI 后执行以下操作。第二条在隔离的 Zotero profile 中验证离线导入、真实 HTTP 查询、暂停重启、恢复和清理。追加 `--mcp-semantic-benchmark --timeout-ms 2100000 --keep-temp` 可重建万篇基准并保留本机报告。追加 `--mcp-semantic-1k` 改测千篇，追加 `--mcp-workflows` 再加入两份含表格数字和反例的合成 PDF。用 `--mcp-semantic-download` 替换 `--mcp-semantic-dir <目录> --mcp-semantic-offline` 可单独验证联网下载。

```powershell
pnpm exec vitest run src/mcp/semantic
node scripts/smoke-research.mjs <Zotero路径> --mcp-only --mcp-port 28768 --mcp-semantic-dir reports/performance/jadense-minilm --mcp-semantic-offline --restart
node scripts/mcp-semantic-benchmark.mjs reports/performance/jadense-minilm
```

要在同一份万篇合成库上复验另一个构建，首次运行离线基准时加上 `--mcp-semantic-benchmark --mcp-workflows --keep-temp --mcp-semantic-save --timeout-ms 2100000`。宿主第一次退出后会在系统临时目录生成检查点。等整轮测试通过后，保留相同参数和端口，将 `--mcp-semantic-save` 替换成 `--mcp-semantic-replay <检查点目录>`，并用 `--xpi <新构建路径>` 指定新插件。复验会创建新 profile，核对临时测试库及全部基准题名，再恢复旧索引并完整执行所有查询。检查点及临时 profile 含合成连接的测试凭据，请仅在本机使用。

## 实测结果与适用范围

Windows x64 10.0.26300，Intel Core i5-12600KF，32 GiB 内存。测试使用[固定合成题名](../scripts/mcp-semantic-corpus.mjs)，中英文各 50 条查询，各有一篇预先指定的异语种目标题名。其余候选含同语种相关题名和按研究主题、因素及地区组合生成的干扰项。检索时没有预先过滤目标语种。命中表示指定论文出现在前十条，分母为该方向的 50 个查询。该测试集也用于模型选择，结果仅代表这组测试条件。

### 模型选择

Node 24.10.0，ONNX Runtime Web，单线程 WASM。下表按 1,000 条题名测量纯向量检索，时间单位为毫秒。加载包括读取、校验和初始化。首次推理单独测量。峰值为 Node 进程报告的累计最大驻留内存。向量存储均使用每行独立缩放的 Int8。

| 模型 | 含分词器字节数 | 加载 | 首次推理 | 峰值 KiB | 中查英 | 英查中 | 热查询 P95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| E5 Small INT8 | 135,391,358 | 781 | 41.2 | 978,464 | 24/50 | 41/50 | 28.92 |
| E5 Small FP32 | 487,351,706 | 1,757 | 48.4 | 2,280,140 | 29/50 | 42/50 | 46.94 |
| MiniLM INT8 | 135,391,535 | 871 | 40.2 | 971,092 | 48/50 | 49/50 | 13.18 |
| MiniLM FP32 | 487,351,919 | 1,265 | 40.8 | 2,283,224 | 48/50 | 50/50 | 17.53 |

选择 MiniLM INT8，双向命中率均超过 90%，比 FP32 少命中一条。Node 中将其扩至 10,000 条，建向量共 209.96 秒。纯向量、混合查询的 P95 分别为 54.50 和 81.83 毫秒，两种模式中查英均为 48/50，英查中均为 49/50。关键词基线在两个方向上均为 0/50。需要复验其他方案时，在模型目录放入同版本 `model.onnx`，加 `--fp32 --short` 运行。使用 [E5 清单](../support/mcp-semantic/e5.json)对应的目录时加 `--e5`。

### Zotero 与 MCP HTTP

下表使用 2.1.0 XPI，SHA-256 为 `32c44b4f6b0c892765c78920e37dd2a1bf996585cc0fa302311fe3cbf45eeb32`。离线 ZIP 的 SHA-256 为 `8a14f88a58f802e7d246f184991bbb1b187f124ffc58b8c44cf016e6af45a2aa`。

在隔离的 Zotero 10.0.11 profile 中开启 Gecko 离线模式，通过本机 MCP HTTP 服务调用工具。基准库另加三条冒烟样本和三份合成 PDF，命令使用 `--mcp-semantic-benchmark --mcp-workflows`。下表以毫秒表示热查询首批 10 条结果的端到端耗时，中位数取升序第 50 与第 51 项的平均值，P95 取第 95 项。每行分别采样 100 次。

| 条目数 | 调用 | 中位 | P95 | 最大 | 前十条命中 |
| ---: | --- | ---: | ---: | ---: | --- |
| 1,003 | `search_library` 精确题名 | 80 | 127 | 153 | 100/100 |
| 1,003 | `semantic_search` 混合 | 78.5 | 279 | 545 | 中查英 48/50，英查中 49/50 |
| 10,003 | `search_library` 精确题名 | 231 | 259 | 287 | 100/100 |
| 10,003 | `semantic_search` 混合 | 71 | 136 | 615 | 中查英 48/50，英查中 49/50 |

| 条目数 | 导入及启动 | 索引就绪 | 重启后恢复已建记录 | 主进程最大采样驻留字节 | MCP 数据库与 WAL 字节 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,003 | 11.079 秒 | 全量新建 96.135 秒 | 1.784 秒 | 1,070,080,000 | 1,015,808 |
| 10,003 | 2.105 秒 | 核验并复用 5.439 秒 | 5.339 秒 | 1,286,701,056 | 9,207,808 |

内存采样在每次混合查询结束后进行，磁盘占用在热查询开始前读取，不含权重和 Zotero 原库。千篇测试与其他宿主验证并行，万篇热查询在其他高负载任务暂停时运行。两者的耗时不能用于推断库规模与查询速度的关系。

万篇索引由本次开发的前一构建（SHA-256 `39df252051266a0c2768190af279b7587bd02d2717a68391a31c7ff33b6fa59d`）在同一台机器全量建立，耗时 456.480 秒。上表中的最终构建使用新 profile，校验并复用了这 10,006 条索引记录，重新执行了全部查询与重启流程。该构建没有重复测量万篇冷建用时。

中英文同语种近义改写的目标题名在千篇中命中 49/50 和 50/50，在万篇中命中 47/50 和 50/50。跨语言未命中的三题涉及皮肤病变识别、地铁与房价、海水淡化能耗。两轮全文检索均在两份 PDF 第 2 页找到表格数字 38.1，并在其中一份第 1 页标出含否定结果的候选段落。

### 宿主兼容与异常恢复

三个独立 profile 分别导入同一离线模型。每个 profile 含三条文献与一个 PDF，启用 Gecko 离线模式，用真实 HTTP 回环连接验证双向首条命中、全文页码、暂停、重启、恢复、清理索引和卸载模型。测试同时还有千篇任务在运行，冷启动时间反映并发负载。

| Windows x64 宿主 | 导入及启动 | 初次索引 | 重启后首次查询 | 第二次查询 | 检查结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| Zotero 8.0.4 中文 | 14.839 秒 | 2.436 秒 | 10.083 秒 | 153 毫秒 | 通过 |
| Zotero 9.0.3 中文 | 9.734 秒 | 1.018 秒 | 4.934 秒 | 95 毫秒 | 通过 |
| Zotero 10.0.11 英文 | 10.569 秒 | 1.435 秒 | 3.125 秒 | 63 毫秒 | 通过 |

三组宿主还分别验证了以下行为。

- 在隔离 profile 中写入合成 OCR 结果，验证当前连接可按关键词及向量检索，另一连接无法读取。这一步没有调用 OCR 供应商。
- 模拟 Ollama 接口通过初始探测，在建立候选索引时返回 HTTP 503。确认原 MiniLM 索引仍可查询，然后分别切换到可用的模拟 Ollama 与 OpenAI 兼容接口。

中文 Zotero 10.0.11 另通过 ModelScope 联网下载，完成校验及启动耗时 10.899 秒。英文 Zotero 10.0.11 在前一构建上直连 Hugging Face 的下载未在 300 秒内完成。单独请求同一分词器文件，在 90 秒内仅收到 1,462,278 / 17,082,913 字节，约 16 KB/s。若遇类似网络情况，可在联网机器上用 `--mirror` 生成离线包，英文环境的离线导入已通过验证。

性能测试针对题名库及少量全文样本，未覆盖万篇完整 PDF 的资源占用。macOS、Linux、真实设备休眠与唤醒、真实外部嵌入服务仍需验证。空闲释放使用模拟时钟和引擎测试。

## English quick start

First authorize a local MCP connection. In Jadense's local MCP settings, install the multilingual model or extract the offline ZIP and choose its directory. The packaged runtime runs in a dedicated Zotero worker without an account, API key or language runtime. The model and tokenizer are verified against the pinned SHA-256 manifest. Optional Ollama and OpenAI-compatible embedding servers receive authorized text at a loopback port. Choose a trusted server that does not forward documents to other services.

If Hugging Face is slow or unavailable, use the verified offline ZIP. To prepare a copy from ModelScope on a connected development machine, run `node scripts/mcp-semantic-package.mjs --mirror` in the repository after installing the project dependencies. Transfer `reports/performance/jadense-minilm.zip` and its adjacent checksum to the target machine. The offline import expects the extracted directory.

Try `semantic_search` with a query, optionally specifying the destination language. Use `search_fulltext` for phrases, `get_index_status` for coverage and `read_source` for exact source verification. Recheck OCR using rendered pages. A similarity score alone cannot establish agreement. Pausing preserves checkpoints. Clearing the index, uninstalling the model, revoking access and undoing library changes are separate actions. The local index contains text and should be protected like the library itself.
