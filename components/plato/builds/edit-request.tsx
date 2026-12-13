"use client"

// **Edit request…** and its dialog (v1.5 FR-005, FR-006; wireframes B1–B6;
// decisions D41–D47, D51–D60). One dialog for the build page's ⋯ and the
// *Not started* tile's ⋯. Whether saving also rebuilds depends on the
// build's state (table B), so the button and the plan line follow it.

import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  useTransition,
} from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { toast } from "sonner"

import { editRequest } from "@/app/actions/requests"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  editOffer,
  type EditOffer,
  type EditSeen,
} from "@/lib/builds/edit-offer"

import { useStartBuild } from "./start-build"

/** B6: the build changed while the dialog was open (FR-006). */
export const EDIT_CHANGED = "This build changed, so nothing was saved."
/** v1.4 B5's plan line, word for word (B2). */
export const PLAN_AGAIN = "This uses your ChatGPT plan again."

/** What one opening of the dialog is about. */
export interface EditTarget {
  requestId: string
  /** The saved text, which the box starts with. */
  text: string
  /** What the page rendered (D41), sent back with the save. */
  seen: EditSeen
  offer: EditOffer
}

const HostCtx = createContext<((t: EditTarget) => void) | null>(null)

/**
 * Keeps the dialog open while the ⋯ that opened it unmounts (D52): a
 * *Not started* tile becomes a build tile when a build starts in another
 * tab, and the dialog must stay to show B6 with the learner's text.
 */
export function EditRequestHost({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<{ t: EditTarget; n: number } | null>(
    null
  )
  return (
    <HostCtx.Provider
      value={(t) => setTarget((p) => ({ t, n: (p?.n ?? 0) + 1 }))}
    >
      {children}
      {target && (
        // Mounted only while open, so each opening starts from the saved text.
        <EditRequestDialog
          key={target.n}
          target={target.t}
          onClose={() => setTarget(null)}
        />
      )}
    </HostCtx.Provider>
  )
}

/** Opens the dialog in the shell's host, or one of its own outside it. */
export function useEditRequest() {
  const host = useContext(HostCtx)
  const [local, setLocal] = useState<{ t: EditTarget; n: number } | null>(null)
  const open = (t: EditTarget) => {
    if (host) host(t)
    else setLocal((p) => ({ t, n: (p?.n ?? 0) + 1 }))
  }
  const dialog = local && (
    <EditRequestDialog
      key={local.n}
      target={local.t}
      onClose={() => setLocal(null)}
    />
  )
  return { open, dialog }
}

function EditRequestDialog({
  target,
  onClose,
}: {
  target: EditTarget
  onClose: () => void
}) {
  const router = useRouter()
  const [text, setText] = useState(target.text)
  const [seen, setSeen] = useState(target.seen)
  // Null once the build's new state offers no edit (B6: only Close).
  const [offer, setOffer] = useState<EditOffer | null>(target.offer)
  const [error, setError] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const [pending, startTransition] = useTransition()
  const box = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()
  const errorId = useId()
  const { handle } = useStartBuild(
    undefined,
    "Try again from this page once the connection is fixed."
  )

  // FR-006: unchanged text after trimming saves nothing.
  const differs = text.trim() !== target.text.trim()

  function close() {
    if (pending) return
    onClose()
  }

  function save() {
    const rebuild = offer === "rebuild"
    startTransition(async () => {
      try {
        const r = await editRequest(target.requestId, text, seen, rebuild)
        if (r.ok) {
          onClose()
          if (r.buildId) {
            handle({
              ok: true,
              buildId: r.buildId,
              usageLimited: r.usageLimited,
            })
            // A usage-limit dialog links to the new build itself.
            if (!r.usageLimited) router.push(`/builds/${r.buildId}`)
          } else router.refresh()
          return
        }
        switch (r.reason) {
          case "invalid":
            // B5: New request's own message, under the box.
            setError(r.error)
            break
          case "changed":
            // B6: nothing saved; the text stays and the button follows the
            // new state (D53).
            setChanged(true)
            setError(null)
            if (r.now) {
              setSeen(r.now)
              setOffer(editOffer(r.now, false))
            } else setOffer(null)
            break
          case "rebuild":
            // Save on a state that now needs a rebuild: never starts one.
            setChanged(true)
            setError(null)
            setOffer("rebuild")
            break
          case "not_offered":
            setChanged(true)
            setError(null)
            setOffer(null)
            break
          case "connection":
            // Keeps the dialog, which holds typing (D54).
            toast.error(
              "Nothing was saved. Fix your ChatGPT connection in Settings, then try again."
            )
            break
          case "unchanged":
            onClose()
            break
        }
        router.refresh()
      } catch (err) {
        unstable_rethrow(err)
        // The dialog stays open with the text; nothing was written.
        toast.error("Couldn't reach Plato. Try again.")
      }
    })
  }

  const message = error ?? (changed ? EDIT_CHANGED : null)

  return (
    <AlertDialog
      open
      onOpenChange={(o) => {
        if (!o) close()
      }}
    >
      <AlertDialogContent
        aria-labelledby={titleId}
        initialFocus={box}
        data-slot="edit-request-dialog"
        // B2's 460 px; on a phone the dialog scrolls so its buttons can be
        // reached with the keyboard up (B3).
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-[460px]"
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle id={titleId}>Edit request</AlertDialogTitle>
        </AlertDialogHeader>
        <div className="flex flex-col gap-2">
          <Textarea
            ref={box}
            aria-labelledby={titleId}
            value={text}
            onFocus={(e) => {
              // B2: focus starts at the end of the text.
              const end = e.currentTarget.value.length
              e.currentTarget.setSelectionRange(end, end)
            }}
            onChange={(e) => {
              setText(e.target.value)
              // B5: gone on the next keystroke, as on New request.
              if (error) setError(null)
            }}
            // Grows with the text up to half the screen, then scrolls (B3).
            className="max-h-[50dvh] min-h-24 overflow-y-auto"
            aria-invalid={error ? true : undefined}
            aria-describedby={message ? errorId : undefined}
          />
          {message && (
            <p
              id={errorId}
              role="alert"
              data-slot="edit-request-message"
              className="text-sm text-destructive"
            >
              {message}
            </p>
          )}
          {offer === "rebuild" && (
            <p className="text-sm text-muted-foreground">{PLAN_AGAIN}</p>
          )}
        </div>
        {/* Below sm the buttons stack full width, the action on top (B3). */}
        <AlertDialogFooter>
          <Button
            variant="outline"
            className="min-h-11 md:min-h-0"
            disabled={pending}
            onClick={close}
          >
            {offer ? "Not now" : "Close"}
          </Button>
          {offer && (
            <Button
              className="min-h-11 md:min-h-0"
              disabled={pending || !differs}
              onClick={save}
            >
              {offer === "rebuild" ? "Save and rebuild" : "Save"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
