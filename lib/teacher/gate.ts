import "server-only"

import { isLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"

import { MAX_FORM } from "./pictures"

export const NO_STORE = { "Cache-Control": "no-store" }

export const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: NO_STORE })

/**
 * What every address of the chat asks first (D45): until the switch-over it
 * is not there without the test hooks. `proxy.ts` leaves /api/* to the
 * handlers, so the passcode is checked here too.
 */
export async function closed(): Promise<Response | null> {
  if (!testHooksEnabled()) return reply({ error: "Not found" }, 404)
  if (!(await isLearner())) return reply({ error: "Unlock Plato first" }, 401)
  return null
}

/**
 * The bytes of a body of at most `most`; null for a longer one, which is read
 * to its end and not kept, so that the answer arrives (D90).
 */
async function bytesOf(request: Request, most: number): Promise<Buffer | null> {
  const parts: Uint8Array[] = []
  let size = 0
  if (request.body)
    for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length
      if (size > most) parts.length = 0
      else parts.push(part)
    }
  return size > most ? null : Buffer.concat(parts)
}

export interface Said {
  id?: unknown
  text?: unknown
  pictures?: Buffer[]
  smalls?: Buffer[]
}

/**
 * A message as the page sends it: JSON, or with pictures a form (D88). Null
 * for a body that is too long; what is not understood is left out.
 */
export async function saidOf(request: Request): Promise<Said | null> {
  const type = request.headers.get("content-type") ?? ""
  if (!type.startsWith("multipart/form-data")) return bodyOf(request)
  const bytes = await bytesOf(request, MAX_FORM)
  if (!bytes) return null
  const form = await new Response(new Uint8Array(bytes), {
    headers: { "content-type": type },
  })
    .formData()
    .catch(() => null)
  if (!form) return {}
  const files = (name: string) =>
    Promise.all(
      form
        .getAll(name)
        .map(async (f) =>
          typeof f === "string"
            ? Buffer.from(f)
            : Buffer.from(await f.arrayBuffer())
        )
    )
  const text = form.get("text")
  return {
    id: form.get("id"),
    // A form sends every line break as CRLF; the page's words have only LF.
    text: typeof text === "string" ? text.replaceAll("\r\n", "\n") : text,
    pictures: await files("picture"),
    smalls: await files("small"),
  }
}

export async function bodyOf(
  request: Request
): Promise<Record<string, unknown>> {
  const raw: unknown = await request.json().catch(() => null)
  return (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >
}
