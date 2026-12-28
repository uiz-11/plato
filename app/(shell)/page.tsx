import { SubjectList } from "@/components/plato/teacher/subject-list"
import { SubjectsColumn } from "@/components/plato/shell-frame"
import { TodayMessage } from "@/components/plato/today-message"
import { SubjectsLive } from "@/components/plato/subjects-live"
import { requireLearner } from "@/lib/auth/learner"
import { getSubjects } from "@/lib/dal/chat-subjects"
import { getLanguage } from "@/lib/words/saved"

// Subjects, the first page (v3 wireframes B).
export const dynamic = "force-dynamic"

export default async function SubjectsPage() {
  await requireLearner()
  const language = getLanguage()
  return (
    <SubjectsColumn>
      <SubjectList items={getSubjects()} language={language} />
      <SubjectsLive />
      {/* What a chat left for this page: its subject was deleted. */}
      <TodayMessage />
    </SubjectsColumn>
  )
}
