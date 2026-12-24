"use client"

// On the player's not-found page: a tab that had this lesson open learns its
// subject was deleted, and goes to Today with the message instead (v2.3 D46).
// The server's HTML of a 404 holds no page, only the data React draws it from,
// so nothing is painted before this runs: a layout effect hides the page before
// its first paint, and a full load goes to Today (a client navigation started
// here was dropped one time in three).

import { useLayoutEffect } from "react"

import { useWords } from "@/components/plato/words"
import { forgetLesson, hasOpenMark } from "@/lib/tutor/gone"
import { leaveTodayMessage } from "@/lib/tutor/today-message"

/** Hides the page (app/globals.css) on its way to Today. */
const GONE_ATTRIBUTE = "data-plato-gone"

const LESSON_PATH = /^\/lesson\/([^/]+)\/?$/

export function GoneCheck() {
  const w = useWords()
  useLayoutEffect(() => {
    const m = LESSON_PATH.exec(window.location.pathname)
    const id = m ? decodeURIComponent(m[1]) : null
    if (!id || !hasOpenMark(id)) return
    document.documentElement.setAttribute(GONE_ATTRIBUTE, "")
    forgetLesson(id)
    leaveTodayMessage(w["today.deletedElsewhere"])
    window.location.replace("/")
  }, [w])
  return null
}
