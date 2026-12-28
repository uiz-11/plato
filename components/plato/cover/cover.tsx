"use client"

// The frame of the page asked for, drawn over the one that is left until Next
// has the new one (v3.2 FR-006; D60 to D62).

import { usePathname } from "next/navigation"
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"

import { NewSubjectProvider } from "@/components/plato/teacher/new-subject"
import { savedName } from "@/lib/chat/gone"

import { ChatFrame } from "./chat-frame"
import { CoverContext, FramePath, type Cover } from "./cover-context"
import { SubjectsFrame } from "./subjects-frame"

/** From the press (wireframes C). */
export const LOADING_MS = 500
export const LATE_MS = 5_000
/** How long one look at Plato takes at most, and how soon the next. */
const ASK_MS = 10_000
const AGAIN_MS = 2_000

export type Phase = "frame" | "loading" | "late"

type Change = (
  { frame: "chat"; id: string; name: string | null } | { frame: "subjects" }
) & {
  /** The last page asked for (D61). */
  awaiting: string
  /** Each asking has its own wait. */
  turn: number
}

const isChat = (path: string) => path.startsWith("/chat/")
const chatPath = (id: string) => `/chat/${id}`

export function CoverProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [asked, setChange] = useState<Change | null>(null)
  // Not drawn in the render in which the page is there; also when the passcode
  // page came instead.
  const change =
    asked && pathname !== asked.awaiting && pathname !== "/unlock"
      ? asked
      : null
  // Dropped only once that render is on screen: Next also renders pages that
  // are never shown, while an answer is held.
  const there = asked !== null && change === null
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (there) setChange(null)
  }, [there])

  const turn = useRef(0)
  const here = useRef(pathname)
  useEffect(() => {
    here.current = pathname
  })

  const cover = useMemo<Cover>(() => {
    const toChat = (id: string, name: string | null) =>
      setChange({
        frame: "chat",
        id,
        name,
        awaiting: chatPath(id),
        turn: ++turn.current,
      })
    const toSubjects = () =>
      setChange({ frame: "subjects", awaiting: "/", turn: ++turn.current })
    const instead = (path: string) =>
      setChange((c) => c && { ...c, awaiting: path, turn: ++turn.current })
    return { toChat, toSubjects, instead }
  }, [])

  // The browser's back and forward.
  useEffect(() => {
    const popped = () => {
      const to = window.location.pathname
      const from = here.current
      setChange((c) => {
        const next = ++turn.current
        const fromShell = from === "/" || from === "/settings"
        if (isChat(to) && (c || fromShell)) {
          const id = to.slice("/chat/".length)
          return {
            frame: "chat",
            id,
            name: savedName(id),
            awaiting: to,
            turn: next,
          }
        }
        if (to === "/" && (c || isChat(from)))
          return { frame: "subjects", awaiting: to, turn: next }
        return c && { ...c, awaiting: to, turn: next }
      })
    }
    window.addEventListener("popstate", popped)
    return () => window.removeEventListener("popstate", popped)
  }, [])

  const [waited, setWaited] = useState({ turn: 0, phase: "frame" as Phase })
  const phase = change && waited.turn === change.turn ? waited.phase : "frame"
  const waitFor = change?.turn
  const awaiting = change?.awaiting
  useEffect(() => {
    if (waitFor === undefined || awaiting === undefined) return
    let over = false
    let again: ReturnType<typeof setTimeout> | undefined
    const loading = setTimeout(
      () => setWaited({ turn: waitFor, phase: "loading" }),
      LOADING_MS
    )
    // A request that was lost is not made again by another push: once Plato
    // answers, the browser opens the address. `window.fetch`, which the phone
    // app watches.
    const askAgain = () => {
      if (!over) again = setTimeout(ask, AGAIN_MS)
    }
    const ask = () => {
      window
        .fetch(awaiting, {
          cache: "no-store",
          signal: AbortSignal.timeout(ASK_MS),
        })
        .then((answer) => {
          // What a proxy says while Plato is stopped or restarting: opening
          // that would leave the learner on its error page.
          if (answer.status >= 502 && answer.status <= 504) askAgain()
          else if (!over) window.location.assign(awaiting)
        })
        .catch(askAgain)
    }
    const late = setTimeout(() => {
      setWaited({ turn: waitFor, phase: "late" })
      ask()
    }, LATE_MS)
    return () => {
      over = true
      clearTimeout(loading)
      clearTimeout(late)
      clearTimeout(again)
    }
  }, [waitFor, awaiting])

  return (
    <CoverContext value={cover}>
      <NewSubjectProvider>
        {/* Under a frame the page takes no keys, focus or screen reader. */}
        <div inert={change !== null} className="contents">
          {children}
        </div>
        {change && (
          <div
            data-slot="cover"
            data-frame={change.frame}
            className="fixed inset-0 z-30 overflow-y-auto bg-background"
          >
            <FramePath value={change.frame === "chat" ? null : "/"}>
              {change.frame === "chat" ? (
                <ChatFrame
                  key={change.id}
                  chatId={change.id}
                  name={change.name}
                  phase={phase}
                />
              ) : (
                <SubjectsFrame phase={phase} />
              )}
            </FramePath>
          </div>
        )}
      </NewSubjectProvider>
    </CoverContext>
  )
}
