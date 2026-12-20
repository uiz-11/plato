"use client"

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react"

import { useRouter } from "next/navigation"

import { saveLanguage } from "@/app/actions/language"
import { savePreferences } from "@/app/actions/preferences"
import { useLanguage, useWords } from "@/components/plato/words"
import { Button } from "@/components/ui/button"
import { MEMORY_LIMIT, countText } from "@/lib/tutor/text-count"
import type { Language } from "@/lib/words"

// The Preferences tab (v2 T009; wireframes F, S8; decisions D54 to D60). The
// two texts live in a provider in the tabs' layout so that changing tabs
// keeps what is not saved, and the provider takes the server's texts once, at
// mount: nothing the server gives later replaces what the learner typed.

type Kind = "learner" | "notes"
type Texts = Record<Kind, string>
type Flagged = Record<Kind, boolean>
type Status = "idle" | "saving" | "saved" | "failed"

interface Store {
  text: Texts
  saved: Texts
  status: Status
  /** Boxes the last Save refused as too long; the line stays until the text fits. */
  flagged: Flagged
  set: (kind: Kind, value: string) => void
  save: () => Promise<Kind | null>
}

const Ctx = createContext<Store | null>(null)

export function PreferencesProvider({
  initial,
  children,
}: {
  /** The server's texts. Read at mount only (D55). */
  initial: Texts
  children: ReactNode
}) {
  const [saved, setSaved] = useState<Texts>(initial)
  const [text, setText] = useState<Texts>(initial)
  const [status, setStatus] = useState<Status>("idle")
  const [flagged, setFlagged] = useState<Flagged>({
    learner: false,
    notes: false,
  })
  const router = useRouter()
  const latest = useRef(text)
  useEffect(() => {
    latest.current = text
  })

  const store: Store = {
    text,
    saved,
    status,
    flagged,
    set(kind, value) {
      setText((t) => ({ ...t, [kind]: value }))
      setStatus((s) => (s === "saving" ? s : "idle"))
      // The line goes once the text fits; it does not come back until Save.
      setFlagged((f) =>
        f[kind] && countText(value) <= MEMORY_LIMIT
          ? { ...f, [kind]: false }
          : f
      )
    },
    async save() {
      const sent = latest.current
      // Only the boxes that changed: one left as it was keeps what the tutor
      // wrote since the page opened (D54).
      const changed: Partial<Texts> = {}
      for (const k of ["learner", "notes"] as const)
        if (sent[k] !== saved[k]) changed[k] = sent[k]
      setStatus("saving")
      try {
        const r = await savePreferences(changed)
        if (!r.ok) {
          setStatus("idle")
          setFlagged({
            learner: r.tooLong.learner !== undefined,
            notes: r.tooLong.notes !== undefined,
          })
          return r.tooLong.learner !== undefined ? "learner" : "notes"
        }
        setSaved((was) => ({
          learner: r.learner ?? was.learner,
          notes: r.notes ?? was.notes,
        }))
        // Back from another page shows what was saved, not the page's old
        // texts; the provider does not take them again (D55).
        router.refresh()
        // Typing during the save keeps Save on and shows no "Saved".
        const same =
          latest.current.learner === sent.learner &&
          latest.current.notes === sent.notes
        setStatus(same ? "saved" : "idle")
        setFlagged({ learner: false, notes: false })
        return null
      } catch {
        setStatus("failed")
        return null
      }
    },
  }
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

function useStore(): Store {
  const s = useContext(Ctx)
  if (!s) throw new Error("PreferencesProvider is missing")
  return s
}

/** Sets a box's height to its text's, with no scrollbar (D60). */
function fit(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = "auto"
  // The border is outside `scrollHeight`, so without it the box would scroll.
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
}

/** A box that grows with its text (D60). */
function Box({
  kind,
  label,
  boxRef,
}: {
  kind: Kind
  label: string
  boxRef: RefObject<HTMLTextAreaElement | null>
}) {
  const s = useStore()
  const W = useWords()
  const value = s.text[kind]
  const id = `preferences-${kind}`
  useLayoutEffect(() => fit(boxRef.current), [value, boxRef])
  // A narrower window, a turned phone or the font arriving wraps the lines
  // again: fit once more. Only a change of width does, so setting the height
  // here does not call it again.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit(el)
    })
    ro.observe(el)
    void document.fonts.ready.then(() => fit(el))
    return () => ro.disconnect()
  }, [boxRef])
  const over = countText(value) - MEMORY_LIMIT
  return (
    <div className="flex flex-col">
      <label htmlFor={id} className="mb-2 text-base font-medium">
        {label}
      </label>
      <textarea
        id={id}
        ref={boxRef}
        value={value}
        placeholder={W["preferences.empty"]}
        rows={4}
        // No maxLength: cutting text off breaks a Chinese keyboard and a
        // paste (D56). Only Save checks the length.
        onChange={(e) => s.set(kind, e.target.value)}
        aria-invalid={s.flagged[kind] || undefined}
        aria-describedby={s.flagged[kind] ? `${id}-over` : undefined}
        className="w-full resize-none overflow-hidden rounded-lg border bg-background p-3 text-base leading-6 focus-ring md:text-sm"
      />
      {s.flagged[kind] && over > 0 && (
        <p
          id={`${id}-over`}
          role="alert"
          className="mt-1.5 text-sm leading-5 text-destructive"
        >
          {W["preferences.tooLong"](over)}
        </p>
      )}
    </div>
  )
}

/**
 * The Language select (v2.1 wireframes A; D12). A pick saves at once, with no
 * Save press. One save is in flight at a time: a pick made meanwhile waits,
 * and only the last of them is sent. When the answer is ok the page refreshes
 * in the new language with the boxes as they are; when it fails the select
 * goes back and the page says so, in the language it is in.
 */
function LanguageSelect() {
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
        {W["preferences.language"]}
      </label>
      <select
        id={id}
        value={shown ?? language}
        onChange={(e) => pick(e.target.value as Language)}
        aria-invalid={failed || undefined}
        aria-describedby={failed ? `${id}-failed` : undefined}
        className="min-h-11 w-full rounded-lg border bg-background px-3 text-base focus-ring md:min-h-9 md:text-sm"
      >
        <option value="en" lang="en">
          {W["preferences.english"]}
        </option>
        <option value="zh" lang="zh-Hans">
          {W["preferences.chinese"]}
        </option>
      </select>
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

export function PreferencesForm({
  languageSelect = false,
}: {
  /** Draws the Language select: only with test hooks, until T003 (D11). */
  languageSelect?: boolean
}) {
  const s = useStore()
  const W = useWords()
  const learner = useRef<HTMLTextAreaElement>(null)
  const notes = useRef<HTMLTextAreaElement>(null)
  const changed =
    s.text.learner !== s.saved.learner || s.text.notes !== s.saved.notes
  /** The cursor goes to the first box that is too long (F). */
  function focusBox(kind: Kind) {
    const el = (kind === "learner" ? learner : notes).current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={async (e) => {
        e.preventDefault()
        const first = await s.save()
        if (first) focusBox(first)
      }}
    >
      {languageSelect && <LanguageSelect />}
      <Box kind="learner" label={W["preferences.learner"]} boxRef={learner} />
      <Box kind="notes" label={W["preferences.notes"]} boxRef={notes} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!changed || s.status === "saving"}>
          {W["preferences.save"]}
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {s.status === "saved" && !changed ? W["preferences.saved"] : null}
          {s.status === "failed" ? W["preferences.failed"] : null}
        </span>
      </div>
    </form>
  )
}
