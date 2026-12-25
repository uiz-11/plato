// Runs once at server start, before any request is handled (§4).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  // `next build` sets this; the build must never create a database (§6).
  if (process.env.NEXT_PHASE === "phase-production-build") return
  // Refuse to start with a missing passcode, an unknown time zone, a bad
  // database path or no content (§8.5, §12.1).
  const { checkEnvOrExit } = await import("./lib/env")
  checkEnvOrExit()
  // One Plato per database: before anything is written (v1.6 FR-004).
  const { lockOrExit } = await import("./lib/db/lock")
  const { dbPath } = await import("./lib/db/client")
  lockOrExit(dbPath())
  // The service ends at once on SIGTERM: Next waits for open event streams,
  // which never end, and launchd would kill it after 20 s (v1.6 D13).
  if (process.env.PLATO_SERVICE === "1")
    process.on("SIGTERM", () => process.exit(0))
  // Swap in a staged restore, then migrate (§12.2).
  const { migrateOrExit } = await import("./lib/db/migrate")
  migrateOrExit()
  // Nothing of a deleted subject left in the files, before anything else uses
  // the database (v2.3 D10).
  const { cleanAtStart } = await import("./lib/db/clean")
  cleanAtStart(dbPath())
  // A teacher's program that a killed Plato left is ended, and its files go
  // (v3 T001 D14). Only after the lock: another Plato's teacher is not ours.
  const { dirname } = await import("node:path")
  const { clearTeacherAtStart, PROGRAM } = await import("./lib/teacher/claude")
  clearTeacherAtStart({
    program: process.env.PLATO_CLAUDE || PROGRAM,
    dataDir: dirname(dbPath()),
  })
  // The service backs itself up once a day (v1.6 FR-008).
  const { startDailyBackup } = await import("./lib/db/backup-start")
  startDailyBackup()
  // v2: calls left running by a dead process are marked failed, then the
  // worker looks once a minute (v2 plan: A turn, After the lesson).
  const { startTutorWorker } = await import("./lib/tutor/app")
  startTutorWorker()
}
