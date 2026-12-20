import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import {
  SubjectOpener,
  SubjectsLive,
} from "@/components/plato/tutor/subject-block"
import { BlockAction, BlockWords } from "@/components/plato/tutor/subject-view"
import {
  navWords,
  subjectWords as W,
  words,
} from "@/components/plato/tutor/words"
import { requireLearner } from "@/lib/auth/learner"
import { getSubjectPage } from "@/lib/dal/subjects"

export const metadata: Metadata = { title: "Subject" }

// The subject's page: its outline, its notes, and at the bottom the bar with
// the block's words and button (wireframes D; decisions D80, D84, D88).
export const dynamic = "force-dynamic"

export default async function SubjectPage(props: PageProps<"/subject/[id]">) {
  await requireLearner()
  const { id } = await props.params
  const data = getSubjectPage(id)
  if (!data) notFound()
  const { block } = data
  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-4 md:p-6">
        <header className="flex flex-col gap-0.5">
          <Link
            href="/"
            className="relative inline-flex h-6 max-w-full items-center gap-0.5 self-start rounded-sm text-sm text-muted-foreground focus-ring before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-['']"
          >
            <ChevronLeftIcon aria-hidden className="-ml-1 size-4 shrink-0" />
            {navWords.today}
          </Link>
          <h1 className="truncate text-lg font-semibold">
            {block.name ?? words.newSubject}
          </h1>
        </header>
        {data.points.length > 0 && (
          <section aria-labelledby="outline" className="flex flex-col gap-2">
            <h2 id="outline" className="text-sm font-semibold">
              {W.outline}
            </h2>
            <ol data-slot="outline" className="flex flex-col gap-1">
              {data.points.map((p, i) => (
                <li
                  key={p.id}
                  data-taught={p.taught || undefined}
                  className="flex items-start gap-2 text-sm leading-relaxed"
                >
                  <span className="inline-flex w-4 shrink-0 justify-center pt-[3px]">
                    {p.taught && (
                      <CheckIcon aria-label="Taught" className="size-4" />
                    )}
                  </span>
                  <span>
                    {i + 1}. {p.text}
                  </span>
                </li>
              ))}
            </ol>
            {data.leftOut && (
              <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
                {words.leftOut} {data.leftOut}
              </p>
            )}
          </section>
        )}
        <section aria-labelledby="notes" className="flex flex-col gap-2">
          <h2 id="notes" className="text-sm font-semibold">
            {W.notes}
          </h2>
          {data.notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{W.noNotes}</p>
          ) : (
            <ul data-slot="notes" className="flex flex-col">
              {data.notes.map((n) => (
                <li key={n.lessonId}>
                  <Link
                    href={`/subject/${id}/${n.saved ? "note" : "page"}/${n.lessonId}`}
                    className="flex min-h-11 items-center justify-between gap-3 rounded-sm border-b py-3 focus-ring"
                  >
                    <span className="flex flex-col">
                      <span className="text-sm leading-relaxed font-semibold">
                        {n.title}
                      </span>
                      <span className="text-[13px] leading-5 text-muted-foreground">
                        {W.lessonLine(
                          n.number,
                          n.saved
                            ? n.when
                            : n.failed
                              ? W.noteNotFinished
                              : W.writingNote
                        )}
                      </span>
                    </span>
                    <ChevronRightIcon aria-hidden className="size-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div
        data-slot="subject-bar"
        className="sticky bottom-[calc(var(--phone-tabs-h)+1px+env(safe-area-inset-bottom))] border-t bg-background md:bottom-0"
      >
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-4 py-4 md:px-6">
          <BlockWords block={block} where="bar" />
          <BlockAction block={block} first connected={data.connected} />
        </div>
      </div>
      <SubjectOpener subjectId={id} />
      <SubjectsLive />
    </div>
  )
}
