// `PLATO_BUILDER_FIXTURE=<fixture id>` (test hooks only): the app's runner
// builds every request from that e2e fixture course with the builder
// evaluation's scripted model, in place of ChatGPT, so browser tests can
// follow a build to *Ready* through the real stages, display check and
// publication (tasks T009).

export const FIXTURE_IDS = ["leap-years", "how-encryption-works"] as const
export type FixtureId = (typeof FIXTURE_IDS)[number]

type Env = Record<string, string | undefined>

/** The fixture the runner builds from, or null for ChatGPT. */
export function builderFixture(env: Env = process.env): FixtureId | null {
  const id = env.PLATO_BUILDER_FIXTURE
  if (!id || env.PLATO_TEST_HOOKS !== "1") return null
  return (FIXTURE_IDS as readonly string[]).includes(id)
    ? (id as FixtureId)
    : null
}

/** A start-up problem when the hook is set where it may not be used. */
export function builderFixtureProblem(env: Env = process.env): string | null {
  const id = env.PLATO_BUILDER_FIXTURE
  if (!id) return null
  if (env.PLATO_TEST_HOOKS !== "1")
    return "PLATO_BUILDER_FIXTURE is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it."
  if (!(FIXTURE_IDS as readonly string[]).includes(id))
    return `PLATO_BUILDER_FIXTURE must be one of ${FIXTURE_IDS.join(", ")}, got "${id}"`
  return null
}
