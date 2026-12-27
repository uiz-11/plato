import { dirname, isAbsolute, join, resolve } from "node:path"

type Env = Record<string, string | undefined>

/**
 * The folder where v2 kept the ChatGPT sign-in, whose files a start removes
 * (v3 D116): `PLATO_CREDENTIALS_DIR`, or `credentials/` beside the database.
 * Absolute in production, as for `PLATO_DB_PATH`.
 */
export function credentialsDir(env: Env = process.env): string {
  const dir = env.PLATO_CREDENTIALS_DIR
  if (dir) {
    if (env.NODE_ENV === "production" && !isAbsolute(dir))
      throw new Error(
        `PLATO_CREDENTIALS_DIR must be an absolute path, got "${dir}"`
      )
    return resolve(dir)
  }
  return join(dirname(resolve(env.PLATO_DB_PATH || "plato.db")), "credentials")
}
