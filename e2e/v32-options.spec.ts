import { expect, test } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.2 T002: a press through the chat's own route.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

test("a press goes through the chat's route", async ({ page }) => {
  server.world.script([
    {
      steps: [
        {
          tool: "write_page",
          args: { type: "question", text: "Which?", options: ["a", "b"] },
        },
      ],
    },
  ])
  const { url } = await server.start()
  const id = await newChat(url, "press-subject")
  await page.goto(`${url}/chat/${id}`)
  await page.getByRole("textbox", { name: "Your message" }).fill("Ask me")
  await page.getByRole("button", { name: "Send" }).click()
  const messages = async () => {
    const got = await page.request.get(`${url}/api/chat/${id}/messages`)
    return (await got.json()).messages as { id: number; kind: string }[]
  }
  await expect.poll(async () => (await messages()).length).toBe(3)

  const entry = (await messages())[2].id
  const press = () =>
    page.request.post(`${url}/api/chat/${id}/say`, {
      headers: { origin: url },
      data: { id: "press-from-e2e", option: { entry, index: 1 } },
    })
  expect((await press()).status()).toBe(200)
  expect(await (await press()).json()).toMatchObject({ duplicate: true })
  await expect(page.locator("[data-entry=learner]").last()).toHaveText(/b/)
  expect((await messages())[3]).toMatchObject({
    text: "b",
    option: { entry, index: 1 },
  })
})
