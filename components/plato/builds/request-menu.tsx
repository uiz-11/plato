"use client"

import { useTransition } from "react"
import { EllipsisIcon } from "lucide-react"
import { unstable_rethrow } from "next/navigation"
import { toast } from "sonner"

import { buildRequest } from "@/app/actions/requests"
import { PlanUsage } from "@/components/plato/chatgpt/brand"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import { useStartBuild } from "./start-build"

/**
 * ⋯ on a *Not started* request (WF-C1): **Build course**, an AI entry point
 * (FR-006). Unavailable while the operator holds the request (FR-022). A
 * connection problem opens the same dialog as New request (WF-B2).
 */
export function RequestMenu({
  requestId,
  reserved,
  connected,
}: {
  requestId: string
  reserved: boolean
  /** Shows whose plan Build course uses (FR-005). */
  connected: boolean
}) {
  const [pending, startTransition] = useTransition()
  const { handle, dialogs } = useStartBuild()

  function build() {
    startTransition(async () => {
      try {
        handle(await buildRequest(requestId))
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't reach Plato. Your request is saved. Try again.")
      }
    })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              disabled={pending}
              aria-label="Request actions"
              className="absolute top-1 right-1 size-11 md:size-8"
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem
            className="min-h-11 md:min-h-8"
            disabled={reserved}
            onClick={build}
          >
            Build course
          </DropdownMenuItem>
          {connected && <PlanUsage className="px-2 py-1.5" />}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  )
}
