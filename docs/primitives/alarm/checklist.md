# Completeness checklist: alarm primitive

Items 1–48 are midas-intel `docs/research/alarms/ANALYSIS.md` section 2.6 (wording there).
Who answers each: **shell** (engine as built, AlarmKit), **page**, **gap** (`shell/alarm-gaps.md`),
**Apple** (outside Midas's control; on the CONCERNS list via the lead). Written 2026-11-28.

| Area | Items | Answered by | Blocks / proof |
|---|---|---|---|
| Rings on time, through Silent and Focus, until stopped | 1–4 | shell (AlarmKit); 1 partly Apple (forum 846063) | AL-RING-01; phone check |
| Volume as set, other app in front, call, headphones, Watch | 5–9 | Apple | AL-RING-01 known limits |
| Survives restart, force quit, iOS update, no network | 10–13 | shell (AlarmKit persists) | phone check |
| Low battery, no wake-ups for battery | 14 | shell (no keep-alive) | — |
| Same-minute and stacked alarms | 15, 16 | Apple | AL-ROW-08 warns |
| No ghost alarms; nothing delays a ring | 17, 18 | page (deleted = record deleted first) | test: delete cancels booking |
| Stop one action; ringing screen always appears | 19, 20 | Apple (iOS draws it) | — |
| Snooze exact, doesn't silence others; length chosen; limit | 21–23 | shell (9 min); 22–23 gap 2 | AL-SNOOZE-01/02 |
| Snooze card, nothing left after Stop | 24, 25 | shell; 25 Apple (forum 819556) | — |
| App learns Stop | 26 | gap 4 | AL-HIST-01 |
| Repeat on chosen days only; Stop keeps repeat; skip next | 27–29 | shell + page | AL-ADD-03, AL-ROW-04 tests |
| Specific future date | 30 | page (`at` fixed) | AL-ADD-05 (on request) |
| Zones, DST, manual clock change | 31–33 | shell (`timeZone`, wall clock) | test: 7:00 stays 7:00 after zone change |
| Alarms stay as set; see every alarm and next ring | 34, 35 | page | AL-HOME-01/02 tests |
| Shows when not booked; denied/revoked banner | 36, 40 | gap 1 | AL-HOME-04 |
| Label; sound | 37, 38 | page; 38 gap 3 | AL-ADD-04, AL-SOUND-01 |
| No paywall or onboarding | 39 | Midas rule | AL-HOME-03 |
| Hidden / Face ID-locked app: AlarmKit silently fails | 41 | Apple; "?" menu "How Alarm Works" says it [U] | — |
| Test alarm | 42 | page | AL-TEST-01 (on request) |
| Told about a missed alarm; history | 43, 44 | shell missed notice (Time Sensitive); 44 gap 4 | — |
| Deleting the Sidekick leaves no alarm ringing | 45 | gap 6 | — |
| No ads, no extra battery, no unasked redesign | 46–48 | Midas rules | — |

Also from the 2026-11-28 user research: AM/PM error visible before Save (AL-HOME-02 test),
wall of dead alarms (AL-ROW-03 test).
