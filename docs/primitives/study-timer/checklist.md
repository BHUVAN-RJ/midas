# Completeness checklist: timer primitive

Items from midas-intel `docs/research/study-timer/group-d-platform.md` Part 2 (D1–D58), tied to
blocks and tests. Item wording is in the research file. Written 2026-11-28.

| Area | Items | Blocks | Proved in the prototype |
|---|---|---|---|
| Time is right after background, kill, reboot, reload | D1–D4, D8 | records.md, ST-RUN-02 | reload mid-countdown shows the right time ("Jump +30 min" test button) |
| Clock change, DST, time zones | D5–D7 | records.md (UTC instants + zone) | — (build: unit tests on elapsed math) |
| Totals add up; running included | D9–D11 | ST-STAT-01, ST-TRACK-01 | Today total = sum of rows, running counted live |
| End alert: closed, Focus, Silent, permission, fallback | D12–D15, D19–D22 | ST-OUT-01, alarm gaps 1–2 | end alert record shown in the debug strip |
| Pause/stop/extend move or cancel the alert and card | D16–D18 | ST-RUN-02, 06 | debug strip shows `reminder:` and `activity:` follow |
| Card and widget agree with the page | D23–D30 | ST-OUT-02, 03, `shell/live-timer.md` | Lock Screen preview mirrors the page |
| Start/stop/forget: one tap, switch, overlap, double tap, short | D31–D38 | ST-RUN-01, ST-EDIT-03 | "Still Going?" via the 6 h test button; double tap ignored |
| Midnight, week start, goals mid-period, countdown early/overtime | D39–D45 | records.md split, ST-STAT, ST-GOAL, ST-RUN-03 | overtime shows +m:ss; stop logs real time |
| Edit, add, delete, rename, validation | D46–D50 | ST-EDIT-01..04, ST-TRACK-02 | edit sheet refuses end before start; Undo |
| Offline, two devices | D51–D55 | store (op log), `shell/live-timer.md` | — (shell/store) |
| Export, voice, agent tools | D56–D58 | ST-X-05, recipe §3 | — (build) |

Open gaps for the founder: live-timer A or B (AlarmKit timer); widget start button and count-up
piece (shell); whether a midnight split is wanted (Toggl and Clockify keep the start day, unsplit).
