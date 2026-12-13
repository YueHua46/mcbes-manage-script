"""Generate the original CreeperMenu quest feedback sound family.

Usage: python tools/generate_quest_sounds.py --ffmpeg /path/to/ffmpeg
The synthesis is deterministic and uses no sampled or third-party audio.

Acoustic & musical design:
- Stereo 44.1kHz synthesis with physical-modeling Karplus-Strong plucked harp,
  woody marimba mallet transients, crystal celesta harmonics, warm brass/string
  pads, modal metallic coin clinks, soft parchment rustle, and algorithmic
  stereo hall reverb.
- Distinct tonal identities per rarity:
  - common (C major): cozy wooden marimba + gentle harp
  - rare (D major): sparkling harp + bright celesta
  - epic (F major): sweeping harp + celesta + warm orchestral pad
  - legendary (G major): heroic French-horn chord + concert harp glissando + cathedral shimmer
"""

from __future__ import annotations

import argparse
import hashlib
import math
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

SAMPLE_RATE = 44_100
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "resource_packs" / "CreeperMenu" / "sounds" / "quest"


def note_freq(name: str) -> float:
    """Convert scientific pitch notation (e.g., 'C4', 'F#5') to Hz."""
    semitones = {
        "C": -9,
        "C#": -8,
        "Db": -8,
        "D": -7,
        "D#": -6,
        "Eb": -6,
        "E": -5,
        "F": -4,
        "F#": -3,
        "Gb": -3,
        "G": -2,
        "G#": -1,
        "Ab": -1,
        "A": 0,
        "A#": 1,
        "Bb": 1,
        "B": 2,
    }
    pitch = name[:-1]
    octave = int(name[-1])
    midi_offset = semitones[pitch] + (octave - 4) * 12
    return 440.0 * (2.0 ** (midi_offset / 12.0))


def seeded_rng(tag: str) -> np.random.Generator:
    digest = hashlib.sha256(tag.encode("utf-8")).digest()
    seed = int.from_bytes(digest[:8], "little")
    return np.random.default_rng(seed)


def mix_stereo(buf: np.ndarray, mono: np.ndarray, start_sec: float, gain: float, pan: float = 0.0) -> None:
    """Mix a mono voice into stereo buffer with constant-power panning (-1..+1)."""
    start = int(round(start_sec * SAMPLE_RATE))
    if start >= buf.shape[1] or len(mono) == 0:
        return
    end = min(buf.shape[1], start + len(mono))
    seg = mono[: end - start]
    angle = (max(-1.0, min(1.0, pan)) + 1.0) * (math.pi * 0.25)
    left_g = math.cos(angle) * gain
    right_g = math.sin(angle) * gain
    buf[0, start:end] += seg * left_g
    buf[1, start:end] += seg * right_g


def one_pole_lowpass(x: np.ndarray, cutoff_hz: float) -> np.ndarray:
    rc = 1.0 / (2.0 * math.pi * max(20.0, cutoff_hz))
    dt = 1.0 / SAMPLE_RATE
    alpha = dt / (rc + dt)
    out = np.empty_like(x)
    y = 0.0
    for i in range(len(x)):
        y += alpha * (float(x[i]) - y)
        out[i] = y
    return out


def one_pole_highpass(x: np.ndarray, cutoff_hz: float) -> np.ndarray:
    rc = 1.0 / (2.0 * math.pi * max(10.0, cutoff_hz))
    dt = 1.0 / SAMPLE_RATE
    alpha = rc / (rc + dt)
    out = np.empty_like(x)
    y = 0.0
    prev_x = 0.0
    for i in range(len(x)):
        cur_x = float(x[i])
        y = alpha * (y + cur_x - prev_x)
        prev_x = cur_x
        out[i] = y
    return out


