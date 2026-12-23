import "katex/dist/katex.min.css"

import { ChevronLeftIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { NoteView } from "@/components/plato/tutor/note-view"
import { requireLearner } from "@/lib/auth/learner"
import { getNotePage } from "@/lib/dal/subjects"
import { words } from "@/lib/words"
import { withoutChevron } from "@/lib/words/format"
import { keepEnd } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"
import { getLanguage } from "@/lib/words/saved"

// The tab title is the note's own title, "Lesson N" while the tutor has none (D27).
export async function generateMetadata(
  props: PageProps<"/subject/[id]/note/[lessonId]">
): Promise<Metadata> {
  const { id, lessonId } = await props.params
  const data = getNotePage(id, lessonId)
  const w = words(getLanguage())
  if (!data) return { title: { absolute: w["tabTitle.pageNotFoundPlato"] } }
  return {
    title: {
      absolute: w["tabTitle.subject"](
        data.title ?? w["subject.lesson3"](data.number)
      ),
    },
  }
}

// A lesson's note (wireframes D1; decisions D80, D88). A lesson that has not
// ended, or that is not the subject's, is not found.
export const dynamic = "force-dynamic"

export default async function NotePage(
  props: PageProps<"/subject/[id]/note/[lessonId]">
) {
  await requireLearner()
  const { id, lessonId } = await props.params
  const data = getNotePage(id, lessonId)
  if (!data) notFound()
  const w = words(getLanguage())
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <header className="flex flex-col gap-0.5">
        <Link
          href={`/subject/${id}`}
          className="relative inline-flex h-6 max-w-full items-center gap-0.5 self-start rounded-sm text-sm text-muted-foreground focus-ring before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-['']"
        >
          <ChevronLeftIcon aria-hidden className="-ml-1 size-4 shrink-0" />
          <span className="truncate">
            {data.subjectName
              ? withoutChevron(w["subject.backSubject"](data.subjectName))
              : withoutChevron(w["subject.backNewSubject"])}
          </span>
        </Link>
        <h1
          lang={data.title === null ? undefined : langOf(data.title)}
          className="text-xl font-semibold"
        >
          {keepEnd(data.title ?? w["subject.lesson3"](data.number))}
        </h1>
      </header>
      <NoteView
        diagram={data.diagram}
        explanation={data.explanation}
        stuck={data.stuck}
        said={data.said}
        question={data.question}
        cites={data.cites}
      />
      <Link
        href={`/subject/${id}/page/${lessonId}`}
        className="self-start rounded-sm underline underline-offset-4 focus-ring"
      >
        {w["subject.seeTheWholePage"]}
      </Link>
    </div>
  )
}
