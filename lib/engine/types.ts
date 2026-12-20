// Shapes the engine and the database share. The DB schema imports these to
// type its JSON columns; the engine never imports the DB (§3.1).

/** The session lengths a learner can choose (spec F8). */
export type SessionMinutes = 10 | 15 | 20 | 30

export type Grade = "forgot" | "partly" | "remembered"

/** A learning day, `YYYY-MM-DD` (§7.1). */
export type Day = string
