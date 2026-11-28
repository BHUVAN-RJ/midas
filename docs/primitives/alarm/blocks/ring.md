# Ringing (AL-RING, AL-SNOOZE, AL-SOUND, AL-TEST, AL-HIST, AL-VOICE)

What happens at ring time. All drawn by iOS (AlarmKit) through the shell's engine; the page only
writes the record. Sources: `ALARMKIT-2026-11-28.md`, `docs/NOTIFICATIONS.md` 5 and 7.

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-RING-01 | Ringing screen | core | iOS full screen: label, "Alarm" (Sidekick name), Stop (iOS), Snooze; shell has it |
| AL-SNOOZE-01 | Snooze countdown card | core | 9 min, Lock Screen + Dynamic Island card with Stop; shell has it |
| AL-SNOOZE-02 | Snooze length / no snooze | on request | 5, 9, 10, 15 min or off per alarm; shell gap 2 |
| AL-SOUND-01 | Sound choice | on request | 6–8 bundled sounds incl. plain beep; shell gap 3; preview needs page audio (voice-notes `page-audio.md`) |
| AL-TEST-01 | Test alarm | on request | "Test" rings once in 1 min, exactly like a real one (checklist 42) |
| AL-HIST-01 | Ring history | on request | rang / stopped / snoozed / missed; shell gap 4 |
| AL-VOICE-01 | Voice note as the ring or after Stop | on request | from Voice Notes; cross-Sidekick read + `Library/Sounds` copy |

Not possible with AlarmKit (Apple DTS; do not offer): fade-in, volume per alarm, vibrate-only,
louder than system, a mission before Stop, our own ringing screen, music over 30 s.

### AL-RING-01 Ringing screen

**What it is.** iOS draws it. Title = `title` (label), app = Midas, subtitle Sidekick name; Stop
by iOS; Snooze ours. Rings through Silent and every Focus; forwarded to Apple Watch; survives
restart and force quit (checklist 2, 3, 4, 10, 11).

**Known limits** (CONCERNS list, via lead): late or silent until the phone is woken (forum
846063, open); the Stop vs Snooze layout is Apple's (leave 2, not ours to fix); a side-button
press stops every ringing alarm.

**Fallback.** AlarmKit denied or iOS < 26: a Time Sensitive notification at the time, default
sound, not through Silent. AL-HOME-04 tells the person.

### AL-SNOOZE-01 Countdown card

After Snooze: the shell's L7 card, "rings again at 7:09 AM", time left, Done and Stop
(`AlarmCountdownActivity.swift`). Done on an alarm means "stop and don't ring again for this
occurrence"; for a one-time alarm it also turns it off.

### AL-VOICE-01 Voice note

Founder brief: "can later attach a voice note from Voice Notes". Two shapes for later: (a) the
voice note is the ring sound (cut to 30 s, AlarmKit limit); (b) the alarm rings normally and the
voice note plays when the Sidekick opens after Stop. (b) needs only cross-Sidekick read and page
audio; (a) also needs the `Library/Sounds` copy. Owner of recording: voice-notes.
