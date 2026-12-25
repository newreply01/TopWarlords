# -*- coding: utf-8 -*-
"""重新製作戰場音效（v7.17.0）：以 CC0 / CC BY 錄音疊層、降頻、加重低中頻並統一響度。

用法：python tools/build_battle_audio.py <原始錄音資料夾>
原始錄音來源與授權見 assets/audio/CREDITS.md。固定亂數種子，重跑結果一致。
每個音效都保留 200Hz~1.5kHz 的厚度：手機喇叭放不出更低的頻率，只靠低音會變得很小聲。
"""
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np

SR = 44100
FF = imageio_ffmpeg.get_ffmpeg_exe()
RAW = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[1] / 'assets' / 'audio'
RNG = np.random.default_rng(15)


def load(name, trim=True):
    raw = subprocess.run([FF, '-v', 'quiet', '-i', str(RAW / name), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32).astype(np.float64)
    a = a / (np.abs(a).max() + 1e-9)
    if trim:
        loud = np.flatnonzero(np.abs(a) > 0.03)
        a = a[max(0, loud[0] - 40):loud[-1] + 1]
    return a


def pitch(a, ratio):
    """重取樣變調：ratio < 1 變低沉且變長。"""
    n = int(len(a) / ratio)
    return np.interp(np.arange(n) * ratio, np.arange(len(a)), a)


def fast_len(n):
    return 1 << int(np.ceil(np.log2(n)))


def band(a, lo=0, hi=SR / 2, soft=0.35):
    """FFT 帶通（對數軟邊界）。"""
    size = fast_len(len(a) + SR // 4)
    f = np.maximum(np.fft.rfftfreq(size, 1 / SR), 1e-3)
    gain = np.ones_like(f)
    if lo:
        gain *= 1 / (1 + (lo / f) ** (2 / soft))
    if hi < SR / 2:
        gain *= 1 / (1 + (f / hi) ** (2 / soft))
    return np.fft.irfft(np.fft.rfft(a, size) * gain, size)[:len(a)]


def fade(a, start=0.002, end=0.12):
    a = a.copy()
    s, e = int(start * SR), min(len(a), int(end * SR))
    if s:
        a[:s] *= np.linspace(0, 1, s)
    a[-e:] *= np.linspace(1, 0, e) ** 1.6
    return a


def thump(dur=0.34, f0=165, f1=52, decay=11):
    """重擊的身體感：快速下滑的低頻，附帶諧波讓小喇叭也聽得到。"""
    t = np.arange(int(dur * SR)) / SR
    freq = f1 + (f0 - f1) * np.exp(-t * 26)
    a = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-t * decay)
    return np.tanh(a * 2.6) * 0.8


def debris(dur, lo, hi, decay):
    n = int(dur * SR)
    return band(RNG.standard_normal(n), lo, hi) * np.exp(-np.arange(n) / SR * decay)


class Mix:
    def __init__(self, dur):
        self.buf = np.zeros((int(dur * SR), 2))

    def add(self, a, at=0.0, gain=1.0, pan=0.0, wrap=False):
        i = int(at * SR)
        left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        stereo = np.stack([a * left, a * right], 1) * gain * 1.41
        if wrap:  # 無縫循環：尾端接回開頭
            idx = (i + np.arange(len(a))) % len(self.buf)
            np.add.at(self.buf, idx, stereo)
        else:
            n = min(len(a), len(self.buf) - i)
            if n > 0:
                self.buf[i:i + n] += stereo[:n]
        return self

    def room(self, length=0.5, amount=0.16, lowpass=3200):
        """戶外短殘響，讓各層黏在同一個空間。"""
        n = int(length * SR)
        out = self.buf.copy()
        for ch in range(2):
            ir = band(RNG.standard_normal(n), 120, lowpass) * np.exp(-np.arange(n) / SR * 7 / length)
            ir /= np.sqrt((ir ** 2).sum())
            size = fast_len(len(out) + n)
            wet = np.fft.irfft(np.fft.rfft(self.buf[:, ch], size) * np.fft.rfft(ir, size), size)[:len(out)]
            out[:, ch] += wet * amount
        self.buf = out
        return self

    def save(self, name, rms_db, kbps=112, tail=0.12, drive=1.0, loop=False):
        a = self.buf
        if not loop:
            a = np.stack([fade(a[:, 0], end=tail), fade(a[:, 1], end=tail)], 1)
        active = np.abs(a).max(1) > 0.02 * np.abs(a).max()
        a = a / np.sqrt((a[active] ** 2).mean()) * 10 ** (rms_db / 20) * drive
        # 小喇叭檢查：300Hz~4kHz 至少要在總響度 -6dB 以內，不足就加入飽和諧波
        rms = np.sqrt((a[active] ** 2).mean())
        mids = np.stack([band(np.tanh(a[:, ch] / rms * 1.4) * rms, 300, 4000) for ch in range(2)], 1)
        mid_rms = np.sqrt((np.stack([band(a[:, ch], 300, 4000) for ch in range(2)], 1)[active] ** 2).mean())
        if mid_rms < rms * 0.5:
            a = a * 0.8 + mids * (rms * 0.5 - mid_rms) / (np.sqrt((mids[active] ** 2).mean()) + 1e-9)
        a = np.tanh(a * 1.05) / np.tanh(1.05)  # 軟限幅：提高平均響度而不爆音
        peak = np.abs(a).max()
        if peak > 0.84:
            a *= 0.84 / peak
        args = ['-codec:a', 'libmp3lame', '-b:a', f'{kbps}k']
        subprocess.run([FF, '-y', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', *args, str(OUT / name)],
                       input=a.astype(np.float32).tobytes(), check=True)
        print(f'{name:22}{len(a) / SR:5.2f}s {(OUT / name).stat().st_size // 1024:5d} KB')


clash = {i: load(f'clash/sword_clash.{i}.ogg') for i in range(1, 11)}
hit = {i: load(f'impact/impact.{i}.ogg') for i in range(1, 11)}
cry, crowd = load('battlecry.wav'), load('crowd_shouting.ogg')
boom, horn, drums = load('boom.wav'), load('horn.wav'), load('hector.wav', trim=False)
bow, gallop1, gallop2 = load('archers.flac'), load('gallop/gallop_01.ogg'), load('gallop/gallop_02.ogg')
drum_hit = fade(drums[int(np.argmax(np.abs(drums[:SR * 3]))) - 200:][:int(0.8 * SR)], end=0.5)


def steel(i, ratio):
    """鋼鐵互擊：降頻後能量落在 1~5kHz，切除刺耳高頻。"""
    return band(pitch(clash[i], ratio), 500, 6500)


# ---- 兵刃與重擊 ----
for n, (a, b, body, ratio) in enumerate([(1, 4, 7, .52), (3, 8, 2, .46), (7, 2, 6, .58), (5, 9, 9, .42)], 1):
    m = Mix(0.95)
    m.add(steel(a, ratio), 0, .85, -.15).add(steel(b, ratio * 1.32), .018, .45, .2)
    m.add(band(pitch(hit[body], .72), 90, 2600), 0, .95).add(thump(.26, 210, 78, 15), 0, .62)
    m.room(.45, .17).save(f'blade_clash_{n}.mp3', -13, tail=.3)

m = Mix(1.25)
m.add(thump(.55, 175, 44, 7), 0, 1.05).add(band(pitch(hit[2], .5), 70, 2400), 0, 1.0).add(band(pitch(hit[7], .62), 100, 3000), .022, .7)
m.add(steel(9, .36), .012, .6, .1).add(debris(.7, 250, 2600, 8), .03, .16)
m.room(.6, .2).save('heavy_strike.mp3', -11.5, tail=.4)

m = Mix(0.85)
m.add(band(pitch(hit[10], .6), 110, 2600), 0, 1.0).add(band(pitch(hit[4], .74), 160, 3200), .014, .6, -.2)
m.add(thump(.3, 230, 92, 13), 0, .7).add(steel(6, .5), .02, .2, .2)
m.room(.4, .16).save('shield_block.mp3', -12.5, tail=.3)

# ---- 騎兵：多匹馬錯開疊成馬群 ----
def herd(dur, horses, gain=1.0):
    mix = Mix(dur)
    for k in range(horses):
        src = pitch(gallop1 if k % 2 else gallop2, RNG.uniform(.78, 1.12))
        start = int(RNG.uniform(0, .5) * SR)
        mix.add(band(src[start:start + int(dur * SR)], 70, 3600), RNG.uniform(0, .1), gain, RNG.uniform(-.7, .7))
    return mix


herd(1.3, 6).add(debris(1.3, 60, 260, .6), 0, .10).room(.4, .12).save('cavalry_hooves.mp3', -14, 96, tail=.45)
m = herd(2.5, 11)
m.buf *= np.linspace(.45, 1.15, len(m.buf))[:, None]
m.add(debris(2.5, 45, 240, .1), 0, .18)
for k in range(7):
    m.add(band(pitch(cry, RNG.uniform(.78, 1.08)), 160, 3600), .25 + RNG.uniform(0, .5), .30, RNG.uniform(-.8, .8))
m.add(thump(.6, 160, 42, 6), 1.72, 1.1).add(band(pitch(hit[7], .5), 80, 2600), 1.72, .9).add(steel(3, .42), 1.75, .5)
m.room(.6, .2).save('cavalry_charge.mp3', -12.5, tail=.5)

# ---- 箭雨：先弓弦齊放，再破風，最後落點 ----
m = Mix(1.5)
for k in range(10):
    m.add(band(pitch(bow, RNG.uniform(.72, 1.15)), 130, 6000), k * .022 + RNG.uniform(0, .03), .5, RNG.uniform(-.7, .7))
t = np.arange(int(.75 * SR)) / SR
m.add(band(RNG.standard_normal(len(t)), 700, 3800) * np.sin(np.pi * t / .75) ** 2, .12, .16)
for k in range(9):
    m.add(band(pitch(hit[1 + k % 9], RNG.uniform(.9, 1.4)), 260, 3600), .78 + RNG.uniform(0, .36), .26, RNG.uniform(-.8, .8))
m.room(.45, .14).save('arrow_volley.mp3', -13.5, tail=.35)

# ---- 火攻：沉爆＋烈焰翻騰 ----
m = Mix(2.2)
m.add(boom, 0, 1.0).add(np.tanh(pitch(boom, 1.9) * 2.2), 0, .5).add(thump(.8, 150, 36, 4.5), 0, .9)
t = np.arange(int(2.1 * SR)) / SR
flame = band(RNG.standard_normal(len(t)), 180, 2300) * np.exp(-t * 1.9) * (1 - np.exp(-t * 30))
flame *= .7 + .3 * np.interp(t, np.arange(0, 2.2, .045), RNG.uniform(0, 1, len(np.arange(0, 2.2, .045))))
m.add(flame, .02, .42)
m.room(.7, .2).save('fire_attack.mp3', -11.5, tail=.8)

# ---- 戰鼓與號角 ----
m = Mix(2.0)
for at, g in [(0, 1.0), (.42, .72), (.63, .9)]:
    for k in range(3):
        m.add(pitch(drum_hit, 1 + k * .16), at + k * .008, .55 * g, (k - 1) * .5)
    m.add(thump(.5, 190, 62, 7), at, .85 * g).add(band(pitch(hit[8], .5), 140, 1300), at, .45 * g)
m.room(.8, .28, 2000).save('war_drum.mp3', -12, tail=.7)

m = Mix(3.6)
for ratio, g, pan in [(1, 1, -.35), (.75, .8, .35), (.5, .55, 0), (1.004, .6, .6)]:
    m.add(band(np.tanh(pitch(horn, ratio)[:int(3.3 * SR)] * 2.0), 80, 3400), 0, g, pan)
m.room(1.1, .34, 2400).save('war_horn.mp3', -12, tail=1.1)

# ---- 軍陣喊殺：單一戰吼變調錯位疊成整支軍隊 ----
def army(mix, start, spread, voices, gain, lo=.72, hi=1.16, wrap=False):
    for _ in range(voices):
        v = band(pitch(cry, RNG.uniform(lo, hi)), 170, 4200)
        mix.add(v, start + RNG.uniform(0, spread), gain * RNG.uniform(.5, 1), RNG.uniform(-.95, .95), wrap)
    return mix


army(Mix(3.3), 0, .55, 34, .30).add(band(pitch(crowd, .86)[:int(3.2 * SR)], 180, 3800), 0, .55)\
    .room(.9, .3).save('battle_cry.mp3', -12, tail=1.2)
army(Mix(1.7), 0, .12, 20, .34, .74, 1.05).add(thump(.4, 170, 60, 9), 0, .35)\
    .room(.6, .24).save('army_shout.mp3', -12.5, tail=.6)

m = Mix(1.9)  # 主將陣亡：重擊、盔甲墜地、一聲慘呼與沉鼓
m.add(thump(.7, 150, 38, 5), 0, 1.1).add(band(pitch(hit[7], .46), 70, 2400), 0, 1.0).add(steel(10, .34), .03, .5)
m.add(band(pitch(cry, .7), 150, 2800), .06, .42).add(band(pitch(hit[3], .6), 100, 2600), .46, .75)
m.add(pitch(drum_hit, .8), .46, .8).add(debris(.8, 200, 2200, 6), .48, .15)
m.room(.9, .26).save('warlord_fall.mp3', -12, tail=.7)

# ---- 循環底層：交戰人海（16 秒）與進軍戰鼓 ----
LOOP = 16.0
m = Mix(LOOP)
for ratio, at, g, pan in [(.84, 0, .7, -.45), (.95, 5.3, .6, .5), (.76, 10.4, .65, 0), (1.04, 13.1, .45, -.2)]:
    m.add(fade(band(pitch(crowd, ratio), 170, 3400), .8, 1.2), at, g, pan, True)
for at in np.arange(0, LOOP, .62):
    army(m, at, .6, 2, .13, .7, 1.12, True)
for _ in range(58):  # 遠近交錯的兵器聲
    i, far = int(RNG.integers(1, 11)), RNG.uniform(.1, 1)
    m.add(band(pitch(clash[i], RNG.uniform(.4, .62)), 450, 5200 - 2600 * far), RNG.uniform(0, LOOP), .20 * (1.15 - far), RNG.uniform(-.95, .95), True)
for _ in range(46):
    i = int(RNG.integers(1, 11))
    m.add(band(pitch(hit[i], RNG.uniform(.5, .85)), 100, 1900), RNG.uniform(0, LOOP), .20, RNG.uniform(-.9, .9), True)
for at in np.arange(0, LOOP, 2.67):
    m.add(fade(band(pitch(gallop2, .82)[:int(4 * SR)], 70, 1500), 1, 1.4), at, .20, np.sin(at), True)
m.save('battle_ambience.mp3', -16.5, 80, loop=True)

m = Mix(len(drums) / SR)
m.add(drums, 0, .8).add(np.tanh(pitch(np.tile(drums, 2), 2.0)[:len(drums)] * 2), 0, .22)
m.add(band(np.tanh(drums * 5), 130, 1600), 0, .55)
m.save('battle_drums.mp3', -13, 80, loop=True)
