"use client"

// The chat's voice input in its page: when the learner leaves and comes back,
// and what the phone app is told (v3.1 plan: The page; D41, D47, D60).

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import type { Words } from "@/lib/words"

import { openMicrophone } from "./microphone"
import { gone } from "./use-chat-send"
import { Voice, type VoiceReason, type VoiceView } from "./voice"

declare global {
  interface Window {
    /** Set by the phone app (D61). */
    platoApp?: { voice?: boolean }
    webkit?: {
      messageHandlers?: { plato?: { postMessage: (message: unknown) => void } }
    }
  }
}

const app = () => window.webkit?.messageHandlers?.plato
const inApp = () => !!(window.platoApp || app())
const onPhone = () => !window.matchMedia("(hover: hover)").matches

export const voiceLine = (w: Words, reason: VoiceReason): string =>
  ({
    blocked: w["chat.microphoneBlockedBrowser"],
    blockedInApp: w["chat.microphoneBlockedPhone"],
    noMicrophone: w["chat.noMicrophone"],
    nothing: w["chat.nothingHeard"],
    unavailable: w["chat.voiceUnavailable"],
    interrupted: w["chat.voiceInterrupted"],
  })[reason === "blocked" && inApp() ? "blockedInApp" : reason]

const NOTHING: VoiceView = { phase: "off", seconds: 0, reason: null }

export function useVoice({
  chatId,
  cut,
  insert,
  onDeleted,
  onLost,
}: {
  chatId: string
  /** Plato can't be reached. */
  cut: boolean
  insert: (text: string) => void
  onDeleted: () => void
  onLost: () => void
}) {
  /** How often spoken text was added. */
  const [spoken, setSpoken] = useState(0)

  // A word of an input method that is not finished yet.
  const word = useRef<{ done: Promise<void>; end: () => void } | null>(null)
  const onWord = useCallback((unfinished: boolean) => {
    word.current?.end()
    word.current = null
    if (!unfinished) return
    let end = () => {}
    const done = new Promise<void>((ok) => (end = ok))
    word.current = { done, end }
  }, [])

  const latest = useRef({ insert, onDeleted, onLost })
  useEffect(() => {
    latest.current = { insert, onDeleted, onLost }
  })
  const [voice] = useState(
    () =>
      new Voice({
        chatId,
        openMicrophone,
        gone,
        whenTyped: async () => {
          while (word.current) {
            await word.current.done
            // The box takes the finished word after its event.
            await new Promise((ok) => setTimeout(ok))
          }
        },
        insert: (text) => {
          latest.current.insert(text)
          setSpoken((n) => n + 1)
        },
        onDeleted: () => latest.current.onDeleted(),
        onLost: () => latest.current.onLost(),
        keepScreenOn: (on) => app()?.postMessage({ voice: on }),
        oldApp: () => !!app() && !window.platoApp?.voice,
      })
  )
  const view = useSyncExternalStore(voice.subscribe, voice.get, () => NOTHING)

  useEffect(() => {
    if (cut) voice.leave()
    else voice.back()
  }, [cut, voice])

  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === "visible") voice.back()
      else if (onPhone()) voice.leave()
    }
    document.addEventListener("visibilitychange", seen)
    window.addEventListener("pagehide", voice.leave)
    window.addEventListener("pageshow", voice.back)
    return () => {
      document.removeEventListener("visibilitychange", seen)
      window.removeEventListener("pagehide", voice.leave)
      window.removeEventListener("pageshow", voice.back)
      voice.leave()
    }
  }, [voice])

  return { view, spoken, onWord, press: voice.press, changed: voice.changed }
}
