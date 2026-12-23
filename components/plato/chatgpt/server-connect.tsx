"use client"

import { useWords } from "@/components/plato/words"
import { CHATGPT_SETTINGS_URL } from "@/lib/chatgpt/provider"
import { aroundLink } from "@/lib/words/link"
import { keepEnd } from "@/lib/words/fit"

// Plato on a server (spec FR-005, Assumptions; WF-A4): ChatGPT returns only to
// the browser's machine, so the learner signs in on their computer and
// transfers the session with the connect command (T013).

export function serverCommand(hostname: string): string {
  return `npm run chatgpt:connect -- ${hostname || "<server>"}`
}

/** How to connect a server install, inline in Settings or in a dialog. */
export function ServerConnect({
  hostname,
  inDialog = false,
}: {
  hostname: string
  /** The dialog supplies the title. */
  inDialog?: boolean
}) {
  const w = useWords()
  const [before, after] = aroundLink(
    w["connections.chatgptCantShowUsageOr"],
    w["connections.chatgptSettings"]
  )
  return (
    <div data-slot="server-connect" className="flex flex-col gap-2 text-sm">
      {!inDialog && (
        <h3 className="font-medium">
          {keepEnd(w["connections.connectFromYourComputer"])}
        </h3>
      )}
      <p className="text-muted-foreground">
        {w["connections.chatgptCantReturnToA"]}
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">
        <code>{serverCommand(hostname)}</code>
      </pre>
      <p className="text-muted-foreground">
        {before}
        <a
          href={CHATGPT_SETTINGS_URL}
          target="_blank"
          rel="noreferrer"
          className="rounded-sm text-foreground underline underline-offset-4 focus-ring"
        >
          {w["connections.chatgptSettings"]}
          <span className="sr-only"> {w["names.opensChatgpt"]}</span>
        </a>
        {after}
      </p>
    </div>
  )
}