def synth_marimba(freq: float, duration: float, rng: np.random.Generator) -> np.ndarray:
    """Warm wooden marimba with soft mallet strike transient."""
    n = int(duration * SAMPLE_RATE)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    attack = np.minimum(1.0, t / 0.0045)
    # Marimba bars have strong fundamental + fast-decaying ~3.98x overtone + gentle 2nd
    body = (
        1.00 * np.sin(2.0 * math.pi * freq * t) * np.exp(-5.2 * t / max(duration, 0.12))
        + 0.24 * np.sin(2.0 * math.pi * freq * 3.98 * t) * np.exp(-26.0 * t)
        + 0.10 * np.sin(2.0 * math.pi * freq * 2.00 * t) * np.exp(-14.0 * t)
    )
    # Soft wooden mallet thump
    thump_len = min(n, int(0.018 * SAMPLE_RATE))
    noise = rng.standard_normal(thump_len)
    mallet = one_pole_lowpass(noise, min(2800.0, freq * 3.2)) * np.exp(-np.arange(thump_len) / (0.004 * SAMPLE_RATE))
    out = body * attack
    out[:thump_len] += mallet * 0.22
    fade = np.minimum(1.0, (duration - t) / 0.04)
    return out * np.maximum(0.0, fade)


def synth_harp(freq: float, duration: float, rng: np.random.Generator, brightness: float = 0.65) -> np.ndarray:
    """Karplus-Strong plucked acoustic harp string."""
    n = int(duration * SAMPLE_RATE)
    period = max(2, int(round(SAMPLE_RATE / freq)))
    # Filtered noise burst for warm finger pluck excitation
    exc = rng.standard_normal(period)
    exc = exc - np.mean(exc)
    exc = one_pole_lowpass(exc, 1200.0 + brightness * 3600.0)
    # Blend gentle sine pluck body so pitch center is rock-solid
    exc += 0.35 * np.sin(2.0 * math.pi * np.arange(period) / period)

    out = np.zeros(n, dtype=np.float64)
    ring = exc.copy()
    decay = 0.9968 if freq < 450.0 else (0.9956 if freq < 900.0 else 0.9942)
    damp = 0.42 + 0.18 * (1.0 - brightness)

    idx = 0
    prev = float(ring[-1])
    for i in range(n):
        cur = float(ring[idx])
        out[i] = cur
        nxt = decay * ((1.0 - damp) * cur + damp * prev)
        ring[idx] = nxt
        prev = cur
        idx += 1
        if idx == period:
            idx = 0

    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    env = np.minimum(1.0, t / 0.003) * np.maximum(0.0, np.minimum(1.0, (duration - t) / 0.09))
    return out * env


def synth_celesta(freq: float, duration: float, rng: np.random.Generator) -> np.ndarray:
    """Delicate crystal celesta / music-box bell with soft felt hammer click."""
    n = int(duration * SAMPLE_RATE)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    attack = np.minimum(1.0, t / 0.0035)
    # Soft shimmer partials; upper partials decay swiftly so it never sounds shrill
    sig = (
        1.00 * np.sin(2.0 * math.pi * freq * t) * np.exp(-3.4 * t)
        + 0.34 * np.sin(2.0 * math.pi * freq * 2.001 * t) * np.exp(-6.8 * t)
        + 0.14 * np.sin(2.0 * math.pi * freq * 3.004 * t) * np.exp(-12.5 * t)
        + 0.07 * np.sin(2.0 * math.pi * freq * 5.012 * t) * np.exp(-22.0 * t)
    )
    click_len = min(n, int(0.009 * SAMPLE_RATE))
    click = one_pole_lowpass(rng.standard_normal(click_len), 4200.0) * np.exp(
        -np.arange(click_len) / (0.002 * SAMPLE_RATE)
    )
    sig[:click_len] += click * 0.14
    fade = np.maximum(0.0, np.minimum(1.0, (duration - t) / 0.10))
    return sig * attack * fade


