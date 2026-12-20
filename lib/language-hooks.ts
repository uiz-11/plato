// The two test hooks of the language save (v2.1 D13): the next saves fail, and
// a save's answer is held until released. The state is on `globalThis`
// because the route that sets it and the action that reads it are different
// bundles of one server. Only the route and the action use this, and both
// answer as if it were not there unless `PLATO_TEST_HOOKS=1`.

interface State {
  fail: boolean
  hold: boolean
  waiting: (() => void)[]
  /** The values the action received since the last reset, in order. */
  received: string[]
}

const g = globalThis as { __platoLanguageHooks?: State }
const state = (): State =>
  (g.__platoLanguageHooks ??= {
    fail: false,
    hold: false,
    waiting: [],
    received: [],
  })

export function languageHooks() {
  const s = state()
  return {
    fail: s.fail,
    hold: s.hold,
    waiting: s.waiting.length,
    received: [...s.received],
  }
}

export function setLanguageHooks(change: {
  fail?: boolean
  hold?: boolean
  release?: boolean
  reset?: boolean
}) {
  const s = state()
  if (change.reset) {
    s.fail = false
    s.hold = false
    s.received = []
  }
  if (change.fail !== undefined) s.fail = change.fail
  if (change.hold !== undefined) s.hold = change.hold
  if (change.release || change.hold === false || change.reset) {
    const go = s.waiting
    s.waiting = []
    for (const f of go) f()
  }
}

/** What a save does under the hooks: note it, wait if held, say whether to fail. */
export async function underLanguageHooks(value: string): Promise<boolean> {
  const s = state()
  s.received.push(value)
  if (s.hold) await new Promise<void>((r) => s.waiting.push(r))
  return s.fail
}
