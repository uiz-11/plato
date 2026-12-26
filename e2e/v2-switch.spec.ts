import { expect, test } from "@playwright/test"

// What stays of the earlier switch-overs: addresses that are gone answer
// not-found, and the old player's keys leave the browser. The upgrade is in
// v2-upgrade.spec.ts.

test("every address of a course or a lesson answers with Plato's not-found page, and their APIs with 404", async ({
  page,
  request,
}) => {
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
    "/lesson/new",
    "/lesson/l1",
    "/subject/s1",
    "/notes/l1",
    "/settings/connections",
    "/settings/preferences",
  ]) {
    const res = await page.goto(path)
    expect(res!.status(), path).toBe(404)
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
      path
    ).toBeVisible()
  }
  for (const path of [
    "/api/builds/events",
    "/api/builds/b1",
    "/api/lessons/l1/events",
    "/api/chatgpt/events",
  ])
    expect((await request.get(path)).status(), path).toBe(404)
})

test("the old player's unsent answers and reading places are gone at the first page, v2's keys stay (D134) @phone", async ({
  page,
}) => {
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
