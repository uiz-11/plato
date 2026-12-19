"use client"

import { useState, useTransition } from "react"
import { unstable_rethrow } from "next/navigation"
import { toast } from "sonner"

import { connectChatGPT } from "@/app/actions/settings"

export type ConnectRequest =
  | { kind: "new" }
  | { kind: "account"; registrationId: string }
  | { kind: "allow" }
  | { kind: "reconnect" }

/**
 * Starts a connection: opens ChatGPT, or on a server install opens the
 * connect-from-your-computer panel instead (FR-005).
 */
export function useConnect(
  onSwitched?: () => void,
  returnTo?: "/settings" | "/settings/connections"
) {
  const [pending, startTransition] = useTransition()
  const [serverOpen, setServerOpen] = useState(false)

  function connect(req: ConnectRequest) {
    startTransition(async () => {
      let result
      try {
        result = await connectChatGPT(returnTo ? { ...req, returnTo } : req)
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't start connecting to ChatGPT. Try again.")
        return
      }
      if (result.status === "redirect") window.location.assign(result.url)
      else if (result.status === "server") setServerOpen(true)
      else onSwitched?.()
    })
  }

  return { connect, pending, serverOpen, setServerOpen }
}
