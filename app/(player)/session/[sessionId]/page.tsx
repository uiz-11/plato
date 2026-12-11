import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { unstable_rethrow } from "next/navigation"

import { renderContent } from "@/components/plato/content"
import { BeyondLesson, LessonBrief } from "@/components/plato/lesson-brief"
import { CheckpointUnit } from "@/components/plato/player/checkpoint-unit"
import {
  CourseComplete,
  SessionComplete,
} from "@/components/plato/player/end-screens"
import {
  GuessUnit,
  ReadUnit,
  WarmupUnit,
} from "@/components/plato/player/lesson-steps"
import { briefNodes, exerciseItem } from "@/components/plato/player/nodes"
import { PlayerFrame } from "@/components/plato/player/player-frame"
import { RecallExercises } from "@/components/plato/player/recall-exercises"
import { RecallUnit } from "@/components/plato/player/recall-unit"
import {
  ReviewBlock,
  type ReviewItem,
} from "@/components/plato/player/review-block"
import {
  ArrivalFocus,
  PlayerRuntimeProvider,
  UnitBoundary,
} from "@/components/plato/player/runtime"
import { StepsRow } from "@/components/plato/player/steps-row"
import { LiveUnit, LookBackLayer } from "@/components/plato/player/look-back"
// The look-back action renders these screens on demand; naming them here puts
// their client components in this page's client manifest.
import "@/components/plato/player/look-back-screens"
import { answeredAt } from "@/components/plato/player/logic"
import { summarizeLookBack } from "@/lib/dal/lookback"
import { getPlayerUnit, type PlayerView } from "@/lib/dal/player"

export const metadata: Metadata = { title: "Session" }

/**
 * The player (§8.4, WF-D to WF-G). The server owns the position: this page
 * renders the session's current unit with all its items, and the client
 * steps through it, recording each event in the background.
 */
export default async function SessionPage(
  props: PageProps<"/session/[sessionId]">
) {
  const { sessionId } = await props.params
  const view = await getPlayerUnit(sessionId)
  const { frame } = view
  // An extra: a list that cannot be read leaves the player without Previous,
  // not without the session.
  const lookBack = await summarizeLookBack(
    view.sessionId,
    answeredAt(view.expected)
  ).catch((error) => {
    unstable_rethrow(error)
    console.error(error)
    return { count: 0, steps: [] as string[] }
  })
  return (
    // Keyed by the session: the outbox and the clock belong to one session.
    <PlayerRuntimeProvider
      key={view.sessionId}
      sessionId={view.sessionId}
      activeMs={view.activeMs}
      lookBackCount={lookBack.count}
    >
      <PlayerFrame
        kind={view.kind}
        activeMs={view.activeMs}
        minutes={view.minutes}
        hideTimer={view.hideTimer}
        returnTo={view.returnTo}
        title={frame.title}
        subtitle={frame.subtitle}
        tag={frame.tag}
        timer={frame.timer}
        progress={
          frame.steps ? (
            <StepsRow {...frame.steps} lookable={lookBack.steps} />
          ) : undefined
        }
        skip={frame.skip && { ...frame.skip, expected: view.expected }}
        timeUp={frame.timeUp}
      >
        <UnitBoundary>
          {/* Keyed by the position too, so a refresh that finds the server
              elsewhere in the same unit (another tab) starts it afresh. */}
          <LiveUnit>
            <Unit
              key={`${view.unitKey}|${JSON.stringify(view.expected)}`}
              view={view}
            />
            <ArrivalFocus
              key={`focus|${view.unitKey}|${JSON.stringify(view.expected)}`}
            />
          </LiveUnit>
          <LookBackLayer />
        </UnitBoundary>
      </PlayerFrame>
    </PlayerRuntimeProvider>
  )
}

