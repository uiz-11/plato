import Link from "next/link"
import { TriangleAlertIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import type { CourseHeaderView } from "@/lib/dal/course"
import { cn } from "@/lib/utils"

/**
 * The course's one connection action, above the tabs so it shows on all of
 * them (v1.2 FR-003, WF-C2).
 */
export function ConnectionNotice({
  notice,
}: {
  notice: NonNullable<CourseHeaderView["connection"]>
}) {
  return (
    // Standing information, not an interruption.
    <Alert role="status" data-slot="connection-notice">
      <TriangleAlertIcon aria-hidden />
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>
        <div>{notice.detail}</div>
        {notice.settings && (
          <Link
            href="/settings/connections"
            className={cn(
              buttonVariants({ size: "sm" }),
              "mt-2 min-h-11 text-primary-foreground! no-underline! md:min-h-7"
            )}
          >
            Open Settings
          </Link>
        )}
      </AlertDescription>
    </Alert>
  )
}
