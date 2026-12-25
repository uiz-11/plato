"use client"

// On the player's and the chat's not-found pages: a tab that had this lesson or
// chat open learns its subject was deleted, and goes to Today, or to Subjects,
// with the message instead (v2.3 D46).
// The server's HTML of a 404 holds no page, only the data React draws it from,
// so nothing is painted before this runs: a layout effect hides the page before
// its first paint, and a full load leaves (a client navigation started
// here was dropped one time in three).

import { useLayoutEffect } from "react"

import { useWords } from "@/components/plato/words"
import { forgetLesson, hasOpenMark } from "@/lib/tutor/gone"
import { leaveTodayMessage } from "@/lib/tutor/today-message"

/** Hides the page (app/globals.css) on its way out. */
const GONE_ATTRIBUTE = "data-plato-gone"

const OPENED_PATH = /^\/(lesson|chat)\/([^/]+)\/?$/

export function GoneCheck() {
  const w = useWords()
  useLayoutEffect(() => {
    const m = OPENED_PATH.exec(window.location.pathname)
    const id = m ? decodeURIComponent(m[2]) : null
    if (!m || !id || !hasOpenMark(id)) return
    document.documentElement.setAttribute(GONE_ATTRIBUTE, "")
    forgetLesson(id)
    leaveTodayMessage(w["today.deletedElsewhere"])
    window.location.replace(m[1] === "chat" ? "/chat" : "/")
  }, [w])
  return null
}
