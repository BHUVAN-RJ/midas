# Outside the page (AL-OUT)

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-OUT-01 | Widget: next alarm | core | small: alarm symbol, next time big, label, "Tue"; medium: next + 2 more |
| AL-OUT-02 | Widget on/off | on request | shell gap 5 (`reminder:` toggle from a widget) |
| AL-OUT-03 | Control Center / Lock Screen "Add Alarm" | on request | reuse study-timer `timer-controls.md` path |
| AL-OUT-04 | jess / agent tools | core | every page action is a tool (recipe.md 4) |

### AL-OUT-01 Widget blueprint

One glance answers: **when does my next alarm ring?**

| Size | Shows | Taps |
|---|---|---|
| small (required) | `alarm` symbol in accent, next time (title style), label, day ("Tue") | open |
| medium | next time large left; the next two after it right | open |
| large | none | — |

| State | Shows |
|---|---|
| Empty / all off | "No Alarm Set" with the symbol (zero state, never "Open Midas") |
| Skipped | the occurrence after the skip (`at` moved, so `next` is right) |
| Midnight | nothing changes; `upcoming` is not a day key |

Source: `{ next: { records: 'reminder:', when: 'upcoming', where: { $type: 'alarm.item' }, limit: 3 } }`.
Colours: background `{ light: '#FFFFFF', dark: '#000000' }`, accent `{ light: '#F08C00', dark: '#FF9F0A' }`.
Done checks: WIDGETS.md "Done means" 1–5; "?" menu has Add Widget and "How Alarm Works".
Open question for build [U]: whether `upcoming` excludes `done: true` records (off alarms); test it.
