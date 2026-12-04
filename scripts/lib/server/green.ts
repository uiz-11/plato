// The green-commit check of `npm run server -- deploy` (spec FR-005; plan:
// Green commits). T005 implements it with `gh api`; until then it refuses.
// With PLATO_TEST_HOOKS=1 the deploy drill replaces it (tasks T002): there is
// no CI to ask about fixture commits, so the named commit counts as green.
// The drill runs on the server itself, so the override refuses --host: a
// variable left set from tests never skips CI for a deploy over SSH.

export type GreenCheck =
  /** Deploy this commit; `override` when PLATO_TEST_HOOKS=1 skipped CI. */
  | { ok: true; commit: string; override?: true }
  /** *Refused*: nothing changed. */
  | { ok: false; reason: string }

/** The commit to deploy: `commit`, or the newest green one when undefined. */
export async function greenCommit(
  commit: string | undefined,
  opts: { host?: string; env?: Partial<Record<string, string>> } = {}
): Promise<GreenCheck> {
  const { host, env = process.env } = opts
  if (env.PLATO_TEST_HOOKS === "1") {
    if (host !== undefined)
      return {
        ok: false,
        reason:
          "PLATO_TEST_HOOKS=1 turns the CI check off, which only the local deploy drill may do. Unset it to deploy with --host.",
      }
    return commit
      ? { ok: true, commit, override: true }
      : {
          ok: false,
          reason:
            "With PLATO_TEST_HOOKS=1 the CI check is off, so name the commit.",
        }
  }
  return { ok: false, reason: "The CI check is not implemented yet (T005)." }
}
