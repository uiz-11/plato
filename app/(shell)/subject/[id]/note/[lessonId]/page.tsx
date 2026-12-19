import "katex/dist/katex.min.css"

import { ChevronLeftIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { NoteView } from "@/components/plato/tutor/note-view"
import { subjectWords as W, words } from "@/components/plato/tutor/words"
import { requireLearner } from "@/lib/auth/learner"
import { getNotePage } from "@/lib/dal/subjects"

export const metadata: Metadata = { title: "Note" }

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
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <header className="flex items-center gap-2">
        <Link
          href={`/subject/${id}`}
          aria-label={W.back}
          className="-ml-2 inline-flex size-11 items-center justify-center rounded-lg focus-ring"
        >
          <ChevronLeftIcon aria-hidden className="size-5" />
        </Link>
        <span className="truncate font-semibold">
          {data.subjectName ?? words.newSubject}
        </span>
      </header>
      <h1 className="text-xl font-semibold">{data.title}</h1>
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
        {W.wholePage}
      </Link>
    </div>
  )
}
