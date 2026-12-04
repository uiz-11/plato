// The green-commit check of `npm run server -- deploy` (spec FR-005; plan:
// Green commits). T005 implements it with `gh api`; until then it refuses.
// With PLATO_TEST_HOOKS=1 the deploy drill replaces it (tasks T002): there is
// no CI to ask about fixture commits, so the named commit counts as green.

export type GreenCheck =
  /** Deploy this commit. */
  | { ok: true; commit: string }
  /** *Refused*: nothing changed. */
  | { ok: false; reason: string }

/** The commit to deploy: `commit`, or the newest green one when undefined. */
export async function greenCommit(
  commit: string | undefined,
  env: Partial<Record<string, string>> = process.env
): Promise<GreenCheck> {
  if (env.PLATO_TEST_HOOKS === "1")
    return commit
      ? { ok: true, commit }
      : {
          ok: false,
          reason:
            "With PLATO_TEST_HOOKS=1 the CI check is off, so name the commit.",
        }
  return { ok: false, reason: "The CI check is not implemented yet (T005)." }
}
