"use client"

// The Language setting, on today's Preferences tab and on the chat's Settings
// (v3 D110).

import { ChevronDownIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"

import { saveLanguage } from "@/app/actions/language"
import { useLanguage, useWords } from "@/components/plato/words"
import type { Language } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"

/**
 * The Language select (v2.1 wireframes A; D12). A pick saves at once, with no
 * Save press. One save is in flight at a time: a pick made meanwhile waits,
 * and only the last of them is sent. When the answer is ok the page refreshes
 * in the new language with the boxes as they are; when it fails the select
 * goes back and the page says so, in the language it is in.
 */
export function LanguageSelect() {
  const language = useLanguage()
  const W = useWords()
  const router = useRouter()
  const [shown, setShown] = useState<Language | null>(null)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const waiting = useRef<Language | null>(null)
  const current = useRef(language)
  current.current = language
  // Once the page has the saved language, the select shows it again.
  useEffect(() => {
    if (!busy.current) setShown(null)
  }, [language])

  async function send(value: Language) {
    busy.current = true
    let ok = false
    try {
      ok = (await saveLanguage(value)).ok
    } catch {
      ok = false
    }
    if (!ok) {
      busy.current = false
      waiting.current = null
      setShown(null)
      setFailed(true)
      return
    }
    const next = waiting.current
    waiting.current = null
    if (next !== null && next !== value) {
      router.refresh()
      void send(next)
      return
    }
    busy.current = false
    // `shown` goes once the page has the saved language: now if the answer
    // brought it, else by the effect above when the refresh does, so the
    // select does not flip back to the old one meanwhile.
    router.refresh()
    if (current.current === value) setShown(null)
  }

  function pick(value: Language) {
    setFailed(false)
    setShown(value)
    if (busy.current) waiting.current = value
    else if (value !== language) void send(value)
  }

  const id = "preferences-language"
  return (
    <div className="flex flex-col">
      <label htmlFor={id} className="mb-2 text-base font-medium">
        {keepEnd(W["preferences.language"])}
      </label>
      <div className="relative">
        <select
          id={id}
          value={shown ?? language}
          onChange={(e) => pick(e.target.value as Language)}
          aria-invalid={failed || undefined}
          aria-describedby={failed ? `${id}-failed` : undefined}
          className="h-11 w-full appearance-none rounded-lg border bg-background pr-9 pl-3 text-base focus-ring md:h-9 md:text-sm"
        >
          <option value="en" lang="en">
            {W["preferences.english"]}
          </option>
          <option value="zh" lang="zh-Hans">
            {W["preferences.chinese"]}
          </option>
        </select>
        {/* Drawn here: the browser's own arrow sits against the edge. */}
        <ChevronDownIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2"
        />
      </div>
      {failed && (
        <p
          id={`${id}-failed`}
          role="alert"
          className="mt-1.5 text-sm leading-5 text-destructive"
        >
          {W["preferences.failed"]}
        </p>
      )}
    </div>
  )
}
