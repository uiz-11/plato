import { CHATGPT_SETTINGS_URL } from "@/lib/chatgpt/provider"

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
  return (
    <div data-slot="server-connect" className="flex flex-col gap-2 text-sm">
      {!inDialog && <h3 className="font-medium">Connect from your computer</h3>}
      <p className="text-muted-foreground">
        ChatGPT can&apos;t return to a server, so sign in on your computer and
        send the session here. From your Plato folder on your computer, run:
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">
        <code>{serverCommand(hostname)}</code>
      </pre>
      <p className="text-muted-foreground">
        ChatGPT can&apos;t show usage or revoke access for this server
        separately. To remove access, disconnect here, then remove Plato in{" "}
        <a
          href={CHATGPT_SETTINGS_URL}
          target="_blank"
          rel="noreferrer"
          className="rounded-sm text-foreground underline underline-offset-4 focus-ring"
        >
          ChatGPT settings
          <span className="sr-only"> (opens ChatGPT)</span>
        </a>
        .
      </p>
    </div>
  )
}
