import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ENC, LEAP, Seed } from "./seed"
import { ratingsReady } from "./rating"

// The answer box in reviews and warm-ups (v1.3 T004, FR-005, FR-006,
// wireframes J1–J5, D59–D64).

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

/** The leap-years lesson done three days ago, its concepts due today. */
function leapDue() {
  seed.completeLesson(LEAP.id, LEAP.lessons[0], -3).shownUp(-3)
  for (const c of LEAP.concepts) seed.schedule(LEAP.id, c, { due: 0, last: -3 })
}

const reviewLabel = (n: number) => `Review ${n} of 3 · ${LEAP.title}` as const
const box = (page: Page) =>
  page.getByRole("textbox", { name: "Your answer · optional" })
const youWrote = (page: Page) => page.getByRole("region", { name: "You wrote" })

/** The box is live: React has hydrated it, so typing reaches its state. */
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-slot="answer-box"] textarea')
    return el != null && Object.keys(el).some((k) => k.startsWith("__react"))
  })
}

async function reviews(page: Page) {
  leapDue()
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  await hydrated(page)
}

/** A session at Lesson 2 of the ciphers course, on its warm-up. */
async function warmup(page: Page) {
  seed.completeLesson(ENC.id, ENC.lessons[0], -1)
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[1] })
  await page.goto(`/session/${id}`)
  await expect(
    page.getByRole("heading", { name: /^Warm up 1 of \d · from Lesson 1$/ })
  ).toBeVisible()
  await hydrated(page)
}

test("a typed answer shows above the answer, an empty box shows v1.2's screen @phone", async ({
  page,
}) => {
  await reviews(page)
  expect(await axe(page)).toEqual([])
  await box(page).fill("  every fourth year\n")
  await page.getByRole("button", { name: "Show answer" }).click()

  // J2: the trimmed text, in its own section, above Answer.
  await expect(youWrote(page)).toHaveText(/You wrote\s*every fourth year$/)
  const wrote = await youWrote(page).boundingBox()
  const answer = await page
    .getByRole("region", { name: "Answer" })
    .boundingBox()
  expect(wrote!.y + wrote!.height).toBeLessThanOrEqual(answer!.y)
  expect(await axe(page)).toEqual([])
  await ratingsReady(page)
  await page.getByRole("button", { name: "Partly" }).click()
  await expect
    .poll(() => seed.typed("review"))
    .toEqual(["  every fourth year\n".trim()])
  // The rating deleted its draft (D5).
  expect(seed.drafts(`review:${LEAP.id}:`)).toEqual({})

  // Spaces, a no-break and a full-width space are no answer (D61).
  await expect(
    page.getByRole("heading", { name: reviewLabel(2) })
  ).toBeVisible()
  await box(page).fill("  　 ")
  await page.getByRole("button", { name: "Show answer" }).click()
  await expect(page.getByRole("region", { name: "Answer" })).toBeVisible()
  await expect(youWrote(page)).toHaveCount(0)
  await ratingsReady(page)
  await page.getByRole("button", { name: "Remembered" }).click()
  await expect.poll(() => seed.reviewGrades()).toHaveLength(2)
  expect(seed.typed("review")).toEqual(["every fourth year", null])
})

test("a warm-up keeps what was typed beside the answer @phone", async ({
  page,
}) => {
  await warmup(page)
  await box(page).fill("the key")
  await page.getByRole("button", { name: "Show answer" }).click()
  await expect(youWrote(page)).toHaveText(/the key$/)
  await page.getByRole("button", { name: "Next" }).click()
  await expect(
    page.getByRole("heading", { name: /^Warm up 2 of/ })
  ).toBeVisible()
  await expect.poll(() => seed.typed("warmup")).toEqual(["the key"])
  expect(seed.drafts(`warmup:${ENC.id}:`)).toEqual({})
})

