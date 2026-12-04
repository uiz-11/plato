// SSH to the server with the operator's own login, for `chatgpt:connect` and
// `npm run server`. Nothing is copied there (v1.2 FR-002).

/** `ssh` arguments that run `command` on `destination` through its shell. */
export function sshArgs(destination: string, command: string): string[] {
  return ["--", sshDestination(destination), command]
}

/** `destination`, unless SSH would read it as an option. */
export function sshDestination(destination: string): string {
  if (!destination || destination.startsWith("-"))
    throw new Error(`Not an SSH destination: "${destination}"`)
  return destination
}