def synth_warm_pad(freq: float, duration: float, attack_sec: float = 0.08, brassy: float = 0.25) -> np.ndarray:
    """Warm orchestral string / French horn pad with subtle chorus detuning and gentle vibrato."""
    n = int(duration * SAMPLE_RATE)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    vib = 1.0 + 0.0022 * np.sin(2.0 * math.pi * 4.8 * t) * np.minimum(1.0, t / 0.35)

    # Three subtly detuned chorus voices for lush warmth
    sig = np.zeros(n, dtype=np.float64)
    for detune in (-0.0032, 0.0, 0.0034):
        f = freq * (1.0 + detune)
        phase = 2.0 * math.pi * np.cumsum(f * vib) / SAMPLE_RATE
        voice = (
            1.00 * np.sin(phase)
            + (0.42 + 0.22 * brassy) * np.sin(2.0 * phase)
            + (0.18 + 0.18 * brassy) * np.sin(3.0 * phase)
            + (0.06 + 0.10 * brassy) * np.sin(4.0 * phase)
            + (0.03 + 0.05 * brassy) * np.sin(5.0 * phase)
        )
        sig += voice / 3.0

    # Gentle attack bloom & smooth release
    att = np.minimum(1.0, t / max(0.015, attack_sec)) ** 1.4
    rel_start = max(attack_sec, duration * 0.42)
    rel = np.where(t <= rel_start, 1.0, np.exp(-3.4 * (t - rel_start) / max(0.08, duration - rel_start)))
    tail_fade = np.maximum(0.0, np.minimum(1.0, (duration - t) / 0.14))
    shaped = sig * att * rel * tail_fade
    return one_pole_lowpass(shaped, 1650.0 + brassy * 1400.0)


def synth_coin_clink(base_hz: float, duration: float, rng: np.random.Generator) -> np.ndarray:
    """Crisp metallic gold-coin clink using inharmonic modal ring resonances."""
    n = int(duration * SAMPLE_RATE)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    modes = (
        (1.00, 1.00, 16.0),
        (1.52, 0.62, 22.0),
        (2.14, 0.40, 29.0),
        (2.87, 0.24, 38.0),
        (3.61, 0.14, 48.0),
    )
    sig = np.zeros(n, dtype=np.float64)
    for ratio, amp, decay in modes:
        sig += amp * np.sin(2.0 * math.pi * base_hz * ratio * t) * np.exp(-decay * t)

    hit_len = min(n, int(0.006 * SAMPLE_RATE))
    hit = one_pole_highpass(rng.standard_normal(hit_len), 2600.0) * np.exp(
        -np.arange(hit_len) / (0.0014 * SAMPLE_RATE)
    )
    sig[:hit_len] += hit * 0.35
    env = np.minimum(1.0, t / 0.0015) * np.maximum(0.0, np.minimum(1.0, (duration - t) / 0.04))
    return sig * env


def synth_parchment(duration: float, rng: np.random.Generator) -> np.ndarray:
    """Soft adventure-journal page rustle for quest accept cues."""
    n = int(duration * SAMPLE_RATE)
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    raw = rng.standard_normal(n)
    band = one_pole_highpass(one_pole_lowpass(raw, 2600.0), 650.0)
    # Double-bump subtle paper brush envelope
    env = np.sin(math.pi * np.clip(t / duration, 0.0, 1.0)) ** 1.6
    return band * env * 0.45


def comb_filter(x: np.ndarray, delay_samples: int, feedback: float, damp: float) -> np.ndarray:
    n = len(x)
    out = np.zeros(n, dtype=np.float64)
    buf = np.zeros(delay_samples, dtype=np.float64)
    idx = 0
    filt = 0.0
    for i in range(n):
        delayed = float(buf[idx])
        out[i] = delayed
        filt = delayed * (1.0 - damp) + filt * damp
        buf[idx] = float(x[i]) + filt * feedback
        idx += 1
        if idx == delay_samples:
            idx = 0
    return out


def allpass_filter(x: np.ndarray, delay_samples: int, gain: float) -> np.ndarray:
    n = len(x)
    out = np.zeros(n, dtype=np.float64)
    buf = np.zeros(delay_samples, dtype=np.float64)
    idx = 0
    for i in range(n):
        delayed = float(buf[idx])
        inp = float(x[i])
        out[i] = -inp + delayed
        buf[idx] = inp + delayed * gain
        idx += 1
        if idx == delay_samples:
            idx = 0
    return out


