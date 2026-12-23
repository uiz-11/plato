import "katex/dist/katex.min.css"

import { ChevronLeftIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { WholeEntries } from "@/components/plato/tutor/note-view"
import { requireLearner } from "@/lib/auth/learner"
import { getWholePage } from "@/lib/dal/subjects"
import { words } from "@/lib/words"
import { withoutChevron } from "@/lib/words/format"
import { keepEnd, splitDots } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"
import { getLanguage } from "@/lib/words/saved"

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { absolute: words(getLanguage())["tabTitle.lessonPlato"] },
  }
}

// The whole page of an ended lesson, without the box: nothing can be added
// and nothing starts it (wireframes D2; decisions D80, D88).
export const dynamic = "force-dynamic"

export default async function WholePage(
  props: PageProps<"/subject/[id]/page/[lessonId]">
) {
  await requireLearner()
  const { id, lessonId } = await props.params
  const data = getWholePage(id, lessonId)
  if (!data) notFound()
  const w = words(getLanguage())
  // ‹ goes back to the note, or to the subject while there is none.
  const back = data.noteSaved
    ? `/subject/${id}/note/${lessonId}`
    : `/subject/${id}`
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <header className="flex flex-col gap-0.5">
        <Link
          href={back}
          className="relative inline-flex h-6 max-w-full items-center gap-0.5 self-start rounded-sm text-sm text-muted-foreground focus-ring before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-['']"
        >
          <ChevronLeftIcon aria-hidden className="-ml-1 size-4 shrink-0" />
          <span className="truncate">
            {withoutChevron(
              data.noteSaved
                ? w["subject.backNote"]
                : data.subjectName
                  ? w["subject.backSubject"](data.subjectName)
                  : w["subject.backNewSubject"]
            )}
          </span>
        </Link>
        <div>
          <h1
            lang={data.title === null ? undefined : langOf(data.title)}
            className="text-xl font-semibold"
          >
            {keepEnd(data.title ?? w["subject.lesson3"](data.number))}
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {splitDots(w["subject.lessonDay"](data.number, data.when))}
          </p>
        </div>
      </header>
      <WholeEntries entries={data.entries} cites={data.cites} />
    </div>
  )
}
