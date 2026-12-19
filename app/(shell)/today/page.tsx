import type { Metadata } from "next"
import Link from "next/link"

import { SubjectsLive } from "@/components/plato/tutor/subject-block"
import { SubjectBlockView } from "@/components/plato/tutor/subject-view"
import { subjectWords as W } from "@/components/plato/tutor/words"
import { buttonVariants } from "@/components/ui/button"
import { requireLearner } from "@/lib/auth/learner"
import { getToday } from "@/lib/dal/subjects"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Today" }

// Today's v2 blocks (wireframes C; decisions D80 to D87). Nothing links here:
// T011 shows them at `/` and removes this address.
export const dynamic = "force-dynamic"

export default async function TodayV2Page() {
  await requireLearner()
  const { blocks, connected } = getToday()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold md:text-3xl">{W.today}</h1>
      {blocks.length === 0 ? (
        // No subject yet (C3): Start does the same as + (wireframes C).
        <section className="flex flex-col items-start">
          <h2 className="text-lg font-semibold">{W.noSubject}</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {W.noSubjectSub}
          </p>
          <Link
            href="/lesson/new"
            className={cn(buttonVariants(), "mt-4 h-11 px-4 md:h-9")}
          >
            {W.start}
          </Link>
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
    </div>
  )
}
