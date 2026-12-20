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
      <header className="flex flex-col gap-0.5">
        <Link
          href={`/subject/${id}`}
          className="relative inline-flex h-6 max-w-full items-center gap-0.5 self-start rounded-sm text-sm text-muted-foreground focus-ring before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-['']"
        >
          <ChevronLeftIcon aria-hidden className="-ml-1 size-4 shrink-0" />
          <span className="truncate">
            {data.subjectName ?? words.newSubject}
          </span>
        </Link>
        <h1 className="text-xl font-semibold">{data.title}</h1>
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
        {W.wholePage}
      </Link>
    </div>
  )
}
