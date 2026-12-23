"use client"

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { EllipsisIcon, ExternalLinkIcon } from "lucide-react"
import { toast } from "sonner"

import { checkEligibility, disconnectChatGPT } from "@/app/actions/settings"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { CallbackResult } from "@/lib/chatgpt/callback"
import type { RegistrationView } from "@/lib/chatgpt/connection"
import { CHATGPT_SETTINGS_URL, MANAGE_USAGE_URL } from "@/lib/chatgpt/provider"
import { type ConnectionState } from "@/lib/chatgpt/state"
import type { ConnectionView } from "@/lib/dal/chatgpt"
import { cn } from "@/lib/utils"
import { useWords } from "@/components/plato/words"
import { aroundLink, beforeEndLink } from "@/lib/words/link"
import type { Words } from "@/lib/words"

import { ChatGPTLogo, ContinueWithChatGPT, ManageUsageLink } from "./brand"
import { ServerConnect } from "./server-connect"
import { useConnect } from "./use-connect"
import { keepEnd } from "@/lib/words/fit"

// Settings → Connections → ChatGPT (spec FR-001–FR-005, WF-A1–A4): one row
// with the account, a status light and its word, and a ⋯ menu that keeps the
// same items in every state, greying those that don't apply.

const LIGHT: Record<ConnectionState, string> = {
  connected: "bg-emerald-600",
  not_connected: "border border-muted-foreground",
  plan_usage_off: "bg-amber-500",
  not_eligible: "bg-amber-500",
  // The saturated red in dark, as the build's Not built dot (#187).
  needs_reconnecting: "bg-destructive dark:bg-red-500",
}

/** Each state's status word, by the list's key (FR-003). */
const STATE_KEY = {
  not_connected: "connections.notConnected",
  connected: "connections.connected",
  plan_usage_off: "connections.planUsageOff",
  needs_reconnecting: "connections.needsReconnecting",
  not_eligible: "connections.notEligible",
} as const satisfies Record<ConnectionState, keyof Words>

/** This page's own address: where the one-time result is dropped from the URL (D51). */
const HOME = "/settings/connections"

/** What the row says under the account in each state (FR-002, FR-003). */
const EXPLAIN = {
  not_connected: "connections.platoGetsYourBasicAccount",
  plan_usage_off: "connections.planUsageIsOffAllow",
  needs_reconnecting: "connections.chatgptNoLongerAcceptsThis",
  not_eligible: "connections.chatgptRefusedPlanUsageFor",
} as const satisfies Record<Exclude<ConnectionState, "connected">, keyof Words>

/**
 * A message under the row. A `quiet` one only restates the header's status,
 * so it is read out but not shown (#60).
 */
type Message = { text: ReactNode; quiet?: boolean }

/** The message after returning from ChatGPT (`/auth/callback`). */
const RETURNED = {
  connected: "connections.connectedToChatgpt",
  plan_usage_off: "connections.signedInPlanUsageStays",
  kept: "connections.planUsageWasntAllowedSo",
  declined: "connections.chatgptSignInWasCancelled",
  different_account: "connections.chatgptSignedInADifferent",
  expired: "connections.thatSignInExpiredTry",
  failed: "connections.couldntConnectToChatgptTry",
} as const satisfies Record<CallbackResult, keyof Words>

const ELIGIBILITY = {
  eligible: "connections.chatgptAcceptedThisAccountYoure",
  not_eligible: "connections.chatgptStillRefusesPlanUsage",
  unavailable: "connections.couldntReachChatgptTryAgain",
} as const

function SettingsLink() {
  const w = useWords()
  return (
    <a
      href={CHATGPT_SETTINGS_URL}
      target="_blank"
      rel="noreferrer"
      className="rounded-sm underline underline-offset-4 focus-ring"
    >
      {w["connections.chatgptSettings"]}
      <span className="sr-only"> {w["names.opensChatgpt"]}</span>
    </a>
  )
}

/** A sentence of the list with the ChatGPT settings link where its words are. */
function WithSettingsLink({ sentence }: { sentence: string }) {
  const w = useWords()
  const [before, after] = aroundLink(sentence, w["connections.chatgptSettings"])
  return (
    <>
      {before}
      <SettingsLink />
      {after}
    </>
  )
}

/** The same usage-limit message at every entry point (FR-012). */
export function UsageLimitMessage() {
  const w = useWords()
  return (
    <>
      {beforeEndLink(
        w["connections.youveReachedAUsageLimit"],
        w["connections.manageUsage"]
      )}
      <ManageUsageLink />
    </>
  )
}

// A registration with neither an address nor a name is shown by the list's line.
const accountName = (w: Words, r: RegistrationView): string =>
  r.email ?? r.name ?? w["connections.chatgptAccount"]

