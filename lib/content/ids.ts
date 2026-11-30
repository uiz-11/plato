// Course ids (v1.1 plan, In-app publication). Learner progress is keyed by
// course id, and two parties mint them without seeing each other: the
// operator, whose courses are deployed, and the app, which publishes the
// courses it builds on the learner's server. Both append a random suffix to a
// readable slug, `tides-7f3k`, so their ids do not collide in practice. The
// app also checks the deployed catalog when it publishes, and the catalog
// rejects an id in both roots.
//
// No `server-only`: `course:publish` runs in plain Node.

import { randomInt } from "node:crypto"

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

/**
 * `-` then four characters: a digit first and at least one letter, so a
 * natural ending such as `-1984` or `-2024` never passes for a suffix.
 */
const SUFFIX = /-[0-9](?=[a-z0-9]{0,2}[a-z])[a-z0-9]{3}$/

/** `id` without its random suffix, if it has one. */
export function idSlug(id: string): string {
  return id.replace(SUFFIX, "")
}

/** Whether `id` ends with a random suffix. */
export function hasIdSuffix(id: string): boolean {
  return SUFFIX.test(id)
}

/**
 * `slug` with a fresh random suffix that is not in `taken`. `random(n)`
 * returns an integer in [0, n); tests pass a fixed sequence.
 */
export function withIdSuffix(
  slug: string,
  taken: ReadonlySet<string> = new Set(),
  random: (n: number) => number = randomInt
): string {
  for (;;) {
    let suffix = String(random(10))
    for (let i = 0; i < 3; i++) suffix += ALPHABET[random(ALPHABET.length)]
    const id = `${slug}-${suffix}`
    if (hasIdSuffix(id) && !taken.has(id)) return id
  }
}
