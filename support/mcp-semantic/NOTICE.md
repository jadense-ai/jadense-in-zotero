# Local semantic search

- [ONNX Runtime Web 1.22.0](https://github.com/microsoft/onnxruntime/tree/v1.22.0), Microsoft. See ORT-LICENSE and ORT-ThirdPartyNotices.txt in the XPI.
- [Hugging Face Tokenizers.js 0.2.0](https://github.com/huggingface/tokenizers.js), Apache-2.0. See Tokenizers-LICENSE in the XPI.
- The optional [paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) model is distributed separately. This configuration uses [Xenova's quantized ONNX conversion](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900), including its tokenizer, under the upstream Apache-2.0 terms. See model.json for the pinned files and their hashes, and Apache-2.0.txt in the offline package.
- Attribution — Nils Reimers and Iryna Gurevych, [Making Monolingual Sentence Embeddings Multilingual using Knowledge Distillation](https://arxiv.org/abs/2004.09813) (2020).
