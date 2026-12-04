// Arguments of `npm run server` (docs/v1.2/plan.md: Command and transport).
// Only fixed words reach the server: no secret is ever an argument (FR-017).

export const USAGE =
  "usage: npm run server -- <deploy [commit] | set <passcode|cookie-secret|time-zone> | status> [--host <[user@]server>]"

const SETTINGS = ["passcode", "cookie-secret", "time-zone"]
const COMMIT = /^[0-9a-f]{7,40}$/i

/** The server script's arguments and the SSH host, or null for bad usage. */
export function parse(
  argv: string[]
): { host?: string; args: string[] } | null {
  let host: string | undefined
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--host" && argv[i + 1] && host === undefined)
      host = argv[++i]
    else if (argv[i].startsWith("-")) return null
    else words.push(argv[i])
  }
  const [command, arg, ...rest] = words
  if (rest.length) return null
  if (command === "deploy" && (arg === undefined || COMMIT.test(arg)))
    return { host, args: arg ? [command, arg.toLowerCase()] : [command] }
  if (command === "set" && arg !== undefined && SETTINGS.includes(arg))
    return { host, args: [command, arg] }
  if (command === "status" && arg === undefined)
    return { host, args: [command] }
  return null
}