test("Enter reveals once, Shift+Enter adds a line, an input method's Enter does neither", async ({
  page,
}) => {
  await reviews(page)
  await expect(box(page)).toBeFocused()

  await page.keyboard.type("leap")
  await page.keyboard.press("Shift+Enter")
  await page.keyboard.type("day")
  await expect(box(page)).toHaveValue("leap\nday")
  for (const mod of ["Alt", "Control", "Meta"])
    await page.keyboard.press(`${mod}+Enter`)
  await expect(box(page)).toBeVisible()

  // Enter that picks an input method's candidate: isComposing, or Safari's 229.
  for (const init of [{ isComposing: true }, { keyCode: 229 }])
    await box(page).evaluate((el, init) => {
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          ...init,
        })
      )
    }, init)
  await expect(box(page)).toBeVisible()
  await expect(box(page)).toHaveValue("leap\nday")

  // A plain Enter: one reveal, no new line, no rating, the ratings focused.
  await page.keyboard.press("Enter")
  await expect(youWrote(page)).toHaveText(/leap\s*day$/)
  await expect(page.getByRole("button", { name: "Forgot" })).toBeFocused()
  await page.waitForTimeout(600)
  expect(seed.reviewGrades()).toEqual([])
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
})

test("a held Enter reveals and rates nothing, nor moves a warm-up on", async ({
  page,
}) => {
  await reviews(page)
  // The key's repeats land on the first grade, past RATING_GUARD_MS (D62).
  await box(page).focus()
  await page.keyboard.down("Enter")
  await expect(page.getByRole("button", { name: "Forgot" })).toBeFocused()
  await page.waitForTimeout(500)
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(300)
  expect(seed.reviewGrades()).toEqual([])
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  // A fresh press still rates, as before.
  await page.keyboard.press("Enter")
  await expect.poll(() => seed.reviewGrades()).toEqual(["forgot"])

  seed.reset()
  await warmup(page)
  await box(page).focus()
  await page.keyboard.down("Enter")
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused()
  await page.waitForTimeout(500)
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(300)
  await expect(
    page.getByRole("heading", { name: /^Warm up 1 of/ })
  ).toBeVisible()

  // Enter held from Next: its repeats reach the next prompt's box, which
  // takes focus on desktop, and must not reveal it.
  await page.keyboard.down("Enter")
  await expect(
    page.getByRole("heading", { name: /^Warm up 2 of/ })
  ).toBeVisible()
  await expect(box(page)).toBeFocused()
  await page.waitForTimeout(500)
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(300)
  await expect(box(page)).toBeVisible()
  await expect(box(page)).toHaveValue("")
  await expect(youWrote(page)).toHaveCount(0)
})

test("Enter's reveal keeps the rating guard (#139), and keys typed in the box are text", async ({
  page,
}) => {
  await reviews(page)
  await box(page).focus()
  await page.keyboard.type("1 2 3")
  await expect(box(page)).toHaveValue("1 2 3")
  expect(seed.reviewGrades()).toEqual([])

  await page.keyboard.press("Enter")
  await expect(page.getByText("How well did you remember?")).toBeVisible()
  await page.waitForTimeout(150)
  await page.getByRole("button", { name: "Remembered" }).click()
  await page.keyboard.press("1")
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  expect(seed.reviewGrades()).toEqual([])
  await ratingsReady(page)
  await page.keyboard.press("3")
  await expect.poll(() => seed.reviewGrades()).toEqual(["remembered"])
  expect(seed.typed("review")).toEqual(["1 2 3"])
})

