#!/usr/bin/env python3
"""Compose the Alarm Sidekick's built-in wake sounds (founder, 2026-11-28, decision D8).

Every sound is made here from sine waves, so there is no licence to track. Each is 28 s
(AlarmKit plays files under 30 s and loops them), 44.1 kHz mono, written as WAV and converted to
CAF (IMA4, a format iOS alert sounds accept, ~4x smaller than PCM) with macOS `afconvert`.

Usage: python3 scripts/make-alarm-sounds.py <output-folder>
"""
import os
import subprocess
import sys
import wave

import numpy as np

RATE = 44100
LENGTH_SECONDS = 28.0


def note_frequency(semitones_from_a4):
    """Equal-tempered frequency, A4 = 440 Hz."""
    return 440.0 * (2.0 ** (semitones_from_a4 / 12.0))


def bell_tone(frequency, seconds, decay, partials):
    """A struck tone: a few partials, each fading exponentially."""
    time_axis = np.arange(int(seconds * RATE)) / RATE
    tone = np.zeros_like(time_axis)
    for ratio, weight in partials:
        tone += weight * np.sin(2 * np.pi * frequency * ratio * time_axis)
    envelope = np.exp(-time_axis / decay)
    attack_samples = int(0.004 * RATE)
    envelope[:attack_samples] *= np.linspace(0.0, 1.0, attack_samples)
    return tone * envelope


def place(track, sound, start_seconds, gain):
    """Mix `sound` into `track` from `start_seconds`, cut at the track's end."""
    start = int(start_seconds * RATE)
    if start >= len(track):
        return
    end = min(len(track), start + len(sound))
    track[start:end] += gain * sound[: end - start]


def empty_track():
    return np.zeros(int(LENGTH_SECONDS * RATE))


def rising_gain(seconds, start_gain, end_gain):
    """Loudness that grows across the track, so a sound starts soft and gets firmer."""
    return start_gain + (end_gain - start_gain) * (seconds / LENGTH_SECONDS)


SOFT_BELL = [(1.0, 1.0), (2.0, 0.35), (3.01, 0.12)]
MARIMBA = [(1.0, 1.0), (3.9, 0.25), (9.2, 0.05)]
PIANO_LIKE = [(1.0, 1.0), (2.0, 0.5), (3.0, 0.25), (4.0, 0.12), (5.0, 0.06)]


def make_sunrise():
    """Default: a slow major arpeggio that climbs and gets louder."""
    track = empty_track()
    steps = [-9, -5, -2, 3, 7, 10, 15, 10, 7, 3]
    beat = 0.5
    position = 0.0
    index = 0
    while position < LENGTH_SECONDS:
        semitone = steps[index % len(steps)]
        tone = bell_tone(note_frequency(semitone), 2.5, 0.9, SOFT_BELL)
        place(track, tone, position, rising_gain(position, 0.18, 0.6))
        position += beat
        index += 1
    return track


def make_chimes():
    """Wind-chime cluster: pentatonic notes at an even, unhurried pace."""
    track = empty_track()
    pentatonic = [3, 5, 7, 10, 12, 15, 17, 19]
    generator = np.random.default_rng(7)
    position = 0.0
    while position < LENGTH_SECONDS:
        semitone = pentatonic[generator.integers(len(pentatonic))]
        tone = bell_tone(note_frequency(semitone + 12), 3.0, 1.4, SOFT_BELL)
        place(track, tone, position, rising_gain(position, 0.15, 0.45))
        position += 0.35 + 0.25 * generator.random()
    return track


def make_marimba():
    """Bright marimba riff, repeated, a little louder each bar."""
    track = empty_track()
    riff = [0, 4, 7, 12, 7, 4, 9, 7]
    beat = 0.2
    position = 0.0
    index = 0
    while position < LENGTH_SECONDS:
        semitone = riff[index % len(riff)]
        tone = bell_tone(note_frequency(semitone), 0.8, 0.18, MARIMBA)
        place(track, tone, position, rising_gain(position, 0.3, 0.75))
        position += beat
        index += 1
        if index % len(riff) == 0:
            position += 0.6
    return track


