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

import {
  checkEligibility,
  disconnectChatGPT,
  type EligibilityResult,
} from "@/app/actions/settings"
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
import {
  CONNECTION_STATE_LABEL,
  type ConnectionState,
} from "@/lib/chatgpt/state"
import type { ConnectionView } from "@/lib/dal/chatgpt"
import { cn } from "@/lib/utils"

import {
  ChatGPTLogo,
  ContinueWithChatGPT,
  ManageUsageLink,
  PlanUsage,
} from "./brand"
import { ServerConnect } from "./server-connect"
import { useConnect } from "./use-connect"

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

/**
 * The words the wireframes' G changes, and the two things v2's tab does
 * without (v2 D52): the line *Using ChatGPT plan* and the small heading.
 * v1.6's are the default; T011 deletes them.
 */
export interface ConnectionWords {
  planUsageOff: string
  needsReconnecting: string
  connectHere: string
  connectFromComputer: string
  disconnected: string
  disconnectDialog: string
  /** The tab's own heading stands in for the small heading, and the card has no plan line. */
  tab: boolean
}
export const V16_WORDS: ConnectionWords = {
  planUsageOff: "Plan usage is off. Allow it in ChatGPT to build courses.",
  needsReconnecting:
    "ChatGPT no longer accepts this account's session. Reconnect it to build courses.",
  connectHere: "Connect to build courses with your ChatGPT plan",
  connectFromComputer:
    "Connect from your computer to build courses with your ChatGPT plan",
  disconnected: "Disconnected. Your courses stay available.",
  disconnectDialog: "A running build pauses and your courses stay.",
  tab: false,
}

/** What the row says under the account in each state (FR-002, FR-003). */
const EXPLAIN: Record<Exclude<ConnectionState, "connected">, string> = {
  not_connected:
    "Plato gets your basic account details, such as email and profile, and can ask to use your plan. It can't see your ChatGPT conversations.",
  plan_usage_off: "",
  needs_reconnecting: "",
  not_eligible:
    "ChatGPT refused plan usage for this account or workspace. Check again or switch accounts.",
}

/**
 * A message under the row. A `quiet` one only restates the header's status,
 * so it is read out but not shown (#60).
 */
type Message = { text: ReactNode; quiet?: boolean }

/** The message after returning from ChatGPT (`/auth/callback`). */
const RETURNED: Record<CallbackResult, string> = {
  connected: "Connected to ChatGPT.",
  plan_usage_off: "Signed in. Plan usage stays off until you allow it.",
  kept: "Plan usage wasn't allowed, so your current account stays active.",
  declined: "ChatGPT sign-in was cancelled. Nothing changed.",
  different_account:
    "ChatGPT signed in a different account. To add it, choose Continue with ChatGPT.",
  expired: "That sign-in expired. Try again.",
  failed: "Couldn't connect to ChatGPT. Try again.",
}

/** At the service's private-network address: where to connect instead. */
const MAC_LINE =
  "Open the Plato app on your Mac and set up ChatGPT in its Settings."

function SettingsLink() {
  return (
    <a
      href={CHATGPT_SETTINGS_URL}
      target="_blank"
      rel="noreferrer"
      className="rounded-sm underline underline-offset-4 focus-ring"
    >
      ChatGPT settings
      <span className="sr-only"> (opens ChatGPT)</span>
    </a>
  )
}

/** The same usage-limit message at every entry point (FR-012). */
export function UsageLimitMessage() {
  return (
    <>
      You&apos;ve reached a usage limit. It may be your ChatGPT plan&apos;s or
      one set for Plato. <ManageUsageLink />
    </>
  )
}

const ELIGIBILITY: Record<EligibilityResult, ReactNode> = {
  eligible: "ChatGPT accepted this account. You're connected.",
  not_eligible:
    "ChatGPT still refuses plan usage for this account. Try another account.",
  usage_limit: <UsageLimitMessage />,
  unavailable: "Couldn't reach ChatGPT. Try again.",
}

function accountName(r: RegistrationView): string {
  return r.email ?? r.name ?? "ChatGPT account"
}