test("unrevealed text survives a reload, a reveal and × @phone", async ({
  page,
}) => {
  await reviews(page)
  await box(page).fill("divisible by four")
  await page.reload()
  await expect(box(page)).toHaveValue("divisible by four")

  // Saved on blur; revealing changes nothing stored (D5, D60).
  await box(page).focus()
  await box(page).blur()
  await expect
    .poll(() => Object.values(seed.drafts(`review:${LEAP.id}:`)))
    .toEqual(["divisible by four"])
  const before = seed.drafts(`review:${LEAP.id}:`)
  await page.getByRole("button", { name: "Show answer" }).click()
  await expect(youWrote(page)).toBeVisible()
  await page.waitForTimeout(300)
  expect(seed.drafts(`review:${LEAP.id}:`)).toEqual(before)
  await page.reload()
  await expect(box(page)).toHaveValue("divisible by four")

  // × saves text that never left the box.
  await box(page).fill("by four, not by 100")
  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(/\/$/)
  expect(Object.values(seed.drafts(`review:${LEAP.id}:`))).toEqual([
    "by four, not by 100",
  ])
  // Another device has no local copy: the next session's same review gets
  // the server's draft (D4 keys have no session).
  await page.evaluate(() => localStorage.clear())
  await page.getByRole("button", { name: "Reviews only" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  await expect(box(page)).toHaveValue("by four, not by 100")
})

test("a local copy sent in another session is dropped, one sent in this one kept", async ({
  page,
}) => {
  // A rating applied whose reply never came back leaves its local copy,
  // marked with the session that sent it; the same prompt in a later
  // session must not open with it (D60).
  await reviews(page)
  await box(page).fill("x")
  const key = await page.evaluate(() =>
    Object.keys(localStorage)
      .find((k) => k.startsWith("plato:draft:review:"))!
      .slice("plato:draft:".length)
  )
  const put = (sentIn: string | null) =>
    page.evaluate(
      ([key, sentIn]) =>
        localStorage.setItem(
          `plato:draft:${key}`,
          JSON.stringify({
            text: "old answer",
            updatedAt: Date.now() + 60_000,
            ...(sentIn ? { sentIn } : {}),
          })
        ),
      [key, sentIn] as const
    )
  await put("an-earlier-session")
  await page.reload()
  await hydrated(page)
  await expect(box(page)).toHaveValue("")
  expect(
    await page.evaluate(
      (key) => localStorage.getItem(`plato:draft:${key}`),
      key
    )
  ).toBeNull()

  // Never sent (no mark): kept, as any unsent draft is, in any session.
  await put(null)
  await page.reload()
  await expect(box(page)).toHaveValue("old answer")

  // Sent in this session (a failed send, then a reload): kept.
  const session = new URL(page.url()).pathname.split("/").at(-1)!
  await put(session)
  await page.reload()
  await expect(box(page)).toHaveValue("old answer")
})

test("a warm-up's unrevealed text survives a reload", async ({ page }) => {
  await warmup(page)
  await box(page).fill("one shared key")
  await page.reload()
  await expect(box(page)).toHaveValue("one shared key")
  // Saved on blur, so a device without the local copy gets it too.
  await box(page).focus()
  await box(page).blur()
  await expect
    .poll(() => Object.values(seed.drafts(`warmup:${ENC.id}:`)))
    .toEqual(["one shared key"])
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(box(page)).toHaveValue("one shared key")
})

test("a rating that cannot be sent keeps the text for a reload", async ({
  page,
}) => {
  await reviews(page)
  await box(page).fill("every four years")
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Remembered" }).click()
  await page.waitForTimeout(500)
  expect(seed.reviewGrades()).toEqual([])
  // The local copy stays until the server has the rating, marked as sent in
  // this session (D60). Posts stay blocked, so no retry lands first.
  const session = new URL(page.url()).pathname.split("/").at(-1)!
  expect(
    await page.evaluate(() => {
      const k = Object.keys(localStorage).find((k) =>
        k.startsWith("plato:draft:review:")
      )!
      return (JSON.parse(localStorage.getItem(k)!) as { sentIn?: string })
        .sentIn
    })
  ).toBe(session)
  await page.reload()
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  await expect(box(page)).toHaveValue("every four years")
})

test("a rating sent after a failure carries the text", async ({ page }) => {
  await reviews(page)
  await box(page).fill("every four years")
  let offline = true
  await page.route("**/*", (route) =>
    offline && route.request().method() === "POST"
      ? route.abort()
      : route.continue()
  )
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Remembered" }).click()
  await page.waitForTimeout(500)
  offline = false
  await expect
    .poll(() => seed.typed("review"), { timeout: 15_000 })
    .toEqual(["every four years"])
  expect(seed.drafts(`review:${LEAP.id}:`)).toEqual({})
})

test("a rated review reloaded before Next shows what was stored", async ({
  page,
}) => {
  await reviews(page)
  await box(page).fill("leap")
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  // The rating reaches the server; the move to the next review does not.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" &&
    route.request().postData()?.includes("answer-next")
      ? route.abort()
      : route.continue()
  )
  await page.getByRole("button", { name: "Forgot" }).click()
  await expect.poll(() => seed.reviewGrades()).toEqual(["forgot"])
  await expect.poll(() => seed.drafts(`review:${LEAP.id}:`)).toEqual({})
  await page.unroute("**/*")
  await page.reload()
  // The rated item, with the text stored on its attempt, not a draft (D61).
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  await expect(page.getByText("You said: Forgot")).toBeVisible()
  await expect(youWrote(page)).toHaveText(/leap$/)
})

for (const [width, focused] of [
  [768, true],
  [767, false],
] as const)
  test(`the box ${focused ? "takes" : "does not take"} focus at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await reviews(page)
    if (focused) await expect(box(page)).toBeFocused()
    else await expect(box(page)).not.toBeFocused()
    await page.getByRole("button", { name: "Show answer" }).click()
    await ratingsReady(page)
    await page.getByRole("button", { name: "Remembered" }).click()
    await expect(
      page.getByRole("heading", { name: reviewLabel(2) })
    ).toBeVisible()
    if (focused) await expect(box(page)).toBeFocused()
    else await expect(box(page)).not.toBeFocused()
    // Widening or narrowing later moves no focus.
    await page.setViewportSize({ width: focused ? 600 : 1000, height: 900 })
    await page.waitForTimeout(200)
    if (focused) await expect(box(page)).toBeFocused()
    else await expect(box(page)).not.toBeFocused()
  })

test("a warm-up's box takes focus on desktop, on every prompt", async ({
  page,
}) => {
  await warmup(page)
  await expect(box(page)).toBeFocused()
  await page.getByRole("button", { name: "Show answer" }).click()
  await page.getByRole("button", { name: "Next" }).click()
  await expect(
    page.getByRole("heading", { name: /^Warm up 2 of/ })
  ).toBeVisible()
  await expect(box(page)).toBeFocused()
})

test("on a phone, Previous sits under the grades (J5) @phone", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1000) >= 768, "phone only")
  await reviews(page)
  await page.getByRole("button", { name: "Show answer" }).click()
  const forgot = await page
    .getByRole("button", { name: "Forgot" })
    .boundingBox()
  const previous = page.getByRole("button", { name: "Previous" })
  await expect(previous).toHaveCount(1)
  const prev = await previous.boundingBox()
  expect(prev!.y).toBeGreaterThanOrEqual(forgot!.y + forgot!.height)
})

test("the box is cut at 2,000 code points, but not while composing", async ({
  page,
}) => {
  await reviews(page)
  await box(page).fill("a".repeat(1999) + "😀😀")
  await expect(box(page)).toHaveValue("a".repeat(1999) + "😀")

  await box(page).fill("")
  const long = "字".repeat(2005)
  await box(page).evaluate((el: HTMLTextAreaElement, long) => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )!.set!
    el.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true })
    )
    set.call(el, long)
    el.dispatchEvent(
      new InputEvent("input", { bubbles: true, isComposing: true })
    )
  }, long)
  await expect(box(page)).toHaveValue(long)
  await box(page).evaluate((el: HTMLTextAreaElement) =>
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))
  )
  await expect(box(page)).toHaveValue("字".repeat(2000))
})

test("a look-back shows what was written, and nothing for an empty box", async ({
  page,
}) => {
  await reviews(page)
  await box(page).fill("every fourth year")
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Partly" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(2) })
  ).toBeVisible()
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Partly" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(3) })
  ).toBeVisible()

  await page.getByRole("button", { name: "Previous" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(2) })
  ).toBeVisible()
  await expect(page.getByText("You said:")).toBeVisible()
  await expect(youWrote(page)).toHaveCount(0)
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(
    page.getByRole("heading", { name: reviewLabel(1) })
  ).toBeVisible()
  await expect(youWrote(page)).toHaveText(/every fourth year$/)
})

test("a warm-up's look-back shows what was written", async ({ page }) => {
  await warmup(page)
  await box(page).fill("the key")
  await page.getByRole("button", { name: "Show answer" }).click()
  await page.getByRole("button", { name: "Next" }).click()
  await expect(
    page.getByRole("heading", { name: /^Warm up 2 of/ })
  ).toBeVisible()
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(
    page.getByRole("heading", { name: /^Warm up 1 of/ })
  ).toBeVisible()
  await expect(youWrote(page)).toHaveText(/the key$/)
})