def apply_stereo_reverb(stereo: np.ndarray, wet: float = 0.28, decay: float = 0.72) -> np.ndarray:
    """Lush Schroeder/Freeverb-inspired stereo hall reverb."""
    left_combs = (1117, 1277, 1423, 1559)
    right_combs = (1151, 1307, 1453, 1597)
    allpasses = (227, 557)

    mono_in = 0.5 * (stereo[0] + stereo[1])
    wet_l = np.zeros_like(mono_in)
    wet_r = np.zeros_like(mono_in)

    for d_l, d_r in zip(left_combs, right_combs):
        wet_l += comb_filter(mono_in, d_l, decay, 0.34)
        wet_r += comb_filter(mono_in, d_r, decay, 0.34)

    wet_l *= 0.25
    wet_r *= 0.25

    for ap in allpasses:
        wet_l = allpass_filter(wet_l, ap, 0.5)
        wet_r = allpass_filter(wet_r, ap + 23, 0.5)

    out = np.empty_like(stereo)
    dry = 1.0 - wet * 0.45
    out[0] = stereo[0] * dry + wet_l * wet
    out[1] = stereo[1] * dry + wet_r * wet
    return out


def master_stereo(stereo: np.ndarray, target_peak: float = 0.84) -> np.ndarray:
    """Remove DC offset, apply gentle warm saturation, normalize peak, and clean fade-out."""
    out = np.empty_like(stereo)
    for ch in range(2):
        cleaned = one_pole_highpass(stereo[ch], 28.0)
        # Very soft warm saturation to keep peaks musical
        out[ch] = np.tanh(cleaned * 1.15) / 1.15

    peak = float(np.max(np.abs(out)))
    if peak > 1e-9:
        out *= target_peak / peak

    # Clean 25ms fade-out at end to guarantee zero click
    fade_len = min(out.shape[1], int(0.025 * SAMPLE_RATE))
    if fade_len > 0:
        fade = np.linspace(1.0, 0.0, fade_len)
        out[:, -fade_len:] *= fade
    return out


