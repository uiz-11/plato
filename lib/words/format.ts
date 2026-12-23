// Lengths and days in the wording of B5 (v2.1 T001, D6, D18). The learning
// day is counted by T003; here a day is a value.

export type When =
  "today" | "yesterday" | { year?: number; month: number; day: number }

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

export function aboutEn(minutes: number): string {
  if (minutes < 60) return `About ${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `About ${h} hr` : `About ${h} hr ${m} min`
}

export function aboutZh(minutes: number): string {
  if (minutes < 60) return `约 ${minutes} 分钟`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `约 ${h} 小时` : `约 ${h} 小时 ${m} 分钟`
}

export function dayEn(w: When): string {
  if (w === "today") return "Today"
  if (w === "yesterday") return "Yesterday"
  const d = `${MONTHS[w.month - 1]} ${w.day}`
  return w.year === undefined ? d : `${d}, ${w.year}`
}

export function dayZh(w: When): string {
  if (w === "today") return "今天"
  if (w === "yesterday") return "昨天"
  const d = `${w.month} 月 ${w.day} 日`
  return w.year === undefined ? d : `${w.year} 年 ${d}`
}

/** A back link's line without its leading ‹: the page draws the chevron as an icon (B5). */
export function withoutChevron(line: string): string {
  return line.replace(/^‹\s*/, "")
}
