"use client"

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"

import type { BuildNoticeView } from "@/lib/builds/notices"
import type { BuildDetail, BuildSummary } from "@/lib/builds/view"

// The shell's live build state (spec FR-014, FR-016; plan: Live progress and
// notices). One event stream per shell tab: it sends the active builds, the
// open build page's detail and pending notices, and re-sends everything on
// reconnect, so nothing depends on missed events. The player has no stream,
// so notices wait there until the learner returns to the shell (SC-004).

const EVENTS = "/api/builds/events"

interface BuildEvents {
  /** Active in-app builds, in queue order. */
  builds: BuildSummary[]
  /** The open build page's build, with all its activity so far. */
  detail: BuildDetail | null
}

const Ctx = createContext<BuildEvents>({ builds: [], detail: null })

export function useBuildEvents(): BuildEvents {
  return useContext(Ctx)
}

/** The build id of a build page's path, if this is one. */
export function buildIdOf(pathname: string): string | null {
  const m = /^\/builds\/([^/]+)\/?$/.exec(pathname)
  if (!m) return null
  try {
    return decodeURIComponent(m[1])
  } catch {
    // A malformed escape: the page itself answers with Not found.
    return null
  }
}

/** What changes the shell's server-rendered rows: which builds, and how. */
function shape(builds: readonly BuildSummary[]): string {
  return builds.map((b) => `${b.id}:${b.state}:${b.pauseReason}`).join(",")
}

/** The toast for a notice (WF-C2, WF-C3). */
function notify(n: BuildNoticeView, go: (href: string) => void): void {
  const view = {
    label: "View build",
    onClick: () => go(`/builds/${n.buildId}`),
  }
  const opts = { id: `build-notice-${n.id}`, duration: 15_000 }
  switch (n.kind) {
    case "done":
      toast.success(`${n.request} is ready`, {
        ...opts,
        action: n.courseId
          ? {
              label: "Open course",
              onClick: () => go(`/courses/${n.courseId}`),
            }
          : view,
      })
      return
    case "not_built":
      toast.error(`Couldn't build ${n.request}`, {
        ...opts,
        description: n.reason ?? undefined,
        action: view,
      })
      return
    case "paused":
      toast.warning(`${n.request} is paused`, {
        ...opts,
        description: n.message,
        action: view,
      })
      return
  }
}

export function BuildEventsProvider({
  initial,
  children,
}: {
  /** Active builds when the page rendered. */
  initial: BuildSummary[]
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const buildId = buildIdOf(pathname)
  const [builds, setBuilds] = useState(initial)
  // A server render after an action (refresh) brings newer builds than the
  // stream may have sent yet, and is all there is without EventSource.
  const [prevInitial, setPrevInitial] = useState(initial)
  if (initial !== prevInitial) {
    setPrevInitial(initial)
    setBuilds(initial)
  }
  const [detail, setDetail] = useState<BuildDetail | null>(null)
  const seen = useRef(shape(initial))
  // A server render already shows its builds: the stream need not refresh
  // again when it reports the same ones.
  useEffect(() => {
    seen.current = shape(initial)
  }, [initial])
  const routerRef = useRef(router)
  useEffect(() => {
    routerRef.current = router
  }, [router])

  useEffect(() => {
    if (typeof EventSource === "undefined") return
    const url = buildId
      ? `${EVENTS}?build=${encodeURIComponent(buildId)}`
      : EVENTS
    const source = new EventSource(url)
    const go = (href: string) => routerRef.current.push(href)
    let pendingAck: number[] = []
    let ackTimer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      ackTimer = null
      const ack = pendingAck
      pendingAck = []
      // The route takes at most 100 ids per request.
      for (let i = 0; i < ack.length; i += 100)
        void fetch(EVENTS, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ack: ack.slice(i, i + 100) }),
          keepalive: true,
        }).catch(() => {
          // Unacknowledged notices come back on the next visit.
        })
    }

    source.addEventListener("builds", (e) => {
      const next = (
        JSON.parse((e as MessageEvent).data) as {
          builds: BuildSummary[]
        }
      ).builds
      setBuilds(next)
      const s = shape(next)
      if (s !== seen.current) {
        seen.current = s
        // Today, Library and the build page render rows on the server.
        routerRef.current.refresh()
      }
    })
    // A new connection sends all of the build's activity, then only what
    // is new (`lib/builds/stream.ts`).
    let fresh = true
    source.addEventListener("open", () => {
      fresh = true
    })
    source.addEventListener("build", (e) => {
      const d = JSON.parse((e as MessageEvent).data) as BuildDetail
      const replace = fresh
      fresh = false
      setDetail((prev) =>
        replace || !prev || prev.id !== d.id
          ? d
          : { ...d, activity: [...prev.activity, ...d.activity] }
      )
    })
    source.addEventListener("notice", (e) => {
      const n = JSON.parse((e as MessageEvent).data) as BuildNoticeView
      notify(n, go)
      pendingAck.push(n.id)
      ackTimer ??= setTimeout(flush, 250)
    })
    return () => {
      source.close()
      if (ackTimer) clearTimeout(ackTimer)
      flush()
      setDetail(null)
    }
  }, [buildId])

  const value = useMemo(() => ({ builds, detail }), [builds, detail])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
