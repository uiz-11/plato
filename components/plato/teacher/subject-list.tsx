// The rows of the Subjects page (v3 T008; wireframes B).

import type { SubjectRow } from "@/lib/teacher/subjects"
import { words, type Language } from "@/lib/words"

import { ChatLink } from "./chat-link"

export interface SubjectItem extends SubjectRow {
  /** Today's rows show the time, older ones the day. */
  time: string
}

function lineOf(last: SubjectRow["last"], language: Language): string {
  const w = words(language)
  if (!last) return ""
  const said = "kind" in last ? w[`subjects.${last.kind}`] : last.text
  if (last.by === "teacher") return said
  // The word list has "You"; the colon is each language's own (D107).
  return `${w["lesson.you"]}${language === "zh" ? "：" : ": "}${said}`
}

export function SubjectList({
  items,
  language,
}: {
  items: SubjectItem[]
  language: Language
}) {
  const w = words(language)
  if (items.length === 0)
    return (
      <div className="mt-2">
        <p className="text-base">{w["subjects.none"]}</p>
        {/* The hint follows the layout: the shell changes at `md`. */}
        <p className="mt-1 text-sm text-muted-foreground md:hidden">
          {w["subjects.addOnPhone"]}
        </p>
        <p className="mt-1 hidden text-sm text-muted-foreground md:block">
          {w["subjects.addOnComputer"]}
        </p>
      </div>
    )
  return (
    <ul className="flex flex-col divide-y">
      {items.map((s) => (
        <li key={s.id}>
          <ChatLink
            chatId={s.chatId}
            name={s.name}
            className="flex min-h-11 flex-col rounded-md py-3 focus-ring"
          >
            <span className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate text-base font-semibold">
                {s.name ?? w["lesson.newSubject"]}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {s.time}
              </span>
            </span>
            {/* A row with no message keeps the line's height. */}
            <span className="h-5 truncate text-sm leading-5 text-muted-foreground">
              {lineOf(s.last, language)}
            </span>
          </ChatLink>
        </li>
      ))}
    </ul>
  )
}
