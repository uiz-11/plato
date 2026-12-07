# Decisions: Plato v1.1

- **D1** (T014) Persist each model step's token usage in build_step.usage and report it with npm run build:report. Why: T014 records plan usage per stage, and the response's usage was otherwise discarded.
