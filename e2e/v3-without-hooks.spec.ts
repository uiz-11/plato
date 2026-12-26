import { expect, test } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer } from "./v3-harness"

// Every other test of the chat starts the server with PLATO_TEST_HOOKS=1, so a
// switch left on one of its addresses would pass them and be not-found on the
// learner's Plato. This one starts it as the learner does (v3 T009).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

test("without test hooks: Subjects, Settings, a new subject, a message and its answer", async ({
  page,
}) => {
  server.world.script([
    {
      steps: [
        {
          tool: "write_page",
          args: { type: "text", text: "Here is the answer." },
        },
      ],
    },
  ])
  const { url } = await server.start({ hooks: false })
  // The server has none: an address of the tests is not there.
  expect((await page.request.get(`${url}/api/test/clock`)).status()).toBe(404)

  await page.goto(`${url}/settings`)
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings" })
  ).toBeVisible()
  await page.goto(`${url}/`)
  await expect(page.getByText("No subjects yet.")).toBeVisible()

  await page.getByRole("button", { name: "New subject" }).click()
  await page
    .getByRole("textbox", { name: "Your message" })
    .fill("Teach me something")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByText("Here is the answer.")).toBeVisible()
})
