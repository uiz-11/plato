// Test hooks only (§10.1): holds or fails the fixture builder's model calls,
// so a browser test can see a build in the middle of a call, pause it there,
// and let the call finish (v1.4 T006). Never used with ChatGPT.

import { ProviderError } from "@/lib/chatgpt/errors"

export interface GateState {
  /** The task whose calls wait for `release`, `"*"` for every task, or null. */
  hold: string | null
  /** Every call fails at once with a temporary error, so the build retries. */
  fail: boolean
}

interface Gate extends GateState {
  waiting: Set<() => void>
}

// On globalThis: the test route and the runner may be bundled apart.
const g = globalThis as { __platoBuilderGate?: Gate }
const gate = (): Gate =>
  (g.__platoBuilderGate ??= { hold: null, fail: false, waiting: new Set() })

/** Sets what the gate does with calls from now on; held calls stay held. */
export function setGate(state: Partial<GateState>): GateState {
  const s = gate()
  if (state.hold !== undefined) s.hold = state.hold
  if (state.fail !== undefined) s.fail = state.fail
  return gateState()
}

/** Lets every call held now go on. Later calls are held as before. */
export function releaseGate(): number {
  const s = gate()
  const n = s.waiting.size
  for (const go of [...s.waiting]) go()
  return n
}

export function gateState(): GateState & { held: number } {
  const { hold, fail, waiting } = gate()
  return { hold, fail, held: waiting.size }
}

/** Runs before each fixture model call: waits, fails, or lets it through. */
export async function passGate(task: string, signal?: AbortSignal) {
  const s = gate()
  if (s.fail)
    throw new ProviderError("temporary", {
      status: 503,
      shape: "none",
      code: null,
      param: null,
      requestId: null,
      message: "builder gate: fail",
    })
  if (s.hold !== "*" && s.hold !== task) return
  await new Promise<void>((resolve, reject) => {
    const go = () => {
      s.waiting.delete(go)
      signal?.removeEventListener("abort", stop)
      resolve()
    }
    const stop = () => {
      s.waiting.delete(go)
      reject(signal!.reason)
    }
    if (signal?.aborted) return stop()
    signal?.addEventListener("abort", stop, { once: true })
    s.waiting.add(go)
  })
}
