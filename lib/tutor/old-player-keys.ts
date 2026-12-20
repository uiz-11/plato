// The player of v1.6 kept unsent answers and reading places in the browser:
// `plato:draft:` for the first two, `plato:short-check:` for ticks (v2 D134).
// v2 keeps its own under `plato.v2.`, which is not touched.

export const OLD_PLAYER_PREFIXES = ["plato:draft:", "plato:short-check:"]

/** Removes what the old player kept; returns how many keys went. */
export function clearOldPlayerKeys(
  storage: Pick<Storage, "length" | "key" | "removeItem">
): number {
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && OLD_PLAYER_PREFIXES.some((p) => key.startsWith(p)))
      keys.push(key)
  }
  for (const key of keys) storage.removeItem(key)
  return keys.length
}
