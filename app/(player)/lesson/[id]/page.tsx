import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { LessonPage } from "@/components/plato/tutor/lesson-page"
import { getLessonPage } from "@/lib/dal/lesson-page"

export const metadata: Metadata = { title: "Lesson" }

// The lesson's page (v2 plan: A turn; decision D15). The server gives the
// entries so far; the page follows the stream from the last one.
export const dynamic = "force-dynamic"

export default async function Page(props: PageProps<"/lesson/[id]">) {
  const { id } = await props.params
  const data = getLessonPage(id)
  if (!data) notFound()
  return (
    <LessonPage
      lessonId={id}
      title={data.title}
      entries={data.entries}
      state={data.state}
    />
  )
}
