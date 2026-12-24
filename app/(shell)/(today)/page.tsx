import { SubjectsLive } from "@/components/plato/tutor/subject-block"
import { SubjectBlockView } from "@/components/plato/tutor/subject-view"
import { StartButton } from "@/components/plato/tutor/start-button"
import { requireLearner } from "@/lib/auth/learner"
import { getToday } from "@/lib/dal/subjects"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"
import { keepEnd } from "@/lib/words/fit"
import { TodayMessage } from "@/components/plato/today-message"

// Today's blocks (wireframes C; decisions D80 to D87, D130).
export const dynamic = "force-dynamic"

export default async function TodayV2Page() {
  await requireLearner()
  const { blocks, connected } = getToday()
  const w = words(getLanguage())
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold md:text-3xl">
        {keepEnd(w["today.today"])}
      </h1>
      {blocks.length === 0 ? (
        // No subject yet (C3): Start does the same as + (wireframes C).
        <section className="flex flex-col items-start">
          <h2 className="text-lg font-semibold">
            {keepEnd(w["today.whatDoYouWantTo"])}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {w["today.aTutorStartsWithA"]}
          </p>
          <StartButton />
        </section>
      ) : (
        <div className="flex flex-col gap-6">
          {blocks.map((b, i) => (
            <SubjectBlockView
              key={b.subjectId}
              block={b}
              first={i === 0}
              connected={connected}
            />
          ))}
        </div>
      )}
      <SubjectsLive />
      {/* The message a page left for Today, once (v2.3 D47). */}
      <TodayMessage />
    </div>
  )
}
