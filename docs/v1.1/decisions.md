# Decisions: Plato v1.1

- **D1** (T014) Persist each model step's token usage in build_step.usage and report it with npm run build:report. Why: T014 records plan usage per stage, and the response's usage was otherwise discarded.
- **D2** (T014) Keep the courses the real builds produced out of the repository; the CLI course is verified locally, not committed. Why: the default catalog starts empty (v1 spec), so the PR holds code and the record only.
- **D3** (T014) Judge consistency is observed across the attempts of the real builds and recorded, not tested. Why: a scripted model cannot show how a real judge varies, and no doc defines a measure.
- **D4** (T014) Admission from a server (research D1) is not tested; v1.1 is verified for installs on the learner's computer only. Why: no server was available, which is research D1's fallback.
