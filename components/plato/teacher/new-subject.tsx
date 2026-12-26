"use client"

// What **+** does on the chat's pages: a new subject, then its chat (v3 T008;
// D41, D111). When it cannot be made, a message at the bottom says so
// (wireframes B, "A new subject fails").

import { useRouter } from "next/navigation"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useTransition,
} from "react"
import { toast } from "sonner"

import { useWords } from "@/components/plato/words"
import { makeId } from "@/lib/tutor/draft"

/** No answer by then is a failure, as for Send (D73). */
const ANSWER_MS = 5_000

const Context = createContext<() => void>(() => {})

export const useNewSubject = () => useContext(Context)

// One for the shell: the header's **+** and the sidebar's share what is on the
// way, also when the window's width swaps one for the other.
export function NewSubjectProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const w = useWords()
  const busy = useRef(false)
  // True until the chat's page is there: until then **+** is still on screen.
  const [opening, open] = useTransition()
  // Kept until the chat opens, so a press after a lost answer makes no second
  // subject (D41).
  const id = useRef<string | null>(null)
  // The message now shown, and how often the learner has gone elsewhere: an
  // answer to a press from before that neither opens a chat nor says anything.
  const message = useRef<string | number | null>(null)
  const left = useRef(0)
  const dismiss = useCallback(() => {
    if (message.current !== null) toast.dismiss(message.current)
    message.current = null
  }, [])
  useEffect(() => {
    const leave = () => {
      left.current++
      dismiss()
    }
    // A subject's row: its chat may take a while to come.
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href^="/chat/"]')
      if (link && link.getAttribute("href") !== "/chat/settings") leave()
    }
    document.addEventListener("click", onClick, true)
    return () => {
      document.removeEventListener("click", onClick, true)
      // A chat is outside this shell, so the message never shows on one.
      leave()
    }
  }, [dismiss])
  const start = useCallback(async () => {
    if (busy.current || opening) return
    busy.current = true
    dismiss()
    const at = left.current
    id.current ??= makeId()
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ id: id.current }),
        signal: AbortSignal.timeout(ANSWER_MS),
      })
      // The passcode has run out: asked for, then back here (D75).
      if (res.status === 401) {
        window.location.assign(
          `/unlock?next=${encodeURIComponent(window.location.pathname)}`
        )
        return
      }
      const { lessonId } = (await res.json()) as { lessonId?: string }
      if (!res.ok || !lessonId) throw new Error(`status ${res.status}`)
      id.current = null
      if (left.current === at) open(() => router.push(`/chat/${lessonId}`))
    } catch {
      // The next press tries the same subject again.
      if (left.current === at)
        message.current = toast(w["subjects.couldntAdd"], {
          position: "bottom-center",
        })
    } finally {
      busy.current = false
    }
  }, [router, opening, dismiss, w])
  return <Context value={start}>{children}</Context>
}
