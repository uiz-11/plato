"use client"

import { useState, useTransition } from "react"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import { NO_BUILD } from "@/lib/builds/edit-offer"

import { RequestDeleteDialog } from "../request-delete-dialog"
import { useEditRequest } from "./edit-request"
import { useStartBuild } from "./start-build"

/**
 * ⋯ on a *Not started* request (WF-C1): **Build course**, an AI entry point
 * (FR-006), **Edit request…** (v1.5 B4) and **Delete request…** (v1.4 C9),
 * each in its own group. A connection problem opens the same dialog as New
 * request (WF-B2).
 */
export function RequestMenu({
  requestId,
  text,
  connected,
}: {
  requestId: string
  /** Quoted in **Delete request…**'s dialog (v1.4 C9). */
  text: string
  /** Shows whose plan Build course uses (FR-005). */
  connected: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [deleting, setDeleting] = useState(false)
  const { handle, dialogs } = useStartBuild()
  const edit = useEditRequest()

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
          <DropdownMenuItem className="min-h-11 md:min-h-8" onClick={build}>
            Build course
          </DropdownMenuItem>
          {connected && <PlanUsage className="px-2 py-1.5" />}
          <DropdownMenuSeparator />
          {/* B4: Save only; a request with no build has none to rebuild
              (table B, D43). */}
          <DropdownMenuItem
            className="min-h-11 md:min-h-8"
            onClick={() =>
              edit.open({ requestId, text, seen: NO_BUILD, offer: "save" })
            }
          >
            Edit request…
          </DropdownMenuItem>
          {/* v1.4 C9: after a divider, in red. */}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="min-h-11 md:min-h-8"
            variant="destructive"
            onClick={() => setDeleting(true)}
          >
            Delete request…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
      {edit.dialog}
      <RequestDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        deletion={{ requestId, text, hasBuild: false, building: false }}
      />
    </>
  )
}
