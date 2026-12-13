"use client"

// **Rebuild from a step…** (v1.4 FR-006, FR-007; wireframes B5, B8;
// decisions D61, D62): the learner picks the step a new build starts from,
// and nothing is queued until they confirm.

import { useId, useRef, useState, useTransition } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { toast } from "sonner"

import { rebuildBuildFromStep } from "@/app/actions/requests"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import type { RebuildStage } from "@/lib/builder/types"
import { rebuildChoices, STAGE_LABELS } from "@/lib/builds/present"
import type { BuildDetail } from "@/lib/builds/view"

import { useStartBuild } from "./start-build"

const STALE = "This build changed. Check it and try again."

/**
 * Mounted only while open, so each opening starts from the build's own step
 * (D61).
 */
export function RebuildDialog({
  buildId,
  detail,
  keepsFiles,
  open,
  onOpenChange,
}: {
  buildId: string
  detail: Pick<BuildDetail, "stage" | "stages">
  /** The build's files are there, so later steps can be kept (D61). */
  keepsFiles: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { steps, chosen: initial } = rebuildChoices(detail, keepsFiles)
  const [chosen, setChosen] = useState<RebuildStage>(initial)
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const { handle, dialogs } = useStartBuild(
    undefined,
    "Try again from this page once the connection is fixed."
  )
  const chosenRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  function confirm() {
    const stage = chosen
    startTransition(async () => {
      try {
        const r = await rebuildBuildFromStep(buildId, stage)
        onOpenChange(false)
        if (r.ok || r.reason === "connection" || r.reason === "reserved") {
          handle(r)
          // A usage-limit dialog links to the new build itself.
          if (r.ok && !r.usageLimited) router.push(`/builds/${r.buildId}`)
        } else {
          // Ended, rebuilt or started over meanwhile (D42, D62).
          toast(STALE)
          router.refresh()
        }
      } catch (err) {
        unstable_rethrow(err)
        // The dialog stays open with its choice; nothing was written.
        toast.error("Couldn't reach Plato. Try again.")
      }
    })
  }

  return (
    <>
      {/* While the rebuild is sent, the learner cannot close it: it would
          look as if nothing happens, then open the new build anyway. */}
      <AlertDialog
        open={open}
        onOpenChange={(o) => {
          if (!o && pending) return
          onOpenChange(o)
        }}
      >
        <AlertDialogContent
          aria-labelledby={titleId}
          initialFocus={chosenRef}
          data-slot="rebuild-dialog"
          className="data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-md"
        >
          {/* Left-aligned on a phone too, as B8 draws it. */}
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle id={titleId}>
              Rebuild from which step?
            </AlertDialogTitle>
          </AlertDialogHeader>
          <RadioGroup
            aria-labelledby={titleId}
            value={chosen}
            onValueChange={(v) => setChosen(v as RebuildStage)}
            className="gap-1.5"
          >
            {steps.map((s) => (
              <label
                key={s.stage}
                data-stage={s.stage}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm has-data-checked:border-primary md:min-h-9"
              >
                <RadioGroupItem
                  value={s.stage}
                  ref={s.stage === initial ? chosenRef : undefined}
                />
                <span className="font-medium">{s.label}</span>
                <span className="text-muted-foreground">{s.text}</span>
              </label>
            ))}
          </RadioGroup>
          <p className="text-sm text-muted-foreground">
            This uses your ChatGPT plan again.
          </p>
          <AlertDialogFooter>
            <Button
              variant="outline"
              className="min-h-11 md:min-h-0"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Not now
            </Button>
            <Button
              className="min-h-11 md:min-h-0"
              disabled={pending}
              onClick={confirm}
            >
              Rebuild from {STAGE_LABELS[chosen]}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {dialogs}
    </>
  )
}
