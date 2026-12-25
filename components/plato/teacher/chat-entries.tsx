"use client"

// The messages of a chat (v3 wireframes B): each learner's message and each
// answer with its time, and each day's date once. The learner's words stay
// exactly as sent and are never drawn as Markdown.

import { Fragment, type ReactNode } from "react"

import { Diagram } from "@/components/plato/tutor/diagram"
import { useLanguage, useWords } from "@/components/plato/words"
import type { Arrow, Box } from "@/lib/tutor/pieces"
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
        cites={false}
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
  const w = useWords()
  const language = useLanguage()
  const day = language === "zh" ? dayZh : dayEn
  return (
    <>
      {entries.map((e, i) => {
        const before = entries[i - 1]
        const newDay = !before || dateIn(before.at, zone) !== dateIn(e.at, zone)
        // An answer's time is before its first piece.
        const first = !before || before.turnId !== e.turnId || newDay
        return (
          <Fragment key={e.id}>
            {newDay && (
              <div
                data-slot="chat-day"
                className="text-center text-xs text-muted-foreground"
              >
                {day(dayOf(e.at, now, zone))}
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
          </Fragment>
        )
      })}
      {children}
    </>
  )
}