def make_birds():
    """Bird-like chirps: fast upward sweeps in short groups."""
    track = empty_track()
    generator = np.random.default_rng(3)
    position = 0.2
    while position < LENGTH_SECONDS:
        chirp_count = 2 + generator.integers(3)
        for chirp in range(chirp_count):
            seconds = 0.09
            time_axis = np.arange(int(seconds * RATE)) / RATE
            start_frequency = 2600 + 600 * generator.random()
            sweep = start_frequency + 2200 * (time_axis / seconds)
            phase = 2 * np.pi * np.cumsum(sweep) / RATE
            envelope = np.sin(np.pi * time_axis / seconds) ** 2
            place(track, np.sin(phase) * envelope, position + chirp * 0.13, rising_gain(position, 0.18, 0.45))
        position += 0.9 + 1.2 * generator.random()
    return track


def make_piano():
    """Soft piano-like chords, I - V - vi - IV."""
    track = empty_track()
    chords = [[-9, -5, -2], [-2, 2, 5], [0, 3, 7], [-4, 0, 3]]
    position = 0.0
    index = 0
    while position < LENGTH_SECONDS:
        chord = chords[index % len(chords)]
        for offset, semitone in enumerate(chord):
            tone = bell_tone(note_frequency(semitone), 3.5, 1.2, PIANO_LIKE)
            place(track, tone, position + offset * 0.12, rising_gain(position, 0.12, 0.38))
        position += 1.75
        index += 1
    return track


def beep_pattern(frequency, beep_seconds, gap_seconds, group, group_gap, start_gain, end_gain, square):
    """Alarm-clock beeps in groups. `square` gives a harder, buzzier edge."""
    track = empty_track()
    time_axis = np.arange(int(beep_seconds * RATE)) / RATE
    wave_shape = np.sin(2 * np.pi * frequency * time_axis)
    if square:
        wave_shape = np.tanh(4.0 * wave_shape)
    fade = np.ones_like(time_axis)
    edge = int(0.005 * RATE)
    fade[:edge] = np.linspace(0, 1, edge)
    fade[-edge:] = np.linspace(1, 0, edge)
    beep = wave_shape * fade
    position = 0.0
    while position < LENGTH_SECONDS:
        for step in range(group):
            place(track, beep, position + step * (beep_seconds + gap_seconds), rising_gain(position, start_gain, end_gain))
        position += group * (beep_seconds + gap_seconds) + group_gap
    return track


def make_classic():
    """Plain digital alarm clock: four beeps, pause."""
    return beep_pattern(2000, 0.08, 0.07, 4, 0.55, 0.3, 0.6, False)


def make_pulse():
    """A low, steady pulse, firmer than chimes, gentler than classic."""
    return beep_pattern(660, 0.25, 0.25, 2, 0.5, 0.25, 0.55, False)


def make_loud():
    """For heavy sleepers: fast, buzzy, full volume from the start."""
    return beep_pattern(1750, 0.11, 0.05, 6, 0.25, 0.85, 0.95, True)


SOUNDS = {
    "sunrise": make_sunrise,
    "chimes": make_chimes,
    "marimba": make_marimba,
    "birds": make_birds,
    "piano": make_piano,
    "classic": make_classic,
    "pulse": make_pulse,
    "loud": make_loud,
}


def normalise(track, peak):
    """Scale so the loudest sample is `peak` (0..1); avoids clipping."""
    loudest = np.max(np.abs(track))
    if loudest == 0:
        return track
    return track * (peak / loudest) if loudest > peak else track


def write_wav(path, track):
    samples = np.clip(track, -1.0, 1.0)
    pcm = (samples * 32767).astype("<i2")
    with wave.open(path, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(RATE)
        output.writeframes(pcm.tobytes())


def main():
    output_folder = sys.argv[1]
    os.makedirs(output_folder, exist_ok=True)
    for name, make_sound in SOUNDS.items():
        track = normalise(make_sound(), 0.95)
        wav_path = os.path.join(output_folder, name + ".wav")
        caf_path = os.path.join(output_folder, name + ".caf")
        write_wav(wav_path, track)
        subprocess.run(["afconvert", "-f", "caff", "-d", "ima4", wav_path, caf_path], check=True)
        os.remove(wav_path)
        print(caf_path)


if __name__ == "__main__":
    main()
