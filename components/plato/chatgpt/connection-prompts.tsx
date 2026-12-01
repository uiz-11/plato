"use client"

import { useState, useTransition } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"

import { dismissChatGPTOffer, dismissPlanNotice } from "@/app/actions/settings"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { MANAGE_USAGE_URL } from "@/lib/chatgpt/provider"

import { ContinueWithChatGPT } from "./brand"
import { useConnect } from "./use-connect"

// The shell's two one-time ChatGPT prompts (spec FR-005, SC-001; WF-A3): the
// plan-usage offer on the first visit, and the notice after plan usage is
// first enabled. Each is answered once and then never shows again.

export function ConnectionPrompts({
  offer,
  notice,
  local,
}: {
  /** First shell visit and nothing connected yet. */
  offer: boolean
  /** Plan usage was just enabled for the first time. */
  notice: boolean
  /** ChatGPT can return to this Plato; otherwise Settings explains. */
  local: boolean
}) {
  const router = useRouter()
  const [offerOpen, setOfferOpen] = useState(offer)
  const [noticeOpen, setNoticeOpen] = useState(notice)
  const [, startTransition] = useTransition()
  const { connect, pending } = useConnect()

  const run = (action: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await action()
      } catch (err) {
        // A failed dismissal only means the prompt shows again next time.
        unstable_rethrow(err)
      }
    })

  function notNow() {
    setOfferOpen(false)
    run(dismissChatGPTOffer)
  }

  function accept() {
    if (local) return connect({ kind: "new" })
    // A server install connects from the learner's computer (WF-A4).
    setOfferOpen(false)
    run(dismissChatGPTOffer)
    router.push("/settings")
  }

  function gotIt() {
    setNoticeOpen(false)
    run(dismissPlanNotice)
  }

  return (
    <>
      <AlertDialog
        open={offerOpen}
        onOpenChange={(open) => {
          if (!open) notNow()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Build courses with your ChatGPT plan
            </AlertDialogTitle>
            <AlertDialogDescription>
              Plato gets your basic account details, such as email and profile,
              and can ask to use your plan. It can&apos;t see your ChatGPT
              conversations.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:items-center">
            {/* One size for both (#59); 44px tall on phone (WF-I). */}
            <Button
              variant="ghost"
              onClick={notNow}
              className="min-h-11 md:min-h-0"
            >
              Not now
            </Button>
            <ContinueWithChatGPT
              size="sm"
              className="min-h-11 md:min-h-0"
              onClick={accept}
              disabled={pending}
              opensChatGPT={local}
            />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={noticeOpen}
        onOpenChange={(open) => {
          if (!open) gotIt()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              You&apos;re using your ChatGPT plan
            </AlertDialogTitle>
            <AlertDialogDescription>
              Eligible usage in Plato counts toward your ChatGPT plan. You can
              manage it in ChatGPT settings.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <a
              href={MANAGE_USAGE_URL}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "ghost" })}
            >
              Manage usage
              <span className="sr-only"> (opens ChatGPT)</span>
            </a>
            <AlertDialogAction onClick={gotIt}>Got it</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