function Unit({ view }: { view: PlayerView }) {
  const { unit } = view
  switch (unit.kind) {
    case "reviews": {
      const items = unit.items.map((item): ReviewItem => {
        const ctx = { courseId: item.courseId, surface: "player" as const }
        return item.version.kind === "prompt"
          ? {
              kind: "prompt",
              courseTitle: item.courseTitle,
              courseId: item.courseId,
              conceptId: item.conceptId,
              prompt: renderContent(item.version.prompt, ctx),
              answer: renderContent(item.version.answer, ctx),
              draftKey: item.version.draftKey,
            }
          : {
              kind: "exercise",
              courseId: item.courseId,
              courseTitle: item.courseTitle,
              conceptId: item.conceptId,
              ...exerciseItem(item.courseId, item.version),
            }
      })
      return (
        <ReviewBlock
          items={items}
          index={unit.index}
          answered={unit.answered}
          briefs={briefNodes(unit.briefs)}
          drafts={unit.drafts}
          answeredAt={unit.answeredAt}
        />
      )
    }
    case "warmup": {
      const ctx = { courseId: unit.courseId, surface: "player" as const }
      return (
        <WarmupUnit
          lessonId={unit.lessonId}
          pickingUp={unit.pickingUp}
          sourceNumber={unit.sourceNumber}
          prompts={unit.prompts.map((p) => ({
            prompt: renderContent(p.prompt, ctx),
            answer: renderContent(p.answer, ctx),
            draftKey: p.draftKey,
          }))}
          drafts={unit.drafts}
          answeredAt={unit.answeredAt}
          index={unit.index}
        />
      )
    }
    case "guess": {
      const ctx = { courseId: unit.courseId, surface: "player" as const }
      return (
        <GuessUnit
          lessonId={unit.lessonId}
          pickingUp={unit.pickingUp}
          guesses={unit.guesses.map((g) => ({
            id: g.id,
            prompt: renderContent(g.prompt, ctx),
            options: g.options.map((o) => ({
              id: o.id,
              text: renderContent(o.text, ctx),
            })),
          }))}
          index={unit.index}
        />
      )
    }
    case "read":
      return (
        <ReadUnit
          lessonId={unit.lessonId}
          pickingUp={unit.pickingUp}
          readMinutes={unit.readMinutes}
          kind={view.kind}
          minutes={view.minutes}
          placeKey={unit.placeKey}
          place={unit.place}
        >
          <LessonBrief brief={unit.brief} sections />
          <BeyondLesson beyond={unit.beyond} courseId={unit.courseId} />
        </ReadUnit>
      )
    case "recall-exercises":
      return (
        <RecallExercises
          lessonId={unit.lessonId}
          pickingUp={unit.pickingUp}
          stage={unit.stage}
          lessonLabel={unit.lessonLabel}
          boards={unit.boards}
          boardIndex={unit.boardIndex}
          complete={unit.complete}
          items={unit.items.map((item) => exerciseItem(unit.courseId, item))}
          index={unit.index}
          answered={unit.answered}
          briefs={briefNodes(unit.briefs)}
          drafts={unit.drafts}
        />
      )
    case "recall-write-tick":
      return (
        <RecallUnit
          lessonId={unit.lessonId}
          phase={unit.phase}
          pickingUp={unit.pickingUp}
          draftKey={unit.draftKey}
          draft={unit.draft}
          written={unit.written}
          concepts={unit.concepts}
          exercises={unit.exercises}
        />
      )
    case "summary":
      return (
        <SessionComplete
          line={unit.line}
          confetti={unit.confetti}
          keepGoing={unit.keepGoing}
          returnTo={view.returnTo}
        />
      )
    case "checkpoint":
      return (
        <CheckpointUnit
          moduleId={unit.moduleId}
          lessons={unit.lessons}
          total={unit.total}
          items={unit.items.map((item) => exerciseItem(unit.courseId, item))}
          index={unit.index}
          answered={unit.answered}
          briefs={briefNodes(unit.briefs)}
          drafts={unit.drafts}
          mastery={unit.mastery}
          kind={view.kind}
          minutes={view.minutes}
        />
      )
    case "course-complete":
      return (
        <CourseComplete
          line={unit.line}
          keyQuestions={unit.keyQuestions}
          exited={unit.exited}
          returnTo={view.returnTo}
        />
      )
  }
}
