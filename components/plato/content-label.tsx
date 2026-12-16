import type { ReactNode } from "react"

import type { ContentLabelKind } from "@/lib/content/render"
import { cn } from "@/lib/utils"

/**
 * The words of each label the learner sees. A `:general` claim, which no
 * source in the course confirms, has none: it reads as the text around it.
 */
export const CONTENT_LABEL_TEXT: Record<
  Exclude<ContentLabelKind, "general">,
  string
> = {
  uncertain: "uncertain",
  contested: "contested",
}

/**
 * A labelled claim (§5.3, WF-E3): the claim, then its content label as
 * bracketed text. Styled as quiet italic text, unlike status badges.
 */
export function ContentLabel({
  kind,
  children,
  className,
}: {
  kind: ContentLabelKind
  children?: ReactNode
  className?: string
}) {
  if (kind === "general") return children
  return (
    <span className={className}>
      {children}{" "}
      <span
        className={cn("text-xs whitespace-nowrap text-muted-foreground italic")}
      >
        [{CONTENT_LABEL_TEXT[kind]}]
      </span>
    </span>
  )
}
