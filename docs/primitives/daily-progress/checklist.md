# Completeness checklist: daily progress primitive

What a complete daily progress Sidekick must handle, from the leave reasons and loves in midas-intel
`docs/research/daily-progress/ANALYSIS.md` §2-§4. Written 2026-11-28.

| # | Item | Blocks | Proved by |
|---|---|---|---|
| 1 | Nothing is lost: goals, days, reviews survive reload, update, reinstall | records.md | records round-trip; reload keeps all |
| 2 | Day strings never move with time zone or DST | records.md | goal on 2026-11-01 stays there after zone change |
| 3 | Adding a goal is one line; no setup on first open | PG-GOAL-02, PG-SET-02 | first open shows Today, no sheet |
| 4 | A cap nudges, never blocks | PG-GOAL-01 | Add Anyway adds a 4th |
| 5 | Partial progress shows; the count never lies | PG-DAY-01 | 1/3 with 50% fill |
| 6 | A forgotten check-in is not a failure (log yesterday) | PG-DAY-05 | tick yesterday at 09:00 keeps streak |
| 7 | Rest days keep the streak | PG-STK-02 | rest Sat, met Fri and Sun → 3 |
| 8 | A broken streak is never announced; history never resets | PG-STK-03, PG-REV-05 | no break text in any state; grid keeps old months |
| 9 | Unfinished goals: never red, never piled up; chosen model applied | PG-DAY-04 | ask / carry / drop each |
| 10 | Reminder never fires after the review is done | PG-OUT-01 | listen goal met after review |
| 11 | Double tick (page + widget + jess) never double counts | PG-GOAL-04, records.md §1 | two ticks → one done, `doneAt` kept |
| 12 | Timer minutes counted exactly: no deleted, no running, right day | PG-SRC-01 | session set |
| 13 | Timer absent or not allowed: no error, time goals by hand | PG-SRC-01 | empty read → no chips |
| 14 | Widget answers at empty, typical, all done, midnight | PG-OUT-03 | widget checker fills at each |
| 15 | Every action is a jess tool | PG-OUT-04 | one check per tool |
| 16 | Titles shown as text, never run | PG-GOAL | HTML title escaped |
| 17 | Light and dark, large text | PG-SET-04 | renders |
