import { SubjectList } from "@/components/plato/teacher/subject-list"
import { TodayMessage } from "@/components/plato/today-message"
import { SubjectsLive } from "@/components/plato/subjects-live"
import { requireLearner } from "@/lib/auth/learner"
import { getSubjects } from "@/lib/dal/chat-subjects"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"
import { getLanguage } from "@/lib/words/saved"

// Subjects, the first page (v3 wireframes B).
export const dynamic = "force-dynamic"

export default async function SubjectsPage() {
  await requireLearner()
  const language = getLanguage()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col p-4 md:p-6">
      <h1 className="mb-2 text-2xl font-semibold md:text-3xl">
        {keepEnd(words(language)["subjects.title"])}
      </h1>
      <SubjectList items={getSubjects()} language={language} />
      <SubjectsLive />
      {/* What a chat left for this page: its subject was deleted. */}
      <TodayMessage />
    </div>
  )
}
