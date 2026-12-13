"use client"

import { deleteRequest } from "@/app/actions/delete"
import {
  REQUEST_BUILD_LINE,
  REQUEST_FAILED,
  REQUEST_TITLE,
  REQUEST_TOAST,
  requestBody,
  type RequestDeletion,
} from "@/lib/courses/delete-copy"

import { DeleteDialog } from "./delete-dialog"

/**
 * **Delete request…**'s confirm (v1.4 C8, C9; D51): the request's full text
 * quoted under the title, then what goes, and the build line while its build
 * is queued, running or paused.
 */
export function RequestDeleteDialog({
  open,
  onOpenChange,
  deletion,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  deletion: RequestDeletion
}) {
  return (
    <DeleteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={REQUEST_TITLE}
      confirmLabel="Delete request"
      failedLine={REQUEST_FAILED}
      successToast={REQUEST_TOAST}
      remove={() => deleteRequest(deletion.requestId)}
    >
      <p className="break-words">“{deletion.text}”</p>
      <p className="mt-2">{requestBody(deletion)}</p>
      {deletion.building && <p className="mt-2">{REQUEST_BUILD_LINE}</p>}
    </DeleteDialog>
  )
}
