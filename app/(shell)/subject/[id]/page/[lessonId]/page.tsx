import "katex/dist/katex.min.css"

import { ChevronLeftIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { WholeEntries } from "@/components/plato/tutor/note-view"
import { subjectWords as W, words } from "@/components/plato/tutor/words"
import { requireLearner } from "@/lib/auth/learner"
import { getWholePage } from "@/lib/dal/subjects"

export const metadata: Metadata = { title: "Lesson" }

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
  // ‹ goes back to the note, or to the subject while there is none.
  const back = data.noteSaved
    ? `/subject/${id}/note/${lessonId}`
    : `/subject/${id}`
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <header className="flex items-center gap-2">
        <Link
          href={back}
          aria-label={W.back}
          className="-ml-2 inline-flex size-11 items-center justify-center rounded-lg focus-ring"
        >
          <ChevronLeftIcon aria-hidden className="size-5" />
        </Link>
        <span className="truncate font-semibold">
          {data.noteSaved ? W.note : (data.subjectName ?? words.newSubject)}
        </span>
      </header>
      <div>
        <h1 className="text-xl font-semibold">{data.title}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {W.lessonLine(data.number, data.when)}
        </p>
      </div>
      <WholeEntries entries={data.entries} cites={data.cites} />
    </div>
  )
}
