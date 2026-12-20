/** What a line is, as the wireframes' B names it; the writing rules differ (FR-005). */
export const KINDS = [
  "Button",
  "Title",
  "State",
  "Message",
  "Sentence",
] as const
export type Kind = (typeof KINDS)[number]

/** A fixed line. */
export interface Line {
  kind: Kind
  en: string
  zh: string
}

/** A line with a number, a title or a day in it; `samples` are what the wireframes show. */
export interface Fn<A extends unknown[] = never[]> {
  kind: Kind
  en: (...a: A) => string
  zh: (...a: A) => string
  samples: A[]
}

/** Any line, for code that walks the list. */
export type Entry =
  | Line
  | {
      kind: Kind
      en: (...a: never[]) => string
      zh: (...a: never[]) => string
      samples: unknown[][]
    }

export const line = (kind: Kind, en: string, zh: string): Line => ({
  kind,
  en,
  zh,
})

export const fn = <A extends unknown[]>(
  kind: Kind,
  en: (...a: A) => string,
  zh: (...a: A) => string,
  samples: A[]
): Fn<A> => ({ kind, en, zh, samples })
