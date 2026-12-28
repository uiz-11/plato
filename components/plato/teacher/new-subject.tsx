"use client"

// What **+** does on the chat's pages: a new subject, then its chat (v3 T008;
// D41, D111). When it cannot be made, a message at the bottom says so
// (wireframes B, "A new subject fails").

import { usePathname, useRouter } from "next/navigation"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useTransition,
} from "react"

import { useCover } from "@/components/plato/cover/cover-context"
import {
  dismissBottomMessage,
  onMessagePage,
  showBottomMessage,
} from "@/components/plato/bottom-message"
import { useWords } from "@/components/plato/words"
import { makeId } from "@/lib/chat/draft"

/** No answer by then is a failure, as for Send (D73). */
const ANSWER_MS = 5_000

const Context = createContext<() => void>(() => {})

export const useNewSubject = () => useContext(Context)

// One for every page, so a press in a frame is not dropped with the frame
// (v3.2 D60): the header's **+** and the sidebar's share what is on the way.
export function NewSubjectProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const cover = useCover()
  const w = useWords()
  const busy = useRef(false)
  // True until the chat's page is there: until then **+** is still on screen.
  const [opening, open] = useTransition()
  // Kept until the chat opens, so a press after a lost answer makes no second
  // subject (D41).
  const id = useRef<string | null>(null)
  // How often the learner has gone to a chat: an answer to a press from before
  // that opens nothing.
  const left = useRef(0)
  const leave = useCallback(() => {
    left.current++
    dismissBottomMessage()
  }, [])
  useEffect(() => {
    // A subject's row: its chat may take a while to come.
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href^="/chat/"]')
      if (link) leave()
    }
    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [leave])
  // The message never shows on a chat, nor on another page outside the shell.
  useEffect(() => {
    if (pathname !== "/" && pathname !== "/settings") leave()
  }, [pathname, leave])
  const start = useCallback(async () => {
    dismissBottomMessage()
    if (busy.current || opening) return
    busy.current = true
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
      if (left.current === at) {
        cover.toChat(lessonId, null)
        open(() => router.push(`/chat/${lessonId}`))
      }
    } catch {
      // The next press tries the same subject again.
      // By where the learner is now, however they got there (v3 D113).
      if (onMessagePage()) showBottomMessage(w["subjects.couldntAdd"])
    } finally {
      busy.current = false
    }
  }, [router, opening, w, cover])
  return <Context value={start}>{children}</Context>
}
