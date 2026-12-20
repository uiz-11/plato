// The two languages (v2.1 D7). A file of its own: the schema imports it, and
// drizzle-kit loads the schema in plain Node.
export const LANGUAGES = ["en", "zh"] as const
export type Language = (typeof LANGUAGES)[number]

/** A stored value the code knows; anything else reads as English (D7, D8). */
export function toLanguage(value: unknown): Language {
  return value === "zh" ? "zh" : "en"
}