def compose_cue(rarity: str, kind: str) -> np.ndarray:
    rng = seeded_rng(f"creeper-quest-v2:{rarity}:{kind}")

    # Determine cue duration (including reverb tail)
    durations = {
        ("common", "progress"): 0.42,
        ("common", "accept"): 0.88,
        ("common", "complete"): 1.35,
        ("common", "claim"): 0.96,
        ("rare", "progress"): 0.48,
        ("rare", "accept"): 1.02,
        ("rare", "complete"): 1.62,
        ("rare", "claim"): 1.12,
        ("epic", "progress"): 0.56,
        ("epic", "accept"): 1.24,
        ("epic", "complete"): 2.05,
        ("epic", "claim"): 1.35,
        ("legendary", "progress"): 0.64,
        ("legendary", "accept"): 1.48,
        ("legendary", "complete"): 2.75,
        ("legendary", "claim"): 1.65,
    }
    total_sec = durations[(rarity, kind)]
    buf = np.zeros((2, int(total_sec * SAMPLE_RATE)), dtype=np.float64)

    # ==================== COMMON (C Major: Cozy Marimba + Soft Harp) ====================
    if rarity == "common":
        if kind == "progress":
            mix_stereo(buf, synth_marimba(note_freq("G4"), 0.24, rng), 0.00, 0.72, -0.05)
            mix_stereo(buf, synth_celesta(note_freq("C5"), 0.22, rng), 0.03, 0.20, 0.08)
            return master_stereo(apply_stereo_reverb(buf, wet=0.18, decay=0.52), target_peak=0.72)

        if kind == "accept":
            mix_stereo(buf, synth_parchment(0.11, rng), 0.00, 0.42, -0.10)
            mix_stereo(buf, synth_marimba(note_freq("C4"), 0.34, rng), 0.04, 0.62, -0.18)
            mix_stereo(buf, synth_harp(note_freq("E4"), 0.46, rng, 0.55), 0.13, 0.52, 0.05)
            mix_stereo(buf, synth_harp(note_freq("G4"), 0.58, rng, 0.60), 0.22, 0.60, 0.20)
            return master_stereo(apply_stereo_reverb(buf, wet=0.24, decay=0.62), target_peak=0.80)

        if kind == "complete":
            mix_stereo(buf, synth_warm_pad(note_freq("C3"), 0.95, 0.09, 0.08), 0.02, 0.34, 0.0)
            for idx, (n_name, t0, pan) in enumerate(
                [("C4", 0.00, -0.24), ("E4", 0.09, -0.08), ("G4", 0.18, 0.08), ("C5", 0.28, 0.22)]
            ):
                mix_stereo(buf, synth_marimba(note_freq(n_name), 0.48, rng), t0, 0.56 if idx < 3 else 0.68, pan)
                mix_stereo(buf, synth_harp(note_freq(n_name), 0.72, rng, 0.60), t0 + 0.01, 0.44, -pan * 0.5)
            mix_stereo(buf, synth_celesta(note_freq("E5"), 0.65, rng), 0.30, 0.28, 0.18)
            return master_stereo(apply_stereo_reverb(buf, wet=0.28, decay=0.68), target_peak=0.84)

        if kind == "claim":
            mix_stereo(buf, synth_coin_clink(2480.0, 0.24, rng), 0.00, 0.58, -0.16)
            mix_stereo(buf, synth_coin_clink(3120.0, 0.28, rng), 0.08, 0.66, 0.16)
            mix_stereo(buf, synth_marimba(note_freq("G4"), 0.35, rng), 0.03, 0.46, -0.10)
            mix_stereo(buf, synth_celesta(note_freq("C5"), 0.52, rng), 0.14, 0.58, 0.12)
            mix_stereo(buf, synth_harp(note_freq("G5"), 0.48, rng, 0.70), 0.20, 0.30, 0.22)
            return master_stereo(apply_stereo_reverb(buf, wet=0.24, decay=0.62), target_peak=0.82)

    # ==================== RARE (D Major: Sparkling Harp + Celesta) ====================
    if rarity == "rare":
        if kind == "progress":
            mix_stereo(buf, synth_harp(note_freq("A4"), 0.28, rng, 0.62), 0.00, 0.52, -0.10)
            mix_stereo(buf, synth_celesta(note_freq("D5"), 0.32, rng), 0.03, 0.42, 0.12)
            return master_stereo(apply_stereo_reverb(buf, wet=0.24, decay=0.58), target_peak=0.74)

        if kind == "accept":
            mix_stereo(buf, synth_parchment(0.12, rng), 0.00, 0.38, -0.12)
            mix_stereo(buf, synth_warm_pad(note_freq("D3"), 0.72, 0.10, 0.12), 0.03, 0.26, 0.0)
            for n_name, t0, pan in [("D4", 0.04, -0.22), ("F#4", 0.14, 0.0), ("A4", 0.24, 0.22)]:
                mix_stereo(buf, synth_harp(note_freq(n_name), 0.62, rng, 0.68), t0, 0.58, pan)
            mix_stereo(buf, synth_celesta(note_freq("D5"), 0.58, rng), 0.26, 0.36, 0.18)
            return master_stereo(apply_stereo_reverb(buf, wet=0.28, decay=0.66), target_peak=0.82)

        if kind == "complete":
            mix_stereo(buf, synth_warm_pad(note_freq("D3"), 1.25, 0.10, 0.16), 0.02, 0.38, 0.0)
            mix_stereo(buf, synth_warm_pad(note_freq("A3"), 1.15, 0.14, 0.12), 0.08, 0.24, 0.05)
            arp = [("D4", 0.00, -0.30), ("F#4", 0.08, -0.15), ("A4", 0.16, 0.0), ("D5", 0.25, 0.16), ("F#5", 0.36, 0.28)]
            for n_name, t0, pan in arp:
                mix_stereo(buf, synth_harp(note_freq(n_name), 0.88, rng, 0.72), t0, 0.56, pan)
                mix_stereo(buf, synth_celesta(note_freq(n_name), 0.78, rng), t0 + 0.015, 0.34, -pan * 0.6)
            mix_stereo(buf, synth_celesta(note_freq("A5"), 0.82, rng), 0.42, 0.24, 0.24)
            return master_stereo(apply_stereo_reverb(buf, wet=0.32, decay=0.72), target_peak=0.85)

        if kind == "claim":
            for hz, t0, pan in [(2420.0, 0.00, -0.22), (2980.0, 0.07, 0.0), (3560.0, 0.14, 0.22)]:
                mix_stereo(buf, synth_coin_clink(hz, 0.28, rng), t0, 0.58, pan)
            mix_stereo(buf, synth_harp(note_freq("A4"), 0.55, rng, 0.70), 0.08, 0.46, -0.14)
            mix_stereo(buf, synth_celesta(note_freq("D5"), 0.64, rng), 0.17, 0.56, 0.08)
            mix_stereo(buf, synth_celesta(note_freq("F#5"), 0.68, rng), 0.24, 0.44, 0.22)
            return master_stereo(apply_stereo_reverb(buf, wet=0.28, decay=0.68), target_peak=0.84)

    # ==================== EPIC (F Major: Orchestral Pad + Harp + Magical Shimmer) ====================
    if rarity == "epic":
        if kind == "progress":
            mix_stereo(buf, synth_warm_pad(note_freq("F3"), 0.38, 0.05, 0.16), 0.00, 0.24, 0.0)
            mix_stereo(buf, synth_celesta(note_freq("C5"), 0.36, rng), 0.00, 0.50, -0.12)
            mix_stereo(buf, synth_harp(note_freq("F5"), 0.34, rng, 0.66), 0.05, 0.32, 0.14)
            return master_stereo(apply_stereo_reverb(buf, wet=0.28, decay=0.64), target_peak=0.76)

        if kind == "accept":
            mix_stereo(buf, synth_parchment(0.13, rng), 0.00, 0.34, -0.12)
            mix_stereo(buf, synth_warm_pad(note_freq("F3"), 0.92, 0.11, 0.24), 0.03, 0.40, -0.05)
            mix_stereo(buf, synth_warm_pad(note_freq("C4"), 0.85, 0.14, 0.20), 0.09, 0.30, 0.05)
            for n_name, t0, pan in [("F4", 0.06, -0.26), ("G4", 0.16, -0.08), ("A4", 0.26, 0.10), ("C5", 0.36, 0.26)]:
                mix_stereo(buf, synth_harp(note_freq(n_name), 0.72, rng, 0.70), t0, 0.52, pan)
            mix_stereo(buf, synth_celesta(note_freq("F5"), 0.68, rng), 0.38, 0.34, 0.20)
            return master_stereo(apply_stereo_reverb(buf, wet=0.32, decay=0.72), target_peak=0.84)

        if kind == "complete":
            # Lush orchestral progression: Dm7 -> C -> Fmaj7 feel resolving to warm F major
            mix_stereo(buf, synth_warm_pad(note_freq("D3"), 0.45, 0.06, 0.30), 0.00, 0.36, -0.08)
            mix_stereo(buf, synth_warm_pad(note_freq("F3"), 1.55, 0.12, 0.34), 0.28, 0.48, 0.0)
            mix_stereo(buf, synth_warm_pad(note_freq("C4"), 1.42, 0.16, 0.28), 0.34, 0.34, 0.10)
            mix_stereo(buf, synth_warm_pad(note_freq("A4"), 1.32, 0.18, 0.22), 0.40, 0.26, -0.10)

            melody = [
                ("C4", 0.00, -0.28),
                ("F4", 0.09, -0.16),
                ("G4", 0.18, -0.04),
                ("A4", 0.28, 0.08),
                ("C5", 0.40, 0.20),
                ("F5", 0.54, 0.30),
            ]
            for n_name, t0, pan in melody:
                mix_stereo(buf, synth_harp(note_freq(n_name), 1.05, rng, 0.74), t0, 0.54, pan)
                mix_stereo(buf, synth_celesta(note_freq(n_name), 0.95, rng), t0 + 0.02, 0.34, -pan * 0.55)
            mix_stereo(buf, synth_celesta(note_freq("A5"), 1.00, rng), 0.60, 0.24, -0.22)
            return master_stereo(apply_stereo_reverb(buf, wet=0.36, decay=0.78), target_peak=0.86)

        if kind == "claim":
            mix_stereo(buf, synth_warm_pad(note_freq("F3"), 0.95, 0.08, 0.22), 0.04, 0.34, 0.0)
            for hz, t0, pan in [(2300.0, 0.00, -0.28), (2820.0, 0.06, -0.08), (3360.0, 0.12, 0.10), (3920.0, 0.18, 0.26)]:
                mix_stereo(buf, synth_coin_clink(hz, 0.32, rng), t0, 0.54, pan)
            for n_name, t0, pan in [("F4", 0.12, -0.20), ("A4", 0.20, 0.0), ("C5", 0.28, 0.16), ("F5", 0.36, 0.28)]:
                mix_stereo(buf, synth_harp(note_freq(n_name), 0.76, rng, 0.72), t0, 0.46, pan)
                mix_stereo(buf, synth_celesta(note_freq(n_name), 0.72, rng), t0 + 0.02, 0.32, -pan * 0.5)
            return master_stereo(apply_stereo_reverb(buf, wet=0.32, decay=0.74), target_peak=0.85)

    # ==================== LEGENDARY (G Major: Heroic Horn Choir + Concert Harp + Cathedral Shimmer) ====================
    if kind == "progress":
        mix_stereo(buf, synth_warm_pad(note_freq("G3"), 0.44, 0.05, 0.26), 0.00, 0.28, 0.0)
        mix_stereo(buf, synth_harp(note_freq("D4"), 0.40, rng, 0.65), 0.00, 0.44, -0.14)
        mix_stereo(buf, synth_celesta(note_freq("G4"), 0.42, rng), 0.04, 0.46, 0.14)
        return master_stereo(apply_stereo_reverb(buf, wet=0.32, decay=0.70), target_peak=0.78)

    if kind == "accept":
        mix_stereo(buf, synth_parchment(0.14, rng), 0.00, 0.32, -0.10)
        mix_stereo(buf, synth_warm_pad(note_freq("G3"), 1.15, 0.10, 0.42), 0.03, 0.44, -0.06)
        mix_stereo(buf, synth_warm_pad(note_freq("D4"), 1.05, 0.14, 0.36), 0.10, 0.34, 0.08)
        for n_name, t0, pan in [("G4", 0.06, -0.28), ("A4", 0.16, -0.12), ("B4", 0.26, 0.06), ("D5", 0.38, 0.26)]:
            mix_stereo(buf, synth_harp(note_freq(n_name), 0.88, rng, 0.72), t0, 0.50, pan)
            mix_stereo(buf, synth_celesta(note_freq(n_name), 0.80, rng), t0 + 0.02, 0.28, -pan * 0.5)
        return master_stereo(apply_stereo_reverb(buf, wet=0.36, decay=0.76), target_peak=0.86)

    if kind == "complete":
        # Full heroic RPG adventure fanfare in warm G major (D -> G -> A -> B -> D5 + grand chord bloom)
        # Warm French horn & orchestral low-end foundation
        mix_stereo(buf, synth_warm_pad(note_freq("D3"), 0.48, 0.05, 0.48), 0.00, 0.42, -0.10)
        mix_stereo(buf, synth_warm_pad(note_freq("G2"), 2.15, 0.14, 0.36), 0.24, 0.46, 0.0)
        mix_stereo(buf, synth_warm_pad(note_freq("G3"), 2.05, 0.12, 0.52), 0.24, 0.48, -0.08)
        mix_stereo(buf, synth_warm_pad(note_freq("D4"), 1.90, 0.16, 0.46), 0.38, 0.38, 0.10)
        mix_stereo(buf, synth_warm_pad(note_freq("B4"), 1.75, 0.20, 0.40), 0.54, 0.32, -0.14)
        mix_stereo(buf, synth_warm_pad(note_freq("G4"), 1.65, 0.22, 0.34), 0.62, 0.28, 0.14)

        # Heroic brass-like melody lead
        fanfare = [
            ("D4", 0.00, 0.34, -0.12),
            ("G4", 0.14, 0.42, -0.04),
            ("A4", 0.28, 0.38, 0.04),
            ("B4", 0.42, 0.56, 0.10),
            ("D5", 0.60, 1.45, 0.00),
        ]
        for n_name, t0, dur, pan in fanfare:
            mix_stereo(buf, synth_warm_pad(note_freq(n_name), dur, 0.045, 0.58), t0, 0.36, pan)

        # Sweeping concert harp glissando across stereo field
        gliss = [
            ("G3", 0.22, -0.40),
            ("B3", 0.27, -0.30),
            ("D4", 0.32, -0.20),
            ("G4", 0.38, -0.08),
            ("A4", 0.44, 0.04),
            ("B4", 0.50, 0.16),
            ("D5", 0.57, 0.28),
            ("G5", 0.66, 0.38),
        ]
        for n_name, t0, pan in gliss:
            mix_stereo(buf, synth_harp(note_freq(n_name), 1.35, rng, 0.76), t0, 0.46, pan)

        # Shimmering cathedral celesta crown
        for n_name, t0, pan, g in [
            ("G5", 0.66, 0.26, 0.38),
            ("B5", 0.76, -0.24, 0.24),
            ("D5", 0.86, 0.16, 0.30),
        ]:
            mix_stereo(buf, synth_celesta(note_freq(n_name), 1.25, rng), t0, g, pan)

        return master_stereo(apply_stereo_reverb(buf, wet=0.40, decay=0.82), target_peak=0.88)

    # legendary claim: lavish coin waterfall + triumphant harp & horn chord
    mix_stereo(buf, synth_warm_pad(note_freq("G3"), 1.25, 0.08, 0.40), 0.04, 0.42, -0.06)
    mix_stereo(buf, synth_warm_pad(note_freq("D4"), 1.15, 0.12, 0.34), 0.12, 0.32, 0.08)
    for hz, t0, pan in [
        (2250.0, 0.00, -0.34),
        (2720.0, 0.05, -0.18),
        (3200.0, 0.10, -0.02),
        (3720.0, 0.15, 0.14),
        (4280.0, 0.21, 0.30),
    ]:
        mix_stereo(buf, synth_coin_clink(hz, 0.34, rng), t0, 0.52, pan)
    for n_name, t0, pan in [("G4", 0.14, -0.24), ("B4", 0.22, -0.06), ("D5", 0.30, 0.12), ("G5", 0.40, 0.28)]:
        mix_stereo(buf, synth_harp(note_freq(n_name), 0.96, rng, 0.76), t0, 0.48, pan)
        mix_stereo(buf, synth_celesta(note_freq(n_name), 0.90, rng), t0 + 0.02, 0.32, -pan * 0.5)
    return master_stereo(apply_stereo_reverb(buf, wet=0.36, decay=0.78), target_peak=0.86)


