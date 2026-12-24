import { answerTools } from "@/lib/teacher/teacher-tools"

// The teacher's tool server (v3 plan: The tools). A key made for one call
// opens it; the learner's passcode does not (D22). `proxy.ts` leaves /api/* to
// the handlers.

export const POST = answerTools
export const GET = answerTools
export const DELETE = answerTools
