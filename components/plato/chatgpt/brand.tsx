"use client"

import type { ComponentProps } from "react"
import Image from "next/image"

import { MANAGE_USAGE_URL } from "@/lib/chatgpt/provider"
import { cn } from "@/lib/utils"
import { useWords } from "@/components/plato/words"

// OpenAI's approved Sign in with ChatGPT branding (spec FR-005; research:
// Branding): the vendored logo, the Continue with ChatGPT button and the
// Using ChatGPT plan label with its Manage usage link.

/** The ChatGPT logo in black, or white on dark, following the theme. */
export function ChatGPTLogo({
  className,
  invert = false,
}: {
  className?: string
  /** White on a light theme, as on the black button. */
  invert?: boolean
}) {
  const img = "size-[21px] shrink-0"
  return (
    <>
      <Image
        unoptimized
        src="/chatgpt-logo-black.svg"
        alt=""
        width={21}
        height={21}
        className={cn(
          img,
          invert ? "hidden dark:block" : "dark:hidden",
          className
        )}
      />
      <Image
        unoptimized
        src="/chatgpt-logo-white.svg"
        alt=""
        width={21}
        height={21}
        className={cn(
          img,
          invert ? "dark:hidden" : "hidden dark:block",
          className
        )}
      />
    </>
  )
}

/**
 * The approved button: black with the white logo (white on a dark theme),
 * 45px tall, up to 242px wide. `sm` matches a standard button beside it
 * (#59). It says it opens ChatGPT (WF-G).
 */
export function ContinueWithChatGPT({
  className,
  opensChatGPT = true,
  size = "default",
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  /** False on a server install, where it opens Settings instead. */
  opensChatGPT?: boolean
  size?: "default" | "sm"
}) {
  const w = useWords()
  return (
    <button
      type="button"
      data-oai-siwc-button=""
      className={cn(
        "inline-flex w-full max-w-[242px] min-w-0 shrink items-center justify-center bg-black font-medium whitespace-nowrap text-white outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-offset-2 disabled:opacity-50 dark:bg-white dark:text-black",
        size === "sm"
          ? "h-8 max-w-none gap-1.5 rounded-lg px-2.5 text-sm sm:w-auto"
          : "h-[45px] gap-3 rounded-[12px] px-5 text-[15px]",
        className
      )}
      {...props}
    >
      <ChatGPTLogo invert className={size === "sm" ? "size-4" : undefined} />
      <span>
        {w["connections.continueWithChatgpt"]}
        {opensChatGPT && (
          <span className="sr-only"> {w["names.opensChatgpt"]}</span>
        )}
      </span>
    </button>
  )
}

/** A link to ChatGPT usage settings, in a new tab (FR-005, FR-012). */
export function ManageUsageLink({
  className,
  children,
}: {
  className?: string
  children?: React.ReactNode
}) {
  const w = useWords()
  return (
    <a
      href={MANAGE_USAGE_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "rounded-sm underline underline-offset-4 focus-ring",
        className
      )}
    >
      {children ?? w["connections.manageUsage"]}
      <span className="sr-only"> {w["names.opensChatgpt"]}</span>
    </a>
  )
}

/**
 * *Using ChatGPT plan · Manage usage*, at each connected AI entry point
 * (FR-005). The dot, 2.4 px wide, hangs left of the link, 6 px from each part.
 * When the link wraps to a line of its own, the dot falls outside the inner box
 * and is clipped; 4 px are left for the link's focus ring.
 */
export function PlanUsage({ className }: { className?: string }) {
  const w = useWords()
  return (
    <span
      data-slot="plan-usage"
      className={cn("inline-flex text-xs text-muted-foreground", className)}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-[14.4px] [clip-path:inset(-4px)]">
        <span className="inline-flex items-center gap-1.5">
          <ChatGPTLogo className="size-3.5" />
          {w["underBox.usingChatgptPlanManageUsage"].split(" · ")[0]}
        </span>
        {/* 44 px to tap on a phone; a sentence's link keeps its size (#189).
            The dot has no words for a screen reader. */}
        <ManageUsageLink className="relative inline-flex min-h-11 items-center text-foreground before:pointer-events-none before:absolute before:-left-[8.4px] before:text-muted-foreground before:content-['·'/''] md:min-h-0" />
      </span>
    </span>
  )
}
