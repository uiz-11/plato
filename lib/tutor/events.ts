// A lesson's writer wakes its event streams after a commit (v2 plan: A turn,
// Events; D3). Kept on globalThis so every route bundle shares one set.

type Listener = () => void

const g = globalThis as {
  __platoLessonListeners?: Map<string, Set<Listener>>
  __platoAnyLessonListeners?: Set<Listener>
}
const listeners = () => (g.__platoLessonListeners ??= new Map())
const anyListeners = () => (g.__platoAnyLessonListeners ??= new Set())

/** Calls `fn` at each wake-up of any lesson (Today's stream, D86); returns the way to stop. */
export function onAnyLessonChange(fn: Listener): () => void {
  anyListeners().add(fn)
  return () => {
    anyListeners().delete(fn)
  }
}

/** Calls `fn` at each wake-up of `lessonId`; returns the way to stop. */
export function onLessonChange(lessonId: string, fn: Listener): () => void {
  const map = listeners()
  let set = map.get(lessonId)
  if (!set) map.set(lessonId, (set = new Set()))
  set.add(fn)
  return () => {
    set.delete(fn)
    if (!set.size && map.get(lessonId) === set) map.delete(lessonId)
  }
}

/** Tells the streams of `lessonId` that something was saved. */
export function wakeLesson(lessonId: string): void {
  for (const fn of [...(listeners().get(lessonId) ?? []), ...anyListeners()]) {
    try {
      fn()
    } catch {
      // One broken stream must not stop the writer.
    }
  }
}

export function listenerCount(lessonId: string): number {
  return listeners().get(lessonId)?.size ?? 0
}

export function anyListenerCount(): number {
  return anyListeners().size
}
