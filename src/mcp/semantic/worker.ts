import { Encoder, type ModelData } from './encoder'

export type Command =
  | { kind: 'init'; model: ModelData; wasm: Uint8Array }
  | { kind: 'embed'; texts: string[]; mode: 'query' | 'passage' }

let engine: Encoder | undefined
globalThis.onmessage = async (message: MessageEvent<Command>) => {
  const cmd = message.data
  try {
    if (cmd.kind === 'init') {
      engine = await Encoder.load(cmd.model, cmd.wasm)
      postMessage({ vectors: [] })
    } else {
      const vectors = await engine!.embed(cmd.texts)
      postMessage({ vectors }, { transfer: vectors.map(v => v.buffer) })
    }
  } catch {
    postMessage({ error: cmd.kind === 'init' ? 'MODEL_LOAD_FAILED' : 'INFERENCE_FAILED' })
  }
}
