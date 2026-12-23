"use client"

import { createContext, useContext, useState, useTransition } from "react"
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
import { FixConnectionDialog } from "@/components/plato/tutor/subject-block"
import { useWords } from "@/components/plato/words"
import { Button, buttonVariants } from "@/components/ui/button"
import { MANAGE_USAGE_URL } from "@/lib/chatgpt/provider"

import { ContinueWithChatGPT } from "./brand"
import { useConnect } from "./use-connect"
import { keepEnd } from "@/lib/words/fit"

// The shell's two one-time ChatGPT prompts (spec FR-005, SC-001; WF-A3): the
// plan-usage offer on the first visit, and the notice after plan usage is
// first enabled. Each is answered once and then never shows again. v2 (D131):
// the offer opens again when **Start** or **+** is pressed with nothing
// connected and no subject yet, and "Fix your ChatGPT connection" opens when
// there is a subject; neither starts anything.

const StartContext = createContext<() => void>(() => {})

/** What **+** and Today's first **Start** do (wireframes C, First visit). */
export function useStartSubject(): () => void {
  return useContext(StartContext)
}

export function ConnectionPrompts({
  offer,
  notice,
  local,
  connected,
  hasSubject,
  children,
}: {
  /** Whether a ChatGPT registration is active. */
  connected: boolean
  /** Whether the learner has a subject. */
  hasSubject: boolean
  children: React.ReactNode
  /** First shell visit and nothing connected yet. */
  offer: boolean
  /** Plan usage was just enabled for the first time. */
  notice: boolean
  /** ChatGPT can return to this Plato; otherwise Settings explains. */
  local: boolean
}) {
  const w = useWords()
  const router = useRouter()
  const [offerOpen, setOfferOpen] = useState(offer)
  const [noticeOpen, setNoticeOpen] = useState(notice)
  const [fixOpen, setFixOpen] = useState(false)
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
    router.push("/settings/connections")
  }

  function gotIt() {
    setNoticeOpen(false)
    run(dismissPlanNotice)
    // Connected from the offer with no subject yet: the first question opens
    // by itself (wireframes C, First visit).
    if (connected && !hasSubject) router.push("/lesson/new")
  }

  function start() {
    if (connected) router.push("/lesson/new")
    else if (hasSubject) setFixOpen(true)
    else setOfferOpen(true)
  }

  return (
    <StartContext.Provider value={start}>
      {children}
      <FixConnectionDialog open={fixOpen} onClose={() => setFixOpen(false)} />
      <AlertDialog
        open={offerOpen}
        onOpenChange={(open) => {
          if (!open) notNow()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {keepEnd(w["dialogs.learnWithYourChatgptPlan"])}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {w["connections.platoGetsYourBasicAccount"]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:items-center">
            {/* One size for both (#59); 44px tall on phone (WF-I). */}
            <Button
              variant="outline"
              onClick={notNow}
              className="min-h-11 md:min-h-0"
            >
              {w["dialogs.notNow"]}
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
              {keepEnd(w["dialogs.youreUsingYourChatgptPlan"])}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {w["dialogs.eligibleUsageInPlatoCounts"]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <a
              href={MANAGE_USAGE_URL}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              {w["connections.manageUsage"]}
              <span className="sr-only"> {w["names.opensChatgpt"]}</span>
            </a>
            <AlertDialogAction onClick={gotIt}>
              {w["dialogs.gotIt"]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </StartContext.Provider>
  )
}
