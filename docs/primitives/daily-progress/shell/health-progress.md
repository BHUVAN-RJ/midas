# Brief: Apple Health as automatic goal progress (on request), 2026-11-28

**Status:** Draft, on request, not approved to build.

Why: group-c §12, 137 mentions ("reduces the friction"); Streaks completes goals from 80+ Health
types (group-b 3.8). Screen Time minutes cannot be read by any third-party app (Apple forum).

Shape [U], following the Apple Reminders import precedent (request records, no bridge, PRODUCT §5):
the page writes `request:<id>` `{ kind: "health.read", types: ["stepCount"], day: "YYYY-MM-DD" }`;
the shell asks the HealthKit permission once, reads the day's sum and writes it back as the
request's result. Goals get `source: { health: "stepCount" }`. Needs `NSHealthShareUsageDescription`
(one full sentence, WRITING rule 10) and the HealthKit entitlement. Guideline 4.7.2 (native APIs to
mini apps) applies as for every request record (PRODUCT §5, 2026-10-22 research).

Open for the founder: which Health types; read in the background (widget fresh) or on open only.
