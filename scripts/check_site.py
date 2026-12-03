#!/usr/bin/env python3
"""Fail CI when the static promo page is missing assets or key metadata."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "index.html"
FILM = ROOT / "film.js"

errors: list[str] = []


def check(condition: bool, message: str) -> None:
    if not condition:
        errors.append(message)


html = INDEX.read_text(encoding="utf-8")
js = FILM.read_text(encoding="utf-8")

required = [
    "index.html",
    "styles.css",
    "film.css",
    "film.js",
    "LICENSE",
    "NOTICE",
    "README.md",
    ".nojekyll",
    "assets/logo.png",
    "assets/og.jpg",
    "assets/favicon.ico",
    "assets/favicon-32.png",
    "assets/apple-touch-icon.png",
    "audio/README.md",
]
for rel in required:
    check((ROOT / rel).is_file(), f"missing required file: {rel}")

notice = (ROOT / "NOTICE").read_text(encoding="utf-8") if (ROOT / "NOTICE").is_file() else ""
check("audio/" in notice and "MIT" in notice, "NOTICE must exclude audio/ from the MIT license")

# 页面里引用的本地资源必须存在（忽略外链、锚点与内联 data URI）。
for ref in re.findall(r'(?:src|href)="([^"]+)"', html):
    if ref.startswith(("http://", "https://", "//", "#", "data:")):
        continue
    target = ref.split("?", 1)[0].split("#", 1)[0]
    check((ROOT / target).is_file(), f"index.html references missing asset: {ref}")

# film.js 里 FILES 表引用的人声必须都能在 audio/ 下找到。
for name in set(re.findall(r"^\s+\w+:\s*'([^']+\.mp3)',?\s*$", js, re.MULTILINE)):
    check((ROOT / "audio" / name).is_file(), f"film.js FILES entry missing: audio/{name}")
for name in set(re.findall(r"'audio/([^']+\.(?:mp3|wav))'", js)):
    check((ROOT / "audio" / name).is_file(), f"film.js audio reference missing: audio/{name}")

# BGM 必须是纯 Web Audio 合成，不能再引用或附带音频文件。
check("bgm-8bit-loop" not in js and "bgm-8bit-loop" not in html, "page still references bgm-8bit-loop audio")
check("bgmStepAt" in js and "createPeriodicWave" in js, "film.js missing Web Audio BGM synth")
check(not list((ROOT / "audio").glob("bgm-*")), "audio/ must not contain BGM files")

# 音频应走正常 HTTP 缓存，浏览器端不再强制 no-store。
check("cache: 'no-store'" not in js, "film.js still disables audio cache with cache: 'no-store'")

# 社交分享与基础 SEO 元信息。
for prop in ("og:type", "og:title", "og:description", "og:url", "og:image"):
    check(f'property="{prop}"' in html, f"missing meta {prop}")
for name in ("twitter:card", "twitter:title", "twitter:image"):
    check(f'name="{name}"' in html, f"missing meta {name}")
check('name="description"' in html, "missing meta description")

# 初始时间码必须与成片时长一致（156.09s -> 02:36）。
m = re.search(r'id="totalTime">([^<]+)<', html)
check(bool(m), "missing #totalTime")
if m:
    check(re.fullmatch(r"\d{2}:\d{2}", m.group(1).strip()) is not None, "#totalTime is not mm:ss")
    check(m.group(1).strip() == "02:36", f"#totalTime placeholder should be 02:36, got {m.group(1)!r}")

# 片尾场景数与 HUD 初始值一致。
scenes = len(re.findall(r'class="scene scene-', html))
m = re.search(r'id="filmCounter">([^<]+)<', html)
check(bool(m), "missing #filmCounter")
if m:
    check(m.group(1).strip() == f"01 / {scenes:02d}", f"#filmCounter should start at 01 / {scenes:02d}, got {m.group(1)!r}")

# 移动端适配与 CI 自身的存在性。
check(".mobile-tip" in (ROOT / "styles.css").read_text(encoding="utf-8"), "styles.css missing mobile layout")
check(
    (ROOT / ".github" / "workflows" / "check.yml").is_file(),
    "missing GitHub Actions workflow",
)

if errors:
    print("Static site check failed:", file=sys.stderr)
    for error in errors:
        print(f" - {error}", file=sys.stderr)
    sys.exit(1)

print(f"Static site check passed: {scenes} scenes, {len(list((ROOT / 'audio').glob('*.mp3')))} mp3 samples.")
