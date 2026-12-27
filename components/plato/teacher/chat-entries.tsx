"use client"

// The messages of a chat (v3 wireframes B): each learner's message and each
// answer with its time, and each day's date once. The learner's words stay
// exactly as sent and are never drawn as Markdown.

import { memo, useMemo, type ReactNode } from "react"

import { Diagram } from "@/components/plato/teacher/diagram"
import { useLanguage, useWords } from "@/components/plato/words"
import type { Arrow, Box } from "@/lib/chat/pieces"
import { dayEn, dayZh } from "@/lib/words/format"
import { keepEnd } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"

import { ChatProse } from "./chat-prose"
import { SentPictures, type SentPicture } from "./sent-pictures"
import { clockIn, dateIn, dayOf, type ChatEntry } from "./chat-view"

const str = (v: unknown) => (typeof v === "string" ? v : "")

export const WHO = "block text-xs leading-snug text-muted-foreground"

function Piece({ entry }: { entry: ChatEntry }) {
  const w = useWords()
  if (entry.kind === "diagram")
    return (
      <Diagram
        boxes={Array.isArray(entry.boxes) ? (entry.boxes as Box[]) : []}
        arrows={Array.isArray(entry.arrows) ? (entry.arrows as Arrow[]) : []}
        description={str(entry.description)}
      />
    )
  return (
    <ChatProse
      className={entry.kind === "question" ? "font-semibold" : undefined}
      labels={{
        copy: w["chat.copy"],
        copied: w["chat.copied"],
        terminal: w["chat.terminal"],
      }}
    >
      {str(entry.text)}
    </ChatProse>
  )
}

/** One message, drawn again only when something of its own changes. */
const Entry = memo(function Entry({
  entry: e,
  date,
  first,
  chatId,
  zone,
  cut,
}: {
  entry: ChatEntry
  /** The day's words, above the first message of a day. */
  date: string | null
  /** An answer's time is before its first piece. */
  first: boolean
  chatId: string
  zone: string
  cut: boolean
}) {
  const w = useWords()
  return (
    <>
      {date !== null && (
        <div
          data-slot="chat-day"
          className="text-center text-xs text-muted-foreground"
        >
          {date}
        </div>
      )}
      {e.who === "learner" ? (
        <div
          data-entry="learner"
          data-id={e.id}
          className="border-l-[3px] border-foreground/70 pl-3 text-sm leading-relaxed"
        >
          <small className={WHO}>
            {keepEnd(`${w["lesson.you"]} ${clockIn(e.at, zone)}`)}
          </small>
          {Array.isArray(e.pictures) && (
            <SentPictures
              chatId={chatId}
              pictures={e.pictures as SentPicture[]}
              cut={cut}
            />
          )}
          {str(e.text) && (
            <div
              lang={langOf(str(e.text))}
              className="break-words whitespace-pre-wrap"
            >
              {str(e.text)}
            </div>
          )}
        </div>
      ) : (
        <div data-entry={e.kind} data-id={e.id}>
          {first && (
            <small className={WHO}>
              {w["chat.teacher"]} {clockIn(e.at, zone)}
            </small>
          )}
          <Piece entry={e} />
        </div>
      )}
    </>
  )
})

/** A message's date, worked out once: each part loaded goes through them all. */
const dates = new WeakMap<ChatEntry, { zone: string; date: string }>()

function dateOf(entry: ChatEntry, zone: string): string {
  let said = dates.get(entry)
  if (said?.zone !== zone)
    dates.set(entry, (said = { zone, date: dateIn(entry.at, zone) }))
  return said.date
}

export function ChatEntries({
  chatId,
  entries,
  zone,
  now,
  cut,
  children,
}: {
  chatId: string
  entries: readonly ChatEntry[]
  zone: string
  now: number
  /** Plato can't be reached. */
  cut: boolean
  /** What stands under the last message: the dots or the error line. */
  children?: ReactNode
}) {
  const language = useLanguage()
  // Kept while the learner types: a long chat is not gone through for each key.
  const list = useMemo(() => {
    const day = language === "zh" ? dayZh : dayEn
    // T003 draws a question's options; until then they are not shown.
    const shown = entries.filter((e) => e.kind !== "options")
    return shown.map((e, i) => {
      const before = shown[i - 1]
      const newDay = !before || dateOf(before, zone) !== dateOf(e, zone)
      return (
        <Entry
          key={e.id}
          entry={e}
          date={newDay ? day(dayOf(e.at, now, zone)) : null}
          first={!before || before.turnId !== e.turnId || newDay}
          chatId={chatId}
          zone={zone}
          cut={cut}
        />
      )
    })
  }, [entries, language, now, zone, chatId, cut])
  return (
    <>
      {list}
      {children}
    </>
  )
}
