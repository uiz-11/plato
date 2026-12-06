# Decisions: Plato v1.2

Decisions the spec and plan leave open, one line each.

- **D1** (T009) The earlier pre-deploy backup is restored only when the previous version refuses the data as migrated by a newer version (FR-013). Why: any other failure would drop data saved since.
- **D2** (T009) The interrupted deploy's version served if it answers within a minute or was stopped cleanly (exit 0 or 143). Why: one that refuses the data crash-loops and never answers.
- **D3** (T009) A left `plato-previous` that answers read the data, so the run drops the record and records its own backup. Why: the previous version reads that backup's data.
- **D4** (T009) If Docker fails mid-run after a step succeeded, the operator recovers by hand. Why: the spec leaves a failed rollback to the operator.
- **D5** (T009) A deploy whose new version never started still ends *Rolled back* if the previous version runs on the earlier backup. Why: its data changed, which *Not deployed* rules out.
