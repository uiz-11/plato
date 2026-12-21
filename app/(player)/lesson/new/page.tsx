import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { requireLearner } from "@/lib/auth/learner"
import { LessonPage } from "@/components/plato/tutor/lesson-page"
import { FIRST_QUESTION } from "@/lib/tutor/actions"
import { tutorDeps } from "@/lib/tutor/app"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

export async function generateMetadata(): Promise<Metadata> {
  const w = words(getLanguage())
  return { title: { absolute: w["tabTitle.subject"](w["lesson.newSubject"]) } }
}

// The first meeting of a new subject (v2 plan: The meeting and the outline;
// decision D69). The tutor's first question is Plato's own words, and nothing
// is saved until the learner's first ones. Without ChatGPT nothing can start
// (FR-001): Today has the offer to connect.
export const dynamic = "force-dynamic"

export default async function Page() {
  await requireLearner()
  if (!tutorDeps().connection.activeRegistrationId()) redirect("/")
  return (
    <LessonPage
      lessonId="new"
      entries={[
        {
          id: 0,
          who: "tutor",
          kind: "question",
          clientId: null,
          text: FIRST_QUESTION,
          own: true,
        },
      ]}
      state={{
        writing: false,
        callId: null,
        failure: null,
        ended: false,
        closed: false,
        subjectName: null,
        number: 1,
        started: false,
        cites: {},
      }}
    />
  )
}