export function ConnectionSettings({
  connection,
  returned,
}: {
  connection: ConnectionView
  /** `?chatgpt=` after the callback. */
  returned: CallbackResult | null
}) {
  const w = useWords()
  const { state, active, registrations, local, hostname, atServiceAddress } =
    connection
  const router = useRouter()
  const heading = useRef<HTMLHeadingElement>(null)
  const [message, setMessage] = useState<Message | null>(
    returned
      ? { text: w[RETURNED[returned]], quiet: returned === "connected" }
      : null
  )
  const [picker, setPicker] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [pending, startTransition] = useTransition()
  const {
    connect,
    pending: connecting,
    serverOpen,
    setServerOpen,
  } = useConnect(() => {
    setPicker(false)
    setMessage({ text: w["connections.switchedAccounts"] })
  })
  const busy = pending || connecting

  // Back from ChatGPT: focus the ChatGPT heading and drop the one-time
  // result from the URL (WF-G).
  useEffect(() => {
    if (!returned) return
    heading.current?.focus()
    router.replace(HOME, { scroll: false })
  }, [returned, router])

  const linked = active !== null
  // Not connected with an account still active (a restore drops tokens):
  // choosing it reauthorizes the same registration (FR-001).
  const choosing = state === "not_connected"
  const others = registrations.filter((r) => choosing || !r.active)
  const can = {
    manage: state === "connected",
    // Each of these four goes through ChatGPT's sign-in, which cannot start
    // at the service's private-network address (FR-006, wireframes B).
    switch:
      !atServiceAddress && (state === "connected" || state === "not_eligible"),
    connect: !atServiceAddress && state === "not_connected",
    allow: !atServiceAddress && state === "plan_usage_off",
    reconnect: !atServiceAddress && state === "needs_reconnecting",
    check: state === "not_eligible",
    disconnect: linked,
  }

  /** Continue with ChatGPT: choose a saved account first, if there is one. */
  function continueWithChatGPT() {
    if (others.length) setPicker(true)
    else connect({ kind: "new" })
  }

  function check() {
    startTransition(async () => {
      try {
        const result = await checkEligibility()
        setMessage({
          text:
            result === "usage_limit" ? (
              <UsageLimitMessage />
            ) : (
              w[ELIGIBILITY[result]]
            ),
        })
      } catch (err) {
        unstable_rethrow(err)
        setMessage({ text: w[ELIGIBILITY.unavailable] })
      }
    })
  }

  function disconnect() {
    setConfirm(false)
    startTransition(async () => {
      try {
        const { revoked } = await disconnectChatGPT()
        const done = w["connections.disconnectedYourNotesStayAvailable"]
        setMessage(
          revoked && local
            ? { text: done, quiet: true }
            : {
                text: (
                  <>
                    <span className="sr-only">{done} </span>
                    <WithSettingsLink
                      sentence={w["connections.toFullyRevokeAccessRemove"]}
                    />
                  </>
                ),
              }
        )
      } catch (err) {
        unstable_rethrow(err)
        toast.error(w["connections.couldntDisconnectChatgptTryAgain"])
      }
    })
  }

  const button = "min-h-11 md:min-h-8"
  const remedy: ReactNode = {
    connected: null,
    not_connected: local ? (
      <ContinueWithChatGPT onClick={continueWithChatGPT} disabled={busy} />
    ) : null,
    plan_usage_off: atServiceAddress ? null : (
      <Button
        className={button}
        onClick={() => connect({ kind: "allow" })}
        disabled={busy}
      >
        {w["connections.allowPlanUsage"]}
      </Button>
    ),
    needs_reconnecting: atServiceAddress ? null : (
      <Button
        className={button}
        onClick={() => connect({ kind: "reconnect" })}
        disabled={busy}
      >
        {w["connections.reconnect"]}
      </Button>
    ),
    not_eligible: (
      <Button
        className={button}
        variant="outline"
        onClick={check}
        disabled={busy}
      >
        {w["connections.checkAgain"]}
      </Button>
    ),
  }[state]

  const item = "min-h-11 md:min-h-0"

  return (
    <section aria-labelledby="connections" className="flex flex-col gap-3">
      <h2
        id="connections"
        className={cn(
          "text-xs font-medium tracking-wide text-muted-foreground uppercase",
          // The tab stands in for it (wireframes F).
          "sr-only"
        )}
      >
        {w["preferences.connections"]}
      </h2>
      <div className="flex flex-col gap-4 rounded-xl border p-4">
        {/* Under 390 px "Needs reconnecting" has no room beside the title, so
            every status goes on a line of its own below it. */}
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-start gap-x-3">
          <span className="row-span-3 flex size-10 shrink-0 items-center justify-center rounded-lg border max-[390px]:row-span-4">
            <ChatGPTLogo />
          </span>
          <h3
            ref={heading}
            tabIndex={-1}
            className="rounded-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            ChatGPT
          </h3>
          <span
            data-slot="connection-status"
            className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground max-[390px]:col-span-2 max-[390px]:col-start-2 max-[390px]:row-start-2"
          >
            <i
              aria-hidden
              className={cn("size-2 rounded-full", LIGHT[state])}
            />
            {w[STATE_KEY[state]]}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={w["names.chatgptActions"]}
                  className="-my-1 size-11 shrink-0 max-[390px]:col-start-4 max-[390px]:row-span-2 max-[390px]:row-start-1 md:size-8"
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              // No space between the 44px items, on a phone or not (B2b).
              className="flex w-56 flex-col"
            >
              <DropdownMenuItem
                className={item}
                disabled={!can.manage}
                render={
                  <a
                    href={can.manage ? MANAGE_USAGE_URL : undefined}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                <span>
                  {w["connections.manageUsage"]}
                  <ExternalLinkIcon
                    aria-hidden
                    className="ml-1 inline size-3 align-baseline"
                  />
                  <span className="sr-only"> {w["names.opensChatgpt"]}</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.switch}
                onClick={() => setPicker(true)}
              >
                {w["connections.switchAccount"]}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className={item}
                disabled={!can.connect}
                onClick={continueWithChatGPT}
              >
                <ChatGPTLogo className="size-4" />
                {w["connections.continueWithChatgpt"]}
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.allow}
                onClick={() => connect({ kind: "allow" })}
              >
                {w["connections.allowPlanUsage"]}
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.reconnect}
                onClick={() => connect({ kind: "reconnect" })}
              >
                {w["connections.reconnect"]}
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.check}
                onClick={check}
              >
                {w["connections.checkEligibility"]}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className={item}
                variant="destructive"
                disabled={!can.disconnect}
                onClick={() => setConfirm(true)}
              >
                {w["connections.disconnect"]}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Under the status, up to the ⋯, so an address has the room. */}
          <p className="col-span-2 col-start-2 -mt-2 text-sm wrap-anywhere text-muted-foreground max-[390px]:mt-1 md:mt-1">
            {active
              ? accountName(w, active)
                  .split("@")
                  .map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 && (
                        <>
                          <wbr />@
                        </>
                      )}
                      {part}
                    </Fragment>
                  ))
              : local || atServiceAddress
                ? keepEnd(w["connections.connectToLearnWithYour"])
                : keepEnd(w["connections.connectFromYourComputerTo"])}
          </p>
        </div>

        {state !== "connected" &&
          (local || state !== "not_connected") &&
          !(atServiceAddress && state === "not_connected") && (
            <p className="text-sm text-muted-foreground">{w[EXPLAIN[state]]}</p>
          )}
        {atServiceAddress && state !== "connected" && (
          <p data-slot="mac-line" className="text-sm text-muted-foreground">
            {w["connections.openThePlatoAppOn"]}
          </p>
        )}
        {!local && !atServiceAddress && state === "not_connected" && (
          <ServerConnect hostname={hostname} />
        )}
        {remedy && <div>{remedy}</div>}
        {/* Always rendered, so a new message is announced; out of the
            layout while it has nothing to show (#60). */}
        <div
          role="status"
          className={cn("text-sm", (!message || message.quiet) && "sr-only")}
        >
          {message && <p>{message.text}</p>}
        </div>
      </div>

      <AccountPicker
        open={picker}
        onOpenChange={setPicker}
        accounts={others}
        switching={!choosing}
        busy={busy}
        onPick={(r) => connect({ kind: "account", registrationId: r.id })}
        onAdd={() => connect({ kind: "new" })}
      />

      <Dialog open={serverOpen} onOpenChange={setServerOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {keepEnd(w["connections.connectFromYourComputer"])}
            </DialogTitle>
          </DialogHeader>
          <ServerConnect hostname={hostname} inDialog />
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {keepEnd(w["connections.disconnectChatgpt"])}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <WithSettingsLink
                sentence={w["connections.yourNotesStayToFully"]}
              />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {w["connections.keepConnected"]}
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>
              {w["connections.disconnect"]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/** Choose a saved account or add another (FR-001, FR-004). */
function AccountPicker({
  open,
  onOpenChange,
  accounts,
  switching,
  busy,
  onPick,
  onAdd,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: RegistrationView[]
  /** An account is active, so this is a switch. */
  switching: boolean
  busy: boolean
  onPick: (r: RegistrationView) => void
  onAdd: () => void
}) {
  const w = useWords()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {switching
              ? w["connections.switchAccount"]
              : keepEnd(w["connections.chooseAChatgptAccount"])}
          </DialogTitle>
          {switching && (
            <DialogDescription>
              {w["connections.yourCurrentAccountStaysActive"]}
            </DialogDescription>
          )}
        </DialogHeader>
        {accounts.length > 0 && (
          <ul className="flex flex-col gap-2">
            {accounts.map((r) => (
              <li key={r.id}>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => onPick(r)}
                  className="h-auto min-h-11 w-full justify-between gap-3 py-2"
                >
                  <span className="truncate">{accountName(w, r)}</span>
                  {r.state !== "connected" && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {w[STATE_KEY[r.state]]}
                    </span>
                  )}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">
            {keepEnd(w["connections.orAddAnotherAccountOr"])}
          </p>
          <ContinueWithChatGPT onClick={onAdd} disabled={busy} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
