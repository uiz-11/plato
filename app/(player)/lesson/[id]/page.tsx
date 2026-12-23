import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { LessonPage } from "@/components/plato/tutor/lesson-page"
import { getLessonPage } from "@/lib/dal/lesson-page"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

// The tab title of a lesson (B13). An unknown lesson has no name to give: its
// page is the not-found page, which sets its own title (v2.1 D28).
export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: words(getLanguage())["tabTitle.lessonPlato"] } }
}

// The lesson's page (v2 plan: A turn; decision D15). The server gives the
// entries so far; the page follows the stream from the last one.
export const dynamic = "force-dynamic"

export default async function Page(props: PageProps<"/lesson/[id]">) {
  const { id } = await props.params
  const data = getLessonPage(id)
  if (!data) notFound()
  return <LessonPage lessonId={id} entries={data.entries} state={data.state} />
}
