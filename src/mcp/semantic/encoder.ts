import { Tokenizer } from '@huggingface/tokenizers'
import * as ort from 'onnxruntime-web/wasm'

export type ModelData = { model: Uint8Array; tokenizer: Uint8Array; config: Uint8Array }

export const DIMENSIONS = 384

/** Kept in its own entry point so normal startup never imports ORT or a tokenizer. */
export class Encoder {
  private runtime: ort.InferenceSession
  private tokenizer: Tokenizer
  private constructor(runtime: ort.InferenceSession, tokenizer: Tokenizer) {
    this.runtime = runtime
    this.tokenizer = tokenizer
  }

  static async load(data: ModelData, wasm?: Uint8Array) {
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    if (wasm) ort.env.wasm.wasmBinary = wasm
    const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes))
    const tokenizer = new Tokenizer(parse(data.tokenizer), parse(data.config))
    const runtime = await ort.InferenceSession.create(data.model, {
      executionProviders: ['wasm'], graphOptimizationLevel: 'all',
    })
    return new Encoder(runtime, tokenizer)
  }

  async embed(texts: readonly string[]) {
    if (!texts.length) return []
    if (texts.length > 16) throw new Error('BATCH_TOO_LARGE')
    const tokens = texts.map(text => {
      const ids = this.tokenizer.encode(text).ids
      return ids.length <= 512 ? ids : [...ids.slice(0, 511), ids[ids.length - 1]]
    })
    const width = Math.max(...tokens.map(row => row.length))
    const count = tokens.length * width
    const ids = new BigInt64Array(count).fill(1n)
    const mask = new BigInt64Array(count)
    const dims = [tokens.length, width]
    for (const [row, values] of tokens.entries()) {
      for (const [column, value] of values.entries()) {
        ids[row * width + column] = BigInt(value)
        mask[row * width + column] = 1n
      }
    }
    const inputs: Record<string, ort.Tensor> = {
      input_ids: new ort.Tensor('int64', ids, dims),
      attention_mask: new ort.Tensor('int64', mask, dims),
    }
    if (this.runtime.inputNames.includes('token_type_ids')) {
      inputs.token_type_ids = new ort.Tensor('int64', new BigInt64Array(count), dims)
    }
    const result = await this.runtime.run(inputs)
    try {
      const hidden = result.last_hidden_state
      if (!hidden || hidden.type !== 'float32' || hidden.data.length !== count * DIMENSIONS) throw new Error('MODEL_OUTPUT')
      const values = hidden.data as Float32Array
      return tokens.map((row, index) => {
        const vector = new Float32Array(DIMENSIONS)
        // Masked mean followed by L2 normalization. Padding is always on the right.
        for (let pos = 0; pos < row.length; pos++) {
          const offset = (index * width + pos) * DIMENSIONS
          for (let j = 0; j < DIMENSIONS; j++) vector[j] += values[offset + j]
        }
        const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0))
        if (!Number.isFinite(norm) || norm <= 0) throw new Error('MODEL_OUTPUT')
        for (let j = 0; j < DIMENSIONS; j++) vector[j] /= norm
        return vector
      })
    } finally {
      for (const tensor of Object.values(result)) tensor.dispose()
      for (const tensor of Object.values(inputs)) tensor.dispose()
    }
  }

  close() { return this.runtime.release() }
}
