import "server-only"

// The Subjects page's rows, with their times as the page shows them (v3 T008;
// wireframes B; v2.1 FR-008).

import type { SubjectItem } from "@/components/plato/teacher/subject-list"
import { now, timeZone } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { localTime } from "@/lib/teacher/chat"
import { listSubjects } from "@/lib/teacher/subjects"
import { whenOf } from "@/lib/tutor/when"
import { dayEn, dayZh } from "@/lib/words/format"
import { getLanguage } from "@/lib/words/saved"

export function getSubjects(): SubjectItem[] {
  const day = getLanguage() === "zh" ? dayZh : dayEn
  const at = now()
  return listSubjects(getDb()).map((row) => {
    const when = whenOf(row.at, at)
    return {
      ...row,
      // `2026-12-24T14:36:05+08:00` → 14:36
      time:
        when === "today"
          ? localTime(row.at, timeZone()).slice(11, 16)
          : day(when),
    }
  })
}