def write_wave(path: Path, stereo: np.ndarray) -> None:
    clipped = np.clip(stereo, -1.0, 1.0)
    interleaved = np.empty((clipped.shape[1] * 2,), dtype=np.int16)
    interleaved[0::2] = np.round(clipped[0] * 32767.0).astype(np.int16)
    interleaved[1::2] = np.round(clipped[1] * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as output:
        output.setnchannels(2)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(interleaved.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ffmpeg", required=True, type=Path)
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    rarities = ("common", "rare", "epic", "legendary")
    kinds = ("accept", "progress", "complete", "claim")

    with tempfile.TemporaryDirectory(prefix="creeper-quest-audio-") as temp_name:
        temp = Path(temp_name)
        for rarity in rarities:
            for kind in kinds:
                wave_path = temp / f"{rarity}_{kind}.wav"
                ogg_path = OUTPUT / f"{rarity}_{kind}.ogg"
                stereo = compose_cue(rarity, kind)
                write_wave(wave_path, stereo)
                subprocess.run(
                    [
                        str(args.ffmpeg),
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-y",
                        "-i",
                        str(wave_path),
                        "-c:a",
                        "libvorbis",
                        "-q:a",
                        "5",
                        str(ogg_path),
                    ],
                    check=True,
                )
                print(f"generated {ogg_path.name} ({ogg_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
