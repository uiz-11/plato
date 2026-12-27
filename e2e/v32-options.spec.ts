import { expect, test } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.2 T001: a question's options are saved, and the page does not show them
// yet (T003).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

test("a question with options shows as the question alone", async ({
  page,
}) => {
  server.world.script([
    {
      steps: [
        {
          tool: "write_page",
          args: { type: "question", text: "Which one?", options: ["a", "b"] },
        },
      ],
    },
  ])
  const { url } = await server.start()
  const id = await newChat(url, "options-subject")
  await page.goto(`${url}/chat/${id}`)
  await page.getByRole("textbox", { name: "Your message" }).fill("Ask me")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByText("Which one?")).toBeVisible()

  // The options are there, and the page is given them after a reload too.
  await expect
    .poll(async () => {
      const got = await page.request.get(`${url}/api/chat/${id}/messages`)
      const { messages } = await got.json()
      return messages.map((m: { kind: string }) => m.kind)
    })
    .toEqual(["text", "question", "options"])
  await page.reload()
  await expect(page.getByText("Which one?")).toBeVisible()
  await expect(page.locator("[data-entry]")).toHaveCount(2)
})
