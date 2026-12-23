"use client"

// On the player's not-found page: a tab that had this lesson open learns its
// subject was deleted, and goes to Today with the message instead (v2.3 D46).
// The inline script runs as the page is parsed, before the first paint, and
// hides the page when the tab has the mark; the effect does the rest after
// hydration, and alone on a client navigation, where the script does not run
// (node_modules/next/dist/docs/01-app/02-guides/preventing-flash-before-hydration.md).

import { useRouter } from "next/navigation"
import { useEffect } from "react"

import { GONE_ATTRIBUTE } from "@/components/plato/today-message"
import { useWords } from "@/components/plato/words"
import { forgetLesson, hasOpenMark, openMarkKey } from "@/lib/tutor/gone"
import { goToToday } from "@/lib/tutor/today-message"

const LESSON_PATH = /^\/lesson\/([^/]+)\/?$/

/** After 5 s the page shows again, so a tab whose scripts never load is not blank. */
export const GONE_FALLBACK_MS = 5_000

const SCRIPT = `(function(){try{var m=location.pathname.match(${LESSON_PATH});if(!m)return;if(sessionStorage.getItem(${JSON.stringify(openMarkKey(""))}+decodeURIComponent(m[1]))===null)return;var h=document.documentElement;h.setAttribute(${JSON.stringify(GONE_ATTRIBUTE)},"");setTimeout(function(){h.removeAttribute(${JSON.stringify(GONE_ATTRIBUTE)})},${GONE_FALLBACK_MS})}catch(e){}})()`

function lessonIdOf(pathname: string): string | null {
  const m = LESSON_PATH.exec(pathname)
  return m ? decodeURIComponent(m[1]) : null
}

export function GoneCheck() {
  const router = useRouter()
  const w = useWords()
  useEffect(() => {
    const id = lessonIdOf(window.location.pathname)
    if (!id || !hasOpenMark(id)) return
    forgetLesson(id)
    goToToday(router, w["today.deletedElsewhere"])
  }, [router, w])
  return (
    <script
      // Run on the server's HTML only; React does not run it again (the guide above).
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: SCRIPT }}
    />
  )
}
