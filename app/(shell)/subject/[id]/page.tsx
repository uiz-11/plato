import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { SubjectMenu } from "@/components/plato/subject-menu"
import {
  SubjectOpener,
  SubjectsLive,
} from "@/components/plato/tutor/subject-block"
import { BlockAction, BlockWords } from "@/components/plato/tutor/subject-view"
import { requireLearner } from "@/lib/auth/learner"
import { getSubjectPage } from "@/lib/dal/subjects"
import { words } from "@/lib/words"
import { withoutChevron } from "@/lib/words/format"
import { keepEnd, Nowrap, splitDots } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"
import { getLanguage } from "@/lib/words/saved"

// A subject's tab title is its own name, "New subject" until it has one (D27).
export async function generateMetadata(
  props: PageProps<"/subject/[id]">
): Promise<Metadata> {
  const { id } = await props.params
  const w = words(getLanguage())
  const data = getSubjectPage(id)
  if (!data) return { title: { absolute: w["tabTitle.pageNotFoundPlato"] } }
  return {
    title: {
      absolute: w["tabTitle.subject"](
        data.block.name ?? w["lesson.newSubject"]
      ),
    },
  }
}

// The subject's page: its outline, its notes, and at the bottom the bar with
// the block's words and button (wireframes D; decisions D80, D84, D88).
export const dynamic = "force-dynamic"

export default async function SubjectPage(props: PageProps<"/subject/[id]">) {
  await requireLearner()
  const { id } = await props.params
  const data = getSubjectPage(id)
  if (!data) notFound()
  const { block } = data
  const w = words(getLanguage())
  const name = block.name ?? w["lesson.newSubject"]
  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-4 md:p-6">
        <header className="flex flex-col gap-0.5">
          <Link
            href="/"
            className="relative inline-flex h-6 max-w-full items-center gap-0.5 self-start rounded-sm text-sm text-muted-foreground focus-ring before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-['']"
          >
            <ChevronLeftIcon aria-hidden className="-ml-1 size-4 shrink-0" />
            {withoutChevron(w["subject.backToday"])}
          </Link>
          <div className="flex items-center justify-between gap-3">
            <h1
              lang={langOf(name)}
              className="min-w-0 truncate text-lg font-semibold"
            >
              {name}
            </h1>
            <SubjectMenu
              id={id}
              name={name}
              about={w["subject.itsOutlineLessonsNotes"]}
              page={`/subject/${id}`}
              list="/"
              // The row stays the title's 28 px high (wireframes A).
              className="-my-2 size-11 md:-my-0.5 md:size-8"
            />
          </div>
        </header>
        {data.points.length > 0 && (
          <section aria-labelledby="outline" className="flex flex-col gap-2">
            <h2 id="outline" className="text-sm font-semibold">
              {keepEnd(w["subject.outline"])}
            </h2>
            <ol data-slot="outline" className="flex flex-col gap-1">
              {data.points.map((p, i) => (
                <li
                  key={p.id}
                  data-taught={p.taught || undefined}
                  className="flex items-start gap-2 text-sm leading-relaxed"
                >
                  <span className="inline-flex w-4 shrink-0 justify-center pt-[3px]">
                    {p.taught && (
                      <CheckIcon
                        aria-label={w["names.taught"]}
                        className="size-4"
                      />
                    )}
                  </span>
                  <span lang={langOf(p.text)}>
                    {i + 1}. {keepEnd(p.text)}
                  </span>
                </li>
              ))}
            </ol>
            {data.leftOut && (
              <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
                {keepEnd(w["lesson.leavingOut"](data.leftOut))}
              </p>
            )}
          </section>
        )}
        <section aria-labelledby="notes" className="flex flex-col gap-2">
          <h2 id="notes" className="text-sm font-semibold">
            {keepEnd(w["subject.notes"])}
          </h2>
          {data.notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {w["subject.noNotesYet"]}
            </p>
          ) : (
            <ul data-slot="notes" className="flex flex-col">
              {data.notes.map((n) => (
                <li key={n.lessonId}>
                  <Link
                    href={`/subject/${id}/${n.saved ? "note" : "page"}/${n.lessonId}`}
                    className="flex min-h-11 items-center justify-between gap-3 rounded-sm border-b py-3 focus-ring"
                  >
                    <span className="flex flex-col">
                      <span
                        lang={n.title === null ? undefined : langOf(n.title)}
                        className="text-sm leading-relaxed font-semibold"
                      >
                        {keepEnd(n.title ?? w["subject.lesson3"](n.number))}
                      </span>
                      <span className="text-[13px] leading-5 text-muted-foreground">
                        {n.saved ? (
                          splitDots(w["subject.lessonDay"](n.number, n.when))
                        ) : (
                          <>
                            <Nowrap>{w["subject.lesson3"](n.number)}</Nowrap>
                            {" · "}
                            {n.failed
                              ? w["subject.noteNotFinished"]
                              : w["subject.yourTutorIsWritingThis"]}
                          </>
                        )}
                      </span>
                    </span>
                    <ChevronRightIcon aria-hidden className="size-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div
        data-slot="subject-bar"
        className="sticky bottom-[calc(var(--phone-tabs-h)+1px+env(safe-area-inset-bottom))] border-t bg-background md:bottom-0"
      >
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-4 py-4 md:px-6">
          <BlockWords block={block} where="bar" />
          <BlockAction block={block} first connected={data.connected} />
        </div>
      </div>
      <SubjectOpener subjectId={id} />
      <SubjectsLive />
    </div>
  )
}
