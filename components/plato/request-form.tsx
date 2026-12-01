"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { unstable_rethrow, useRouter } from "next/navigation"

import { createRequest } from "@/app/actions/requests"
import { useStartBuild } from "@/components/plato/builds/start-build"
import { PlanUsage } from "@/components/plato/chatgpt/brand"
import { Button, buttonVariants } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  CONNECTION_STATE_LABEL,
  type ConnectionState,
} from "@/lib/chatgpt/state"
import { cn } from "@/lib/utils"

/**
 * New request (§9.4, v1.1 WF-B1): one free-text box and no follow-up
 * questions. **Build course** saves the request and, while *Connected*,
 * starts or queues its build, then returns to Today with a toast. Otherwise
 * a dialog says the request is saved and points to Settings (WF-B2, FR-007).
 * **Cancel** returns without sending. The length limits are checked by the
 * action, which answers with an inline error.
 */
export function RequestForm({ connection }: { connection: ConnectionState }) {
  const router = useRouter()
  const { handle, dialogs } = useStartBuild(() => router.push("/"))
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // Saved: a dialog may still be open, but the request must not send twice.
  const [sent, setSent] = useState(false)

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (sent) return
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof createRequest>>
      try {
        result = await createRequest(text)
      } catch (err) {
        // An expired cookie redirects to /unlock: let Next handle it.
        unstable_rethrow(err)
        // Anything else would replace the form, and the learner's text, with
        // the error screen. Keep both and say so inline.
        setError("Couldn't send your request. Try again.")
        return
      }
      if (!result.ok) {
        setError(result.error)
        return
      }
      setSent(true)
      handle(result.build)
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="request-text" className="text-sm font-medium">
          What do you want to learn, and why?
        </label>
        <Textarea
          id="request-text"
          name="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (error) setError(null)
          }}
          autoFocus
          rows={6}
          className="min-h-32"
          aria-invalid={error ? true : undefined}
          aria-describedby={
            error ? "request-help request-error" : "request-help"
          }
        />
        <p id="request-help" className="text-xs text-muted-foreground">
          Say what you know, how deep to go, how long you have, and which
          sources you trust.
        </p>
        {error && !pending && (
          <p
            id="request-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-end">
        {/* The AI entry point says whose plan it uses, or the remedy (FR-005). */}
        <div className="text-center md:mr-auto md:text-left">
          {connection === "connected" ? (
            <PlanUsage />
          ) : (
            <p className="text-xs text-muted-foreground">
              ChatGPT: {CONNECTION_STATE_LABEL[connection]}. Your request is
              saved to build later.{" "}
              <Link
                href="/settings"
                className="rounded-sm text-foreground underline underline-offset-4 focus-ring"
              >
                Go to Settings
              </Link>
            </p>
          )}
        </div>
        <Link
          href="/"
          className={cn(
            buttonVariants({ variant: "outline", size: "lg" }),
            "min-h-11 focus-visible:ring-ring md:min-h-9"
          )}
        >
          Cancel
        </Link>
        <Button
          type="submit"
          size="lg"
          disabled={pending || sent}
          className="min-h-11 md:min-h-9"
        >
          {pending ? "Sending…" : "Build course"}
        </Button>
      </div>
      {dialogs}
    </form>
  )
}
