// What the model returns for each task (plan: Shared course builder). Every
// field is required, so the schemas work as strict structured outputs;
// optional values are nullable. Gates check meaning, not just shape.

import { z } from "zod"

import { POLICIES } from "@/lib/content/schema"

const Text = z.string().trim().min(1)
const Id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
const QId = z.enum(["q1", "q2", "q3", "q4", "q5"])

/** Key questions: the questions, policies, and the build decision. */
export const KeyQuestionsOut = z.strictObject({
  decision: z.enum(["build", "decline"]),
  /** One plain sentence; shown to the learner when declining. */
  reason: Text,
  title: Text,
  /** Minutes the learner asked for, or null for the default. */
  timeBudgetMinutes: z.number().int().positive().nullable(),
  questions: z.array(Text),
  policies: z.array(z.enum(POLICIES)),
})
export type KeyQuestionsOut = z.infer<typeof KeyQuestionsOut>

/** Scope: the outline the Write stage must follow. */
export const ScopeOut = z.strictObject({
  kind: z.enum(["standard", "mini"]),
  slug: Id,
  coverLabel: Text,
  modules: z.array(
    z.strictObject({
      id: Id,
      title: Text,
      lessons: z.array(
        z.strictObject({
          id: Id,
          title: Text,
          minutes: z.number().positive(),
          keyQuestions: z.array(QId),
          concepts: z.array(z.strictObject({ id: Id, statement: Text })),
        })
      ),
    })
  ),
  outOfScope: Text,
  policyNote: Text.nullable(),
})
export type ScopeOut = z.infer<typeof ScopeOut>

const SOURCE_DATE =
  "The date the page shows, as YYYY, YYYY-MM or YYYY-MM-DD. Never words such as n.d. or unknown: leave out a page with no date."

/** Research: proposed sources, before code fetches them. */
export const SourcesOut = z.strictObject({
  sources: z.array(
    z.strictObject({
      url: Text,
      title: Text,
      publisher: Text,
      // Strict outputs drop `pattern`, so the description carries the
      // format to the model (issue #62).
      date: z
        .string()
        .regex(
          /^\d{4}(-\d{2}(-\d{2})?)?$/,
          "must be YYYY, YYYY-MM or YYYY-MM-DD"
        )
        .describe(SOURCE_DATE),
      /** For contested topics: the position the source argues. */
      position: Text.nullable(),
      keyQuestions: z.array(QId),
    })
  ),
  /** Learner-named sources not used, each with a one-line reason. */
  declined: z.array(z.strictObject({ url: Text, reason: Text })),
})
export type SourcesOut = z.infer<typeof SourcesOut>

/** Notes on one fetched source, each with a quote code finds in the page. */
export const NotesOut = z.strictObject({
  notes: z.array(
    z.strictObject({
      point: Text,
      /** Section or heading where the quote appears. */
      locator: Text,
      /** A short verbatim quote from the page. */
      quote: Text,
    })
  ),
})
export type NotesOut = z.infer<typeof NotesOut>

/** Claims of one lesson checked against one source's saved text. */
export const ClaimsOut = z.strictObject({
  claims: z.array(
    z.strictObject({
      claim: Text,
      verdict: z.enum(["confirmed", "unsupported", "labelled-uncertain"]),
      /** Verbatim supporting text from the source, or null. */
      quote: Text.nullable(),
      locator: Text,
    })
  ),
})
export type ClaimsOut = z.infer<typeof ClaimsOut>

/** A blind solver's answer: verdicts on options, or a fill-in answer. */
export const SolveOut = z.strictObject({
  verdicts: z.array(
    z.strictObject({
      option: Text,
      verdict: z.enum(["defensible", "indefensible"]),
      note: Text.nullable(),
    })
  ),
  answer: Text.nullable(),
})
export type SolveOut = z.infer<typeof SolveOut>

/** The editorial review of the whole course. */
export const ReviewOut = z.strictObject({
  findings: z.array(
    z.strictObject({
      area: z.enum(["consistency", "policy", "copyright"]),
      issue: Text,
      /** Null when the course must change. */
      resolution: Text.nullable(),
      /** The lesson that must change, or null for the course file. */
      lesson: Text.nullable(),
    })
  ),
})
export type ReviewOut = z.infer<typeof ReviewOut>

/**
 * The editorial review of one lesson or checkpoint: findings about it, and
 * factual errors it found in the module's other lessons (v1.2 D35).
 */
export const PartReviewOut = ReviewOut.extend({
  errors: z.array(z.strictObject({ lesson: Text, passage: Text, issue: Text })),
})
export type PartReviewOut = z.infer<typeof PartReviewOut>

/**
 * The same review when corrections are written (v1.5 D12): each error also
 * says what is right, which kept source says so and which exercises of that
 * lesson it affects. A strict structured output cannot make a field optional,
 * so this is a second output beside `PartReviewOut`, not a field of it.
 */
export const PartReviewCorrectionsOut = ReviewOut.extend({
  errors: z.array(
    z.strictObject({
      lesson: Text,
      passage: Text,
      issue: Text,
      right: Text,
      source: Text,
      exercises: z.array(Text),
    })
  ),
})
export type PartReviewCorrectionsOut = z.infer<typeof PartReviewCorrectionsOut>

/** The kept source list, as the Research gate passes it on. */
export interface KeptSource {
  id: string
  url: string
  title: string
  publisher: string
  date: string
  position: string | null
  keyQuestions: string[]
  learnerNamed: boolean
  /** Workspace path of the fetched page text: the claim-check evidence. */
  textPath: string
  notesPath: string
}
