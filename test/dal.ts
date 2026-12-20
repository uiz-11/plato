import { dirname, join } from "node:path"

import { vi } from "vitest"

import type { Db } from "@/lib/db/client"

import { createTestDb } from "./db"

// DAL and action tests (§10): a fresh migrated SQLite file as the app's
// database, and the passcode gate off. Files using this also mock
// `next/headers` and `next/cache` (see `nextMocks`).

const g = globalThis as { __platoDb?: Db }

export function setupDal(): { db: Db; close: () => void } {
  const t = createTestDb()
  g.__platoDb = t.db
  // An empty built folder beside the test database.
  vi.stubEnv("PLATO_BUILT_DIR", join(dirname(t.path), "built"))
  vi.stubEnv("PLATO_PASSCODE", "")
  vi.stubEnv("PLATO_COOKIE_SECRET", "")
  vi.stubEnv("PLATO_TEST_HOOKS", "")
  vi.stubEnv("PLATO_TIME_ZONE", "UTC")
  return {
    db: t.db,
    close() {
      delete g.__platoDb
      t.close()
      vi.unstubAllEnvs()
    },
  }
}

/** Turns the passcode gate on. Requests carry no cookie, so they are refused. */
export function lockGate(): void {
  vi.stubEnv("PLATO_PASSCODE", "a-test-passcode-of-enough-length")
  vi.stubEnv("PLATO_COOKIE_SECRET", "a-test-secret")
}
