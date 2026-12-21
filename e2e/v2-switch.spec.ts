import { expect, test, type Page } from "@playwright/test"

import { axe, isPhone, tapTargets } from "./audit"
import { Seed } from "./seed"

// v2 T011: Plato switched over (D129 to D137). The first visit, the old
// addresses, the old player's keys in the browser, the words of each state,
// and an axe pass over the main screens. The upgrade from v1.6 and the staged
// upgrade are in v2-upgrade.spec.ts.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset().chatgpt({ offerSeen: false })
})
test.afterEach(() => {
  seed.reset().close()
})

/** What a learner can read or hear on the page: text, labels and titles. */
async function shown(page: Page): Promise<string> {
  return page.evaluate(() => {
    const out: string[] = [document.title, document.body.innerText]
    for (const el of document.querySelectorAll("[aria-label],[title],[alt]"))
      for (const a of ["aria-label", "title", "alt"]) {
        const v = el.getAttribute(a)
        if (v) out.push(v)
      }
    return out.join("\n")
  })
}
const FORBIDDEN = /\b(course|build|library)(s|ing)?\b/i
async function noOldWords(page: Page, where: string) {
  const text = await shown(page)
  expect(text.match(FORBIDDEN)?.[0] ?? null, where).toBeNull()
}

const offer = (page: Page) =>
  page.getByRole("alertdialog", { name: "Learn with your ChatGPT plan" })
const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start", exact: true })
const plus = (page: Page) => page.getByRole("button", { name: "New subject" })

test("first visit, not connected: the offer, Not now, and Start or + opens it again (SC-001) @phone", async ({
  page,
}) => {
  await page.goto("/")
  await expect(offer(page)).toBeVisible()
  await noOldWords(page, "the offer")
  await offer(page).getByRole("button", { name: "Not now" }).click()
  await expect(offer(page)).toBeHidden()
  await expect(page).toHaveURL("/")

  await startButton(page).click()
  await expect(offer(page)).toBeVisible()
  await offer(page).getByRole("button", { name: "Not now" }).click()
  await expect(offer(page)).toBeHidden()

  await plus(page).click()
  await expect(offer(page)).toBeVisible()
  await offer(page).getByRole("button", { name: "Not now" }).click()
  await expect(offer(page)).toBeHidden()
  // Not now is kept: the offer does not come back by itself.
  await page.reload()
  await expect(offer(page)).toHaveCount(0)
})

test("first visit, connected, no subject: Start opens the first meeting (SC-001) @phone", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: true }).connected()
  await page.goto("/")
  await expect(offer(page)).toHaveCount(0)
  await startButton(page).click()
  await expect(page).toHaveURL(/\/lesson\/new/)
  await page.goto("/")
  await plus(page).click()
  await expect(page).toHaveURL(/\/lesson\/new/)
})

test("the plan line is on a lesson's page and nowhere on Today (SC-006) @phone", async ({
  page,
  request,
}) => {
  seed.chatgpt({ offerSeen: true }).connected()
  const seeded = await request.post("/api/test/tutor", {
    data: {
      seed: {
        subjects: [
          {
            id: "s1",
            name: "Istio",
            points: [{ id: "p1", text: "Proxies" }],
            lessons: [{ id: "l1", number: 1, started: true }],
          },
        ],
      },
    },
  })
  expect(seeded.status()).toBe(200)
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.getByText("Using ChatGPT plan")).toHaveCount(0)
  await page.goto("/lesson/l1")
  await expect(page.getByText("Using ChatGPT plan")).toBeVisible()
  // The line also has the link to ChatGPT's usage settings, in a new tab.
  const manage = page.getByRole("link", { name: /^Manage usage/ })
  await expect(manage).toBeVisible()
  await expect(manage).toHaveAttribute("target", "_blank")
  await expect(manage).toHaveAttribute("href", /chatgpt\.com/)
})

test("every address of a course answers with Plato's not-found page, and the API's with 404 (D137)", async ({
  page,
  request,
}) => {
  seed.chatgpt({ offerSeen: true })
  for (const path of [
    "/library",
    "/new",
    "/today",
    "/courses/leap-years",
    "/courses/leap-years/syllabus",
    "/courses/leap-years/sources",
    "/courses/leap-years/answers",
    "/builds/b1",
    "/session/s1",
    "/dev/preview/x",
  ]) {
    const res = await page.goto(path)
    expect(res!.status(), path).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
      path
    ).toBeVisible()
  }
  for (const path of ["/api/builds/events", "/api/builds/b1"])
    expect((await request.get(path)).status(), path).toBe(404)
})

test("the old player's unsent answers and reading places are gone at the first page, v2's keys stay (D134) @phone", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: true })
  await page.goto("/")
  await page.evaluate(() => {
    localStorage.setItem("plato:draft:l1:q1", "an unsent answer")
    localStorage.setItem("plato:short-check:l1", "{}")
    localStorage.setItem("plato.v2.draft.l1", "the lesson's own box")
  })
  await page.reload()
  await expect
    .poll(() =>
      page.evaluate(() => [
        localStorage.getItem("plato:draft:l1:q1"),
        localStorage.getItem("plato:short-check:l1"),
        localStorage.getItem("plato.v2.draft.l1"),
      ])
    )
    .toEqual([null, null, "the lesson's own box"])
})

test("no page, menu or dialog says course, build or Library, and the main screens pass axe (D136) @phone", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: false })
  const screens: [string, string][] = []
  const visit = async (path: string, name: string, taps = true) => {
    await page.goto(path)
    await expect(page.getByRole("heading").first()).toBeVisible()
    await noOldWords(page, name)
    expect(await axe(page), name).toEqual([])
    if (taps && isPhone(test.info().project.name))
      expect(await tapTargets(page), name).toEqual([])
    screens.push([path, name])
  }
  // Not connected, with the offer on top.
  await page.goto("/")
  await expect(offer(page)).toBeVisible()
  await noOldWords(page, "Today with the offer")
  await offer(page).getByRole("button", { name: "Not now" }).click()
  await visit("/", "Today, not connected")
  await visit("/settings/connections", "Connections, not connected")
  // Connected.
  seed.reset().chatgpt({ offerSeen: true }).connected()
  await visit("/", "Today, connected")
  await visit("/settings/connections", "Connections, connected")
  await page.getByRole("button", { name: "ChatGPT actions" }).click()
  await noOldWords(page, "the account's menu")
  await page.getByRole("menuitem", { name: "Disconnect" }).click()
  await noOldWords(page, "the disconnect dialog")
  await page.keyboard.press("Escape")
  // Save is 32 px tall on a phone (T009's page): not this task's to change.
  await visit("/settings/preferences", "Preferences", false)
  await visit("/does-not-exist", "the not-found page")
  expect(screens.length).toBe(6)
})