export function ConnectionSettings({
  connection,
  returned,
  home = "/settings",
  words = V16_WORDS,
}: {
  connection: ConnectionView
  /** `?chatgpt=` after the callback. */
  returned: CallbackResult | null
  /** This page's own address: where the one-time result is dropped from the URL (D51). */
  home?: "/settings" | "/settings/connections"
  words?: ConnectionWords
}) {
  const { state, active, registrations, local, hostname, atServiceAddress } =
    connection
  const router = useRouter()
  const heading = useRef<HTMLHeadingElement>(null)
  const [message, setMessage] = useState<Message | null>(
    returned
      ? { text: RETURNED[returned], quiet: returned === "connected" }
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
    setMessage({ text: "Switched accounts." })
  }, home)
  const busy = pending || connecting

  // Back from ChatGPT: focus the ChatGPT heading and drop the one-time
  // result from the URL (WF-G).
  useEffect(() => {
    if (!returned) return
    heading.current?.focus()
    router.replace(home, { scroll: false })
  }, [returned, router, home])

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
        setMessage({ text: ELIGIBILITY[await checkEligibility()] })
      } catch (err) {
        unstable_rethrow(err)
        setMessage({ text: ELIGIBILITY.unavailable })
      }
    })
  }

  function disconnect() {
    setConfirm(false)
    startTransition(async () => {
      try {
        const { revoked } = await disconnectChatGPT()
        const done = words.disconnected
        setMessage(
          revoked && local
            ? { text: done, quiet: true }
            : {
                text: (
                  <>
                    <span className="sr-only">{done} </span>
                    To fully revoke access, remove Plato in <SettingsLink />.
                  </>
                ),
              }
        )
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't disconnect ChatGPT. Try again.")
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
        Allow plan usage
      </Button>
    ),
    needs_reconnecting: atServiceAddress ? null : (
      <Button
        className={button}
        onClick={() => connect({ kind: "reconnect" })}
        disabled={busy}
      >
        Reconnect
      </Button>
    ),
    not_eligible: (
      <Button
        className={button}
        variant="outline"
        onClick={check}
        disabled={busy}
      >
        Check again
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
          words.tab && "sr-only"
        )}
      >
        Connections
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
            {CONNECTION_STATE_LABEL[state]}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label="ChatGPT actions"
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
                  Manage usage
                  <ExternalLinkIcon
                    aria-hidden
                    className="ml-1 inline size-3 align-baseline"
                  />
                  <span className="sr-only"> (opens ChatGPT)</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.switch}
                onClick={() => setPicker(true)}
              >
                Switch account
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className={item}
                disabled={!can.connect}
                onClick={continueWithChatGPT}
              >
                <ChatGPTLogo className="size-4" />
                Continue with ChatGPT
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.allow}
                onClick={() => connect({ kind: "allow" })}
              >
                Allow plan usage
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.reconnect}
                onClick={() => connect({ kind: "reconnect" })}
              >
                Reconnect
              </DropdownMenuItem>
              <DropdownMenuItem
                className={item}
                disabled={!can.check}
                onClick={check}
              >
                Check eligibility
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className={item}
                variant="destructive"
                disabled={!can.disconnect}
                onClick={() => setConfirm(true)}
              >
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Under the status, up to the ⋯, so an address has the room. */}
          <p className="col-span-2 col-start-2 -mt-2 text-sm wrap-anywhere text-muted-foreground max-[390px]:mt-1 md:mt-1">
            {active
              ? accountName(active)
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
                ? words.connectHere
                : words.connectFromComputer}
          </p>
          {state === "connected" && !words.tab && (
            <PlanUsage className="col-span-3 col-start-2 md:mt-1" />
          )}
        </div>

        {state !== "connected" &&
          (local || state !== "not_connected") &&
          !(atServiceAddress && state === "not_connected") && (
            <p className="text-sm text-muted-foreground">
              {state === "plan_usage_off"
                ? words.planUsageOff
                : state === "needs_reconnecting"
                  ? words.needsReconnecting
                  : EXPLAIN[state]}
            </p>
          )}
        {atServiceAddress && state !== "connected" && (
          <p data-slot="mac-line" className="text-sm text-muted-foreground">
            {MAC_LINE}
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
            <DialogTitle>Connect from your computer</DialogTitle>
          </DialogHeader>
          <ServerConnect hostname={hostname} inDialog />
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect ChatGPT?</AlertDialogTitle>
            <AlertDialogDescription>
              {words.disconnectDialog} To fully revoke access, also remove Plato
              in <SettingsLink />.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep connected</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>
              Disconnect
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {switching ? "Switch account" : "Choose a ChatGPT account"}
          </DialogTitle>
          {switching && (
            <DialogDescription>
              Your current account stays active until the new one allows plan
              usage.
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
                  <span className="truncate">{accountName(r)}</span>
                  {r.state !== "connected" && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {CONNECTION_STATE_LABEL[r.state]}
                    </span>
                  )}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">
            Or add another account or workspace:
          </p>
          <ContinueWithChatGPT onClick={onAdd} disabled={busy} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
