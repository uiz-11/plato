import { notFound } from "next/navigation"

import { deleteDeps } from "@/lib/builds/app"
import { deleteCourse, deleteRequest } from "@/lib/courses/delete"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (§10.1): deletes a course or request as the server actions
// do, so e2e can delete before T012 adds the buttons (v1.4 D48).
// `{ courseId }` or `{ requestId }`; the result is the actions' result.

export async function POST(request: Request) {
  if (!testHooksEnabled()) notFound()
  const body: unknown = await request.json().catch(() => null)
  const id = (key: string) =>
    typeof body === "object" &&
    body !== null &&
    key in body &&
    typeof (body as Record<string, unknown>)[key] === "string"
      ? ((body as Record<string, unknown>)[key] as string)
      : null
  const courseId = id("courseId")
  const requestId = id("requestId")
  if (courseId) return Response.json(await deleteCourse(deleteDeps(), courseId))
  if (requestId)
    return Response.json(await deleteRequest(deleteDeps(), requestId))
  return Response.json(
    { error: "Expected { courseId } or { requestId }" },
    { status: 400 }
  )
}
