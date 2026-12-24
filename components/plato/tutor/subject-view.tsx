// A subject's block on Today and the bar of the subject's page, drawn from
// what `subjectBlock` returns and nothing else (v2 wireframes C and D;
// decisions D81, D83, D87).

import { ChevronRightIcon } from "lucide-react"
import Link from "next/link"

import { ManageUsageLink } from "@/components/plato/chatgpt/brand"
import {
  blockButton,
  blockTitle,
  blockWords,
  type SubjectBlock,
} from "@/lib/tutor/today"

import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

import { BlockButton } from "./subject-block"
import { keepEnd, Nowrap } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"

// A link never breaks inside: with no room it goes to the next line whole.
const linkClass =
  "rounded-sm whitespace-nowrap underline underline-offset-4 focus-ring"

export function BlockWords({
  block,
  where,
}: {
  block: SubjectBlock
  where: "today" | "bar"
}) {
  const w = words(getLanguage())
  const b = blockWords(w, block, where)
  return (
    <p data-slot="block-words" className="text-sm text-muted-foreground">
      {block.row === "ready" ? <Nowrap>{b.text}</Nowrap> : b.text}
      {b.link === "manageUsage" && (
        <>
          {" "}
          <ManageUsageLink className={linkClass}>
            {w["connections.manageUsage"]}
          </ManageUsageLink>
        </>
      )}
      {b.link === "openSettings" && (
        <>
          {" "}
          <Link href="/settings/connections" className={linkClass}>
            {w["underBox.openSettings"]}
          </Link>
        </>
      )}
    </p>
  )
}

export function BlockAction({
  block,
  first,
  connected,
  className,
}: {
  block: SubjectBlock
  first: boolean
  connected: boolean
  className?: string
}) {
  const label = blockButton(block)
  if (!label) return null
  return (
    <BlockButton
      subjectId={block.subjectId}
      lessonId={block.lessonId}
      label={label}
      black={first}
      connected={connected}
      className={className}
    />
  )
}

/** One block of Today (wireframes C). */
export function SubjectBlockView({
  block,
  first,
  connected,
}: {
  block: SubjectBlock
  first: boolean
  connected: boolean
}) {
  const w = words(getLanguage())
  const name = block.name ?? w["lesson.newSubject"]
  return (
    <section
      data-slot="subject-block"
      data-subject={block.subjectId}
      aria-label={name}
      className="flex flex-col items-start border-b pb-6 last:border-b-0"
    >
      <div className="flex w-full items-center justify-between gap-3">
        <h2
          lang={langOf(name)}
          className="min-w-0 truncate text-sm font-medium text-muted-foreground"
        >
          {name}
        </h2>
        {block.notes && (
          <Link
            href={`/subject/${block.subjectId}`}
            className="inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-sm text-sm focus-ring md:min-h-0"
          >
            {w["today.notes"].replace(/\s*›$/, "")}
            <ChevronRightIcon aria-hidden className="size-4" />
          </Link>
        )}
      </div>
      <h3
        lang={
          block.title.kind === "lesson" ? langOf(block.title.text) : undefined
        }
        className="mt-1.5 text-base font-semibold"
      >
        {keepEnd(blockTitle(w, block))}
      </h3>
      <div className="mt-1.5">
        <BlockWords block={block} where="today" />
      </div>
      <BlockAction
        block={block}
        first={first}
        connected={connected}
        className="mt-4"
      />
    </section>
  )
}
