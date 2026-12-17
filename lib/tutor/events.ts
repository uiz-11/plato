// A lesson's writer wakes its event streams after a commit (v2 plan: A turn,
// Events; D3). Kept on globalThis so every route bundle shares one set.

type Listener = () => void

const g = globalThis as { __platoLessonListeners?: Map<string, Set<Listener>> }
const listeners = () => (g.__platoLessonListeners ??= new Map())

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
  for (const fn of [...(listeners().get(lessonId) ?? [])]) {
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
