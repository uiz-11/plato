import { NextResponse, type NextRequest } from "next/server"

import { getChatGPT, takeReturn } from "@/lib/chatgpt/app"
import { callbackResult } from "@/lib/chatgpt/callback"

// ChatGPT's redirect after sign-in (FR-002). It arrives on 127.0.0.1, which
// may not carry the passcode cookie, so `proxy.ts` lets it through and the
// OAuth `state` authenticates it: only a live attempt that a Server Action
// started can change the connection (plan: ChatGPT connection).

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams
  const back = takeReturn(query.get("state"))
  const result = await getChatGPT().completeAuthorization(query)
  if (result.outcome === "failed")
    console.warn("ChatGPT sign-in failed:", result.reason, result.diagnostics)

  const target = new URL(back ?? "/settings/connections", request.url)
  target.searchParams.set("chatgpt", callbackResult(result))
  const res = NextResponse.redirect(target, 303)
  // The URL carried a one-time code: keep it out of caches and referrers.
  res.headers.set("Cache-Control", "no-store")
  res.headers.set("Referrer-Policy", "no-referrer")
  return res
}
