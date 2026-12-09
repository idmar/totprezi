#!/usr/bin/env python3
"""
Batch normalize filenames and generate tiered WebP assets (thumb + full)
for totprezi exhibitions.

Usage:
  python3 scripts/optimize_assets.py
"""

import os
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT / "assets"

THUMB_MAX_SIDE = 600
THUMB_QUALITY = 78
FULL_MAX_SIDE = 1800
FULL_QUALITY = 85

WANGGUOZHAO_MAP = [
    ("img-art-01-chaos.jpg", "wgz-01-chaos.webp"),
    ("img-art-02-far.jpg", "wgz-02-far.webp"),
    ("img-art-03-light-2.jpg", "wgz-03-light-2.webp"),
    ("img-art-04-to-the-end.jpg", "wgz-04-to-the-end.webp"),
    ("img-art-05-gaze.jpg", "wgz-05-gaze.webp"),
    ("img-art-06-paradise-lost.jpg", "wgz-06-paradise-lost.webp"),
    ("img-art-07-form-8.jpg", "wgz-07-form-8.webp"),
    ("img-art-08-form-series-1.jpg", "wgz-08-form-series-1.webp"),
    ("img-art-09-form-series-2.jpg", "wgz-09-form-series-2.webp"),
    ("img-art-10-form-series-3.jpg", "wgz-10-form-series-3.webp"),
    ("img-art-11-forest-1.jpg", "wgz-11-forest-1.webp"),
    ("img-art-12-blurred-form-2.jpg", "wgz-12-blurred-form-2.webp"),
    ("img-art-13-wilderness.jpg", "wgz-13-wilderness.webp"),
    ("img-art-14-viewing-sea.jpg", "wgz-14-viewing-sea.webp"),
    ("img-art-15-far-away.jpg", "wgz-15-far-away.webp"),
    ("img-art-16-path-to-sea-5.jpg", "wgz-16-path-to-sea-5.webp"),
]

ZHANGLIN_MAP = [
    # Zone 1: 日東月西
    ("zhanglin/日之东月之西60cm&#x2a;80cm.jpg", "zl-01-sun-east-moon-west.webp"),
    ("zhanglin/日之东与月之西（1）60cm&#x2a;80cm.jpg", "zl-02-sun-east-moon-west-1.webp"),
    ("zhanglin/日之东与月之西 (2)60cm&#x2a;80cm.jpg", "zl-03-sun-east-moon-west-2.webp"),
    ("zhanglin/日之东与月之西 (3)60cm&#x2a;80cm.jpg", "zl-04-sun-east-moon-west-3.webp"),
    ("zhanglin/日之东与月之西 (8)60cm&#x2a;80cm.jpg", "zl-05-sun-east-moon-west-8.webp"),
    ("zhanglin/日东与月西 (3)60cm&#x2a;80cm.jpg", "zl-06-east-sun-west-moon-3.webp"),
    ("zhanglin/日东与月西 (5)60cm&#x2a;80cm.jpg", "zl-07-east-sun-west-moon-5.webp"),
    # Zone 2: 形式與透明印跡
    ("zhanglin/形式印迹系列之一60cm&#x2a;80cm2026.jpg", "zl-08-form-imprint-1.webp"),
    ("zhanglin/形式印迹系列之二60cm&#x2a;80cm2026.jpg", "zl-09-form-imprint-2.webp"),
    ("zhanglin/形式印迹系列之三60cm&#x2a;80cm2026.jpg", "zl-10-form-imprint-3.webp"),
    ("zhanglin/透明印迹系列之一60cm&#x2a;80cm2026.jpg", "zl-11-transparent-imprint-1.webp"),
    ("zhanglin/透明印迹系列之二60cm&#x2a;80cm2026.jpg", "zl-12-transparent-imprint-2.webp"),
    ("zhanglin/微信图片_20260727165623_52_919.jpg", "zl-13-imprint-study-2026.webp"),
    # Zone 3: 時間與痕跡
    ("zhanglin/时间与痕迹 (2)60cm&#x2a;80cm.jpg", "zl-14-time-traces-2.webp"),
    ("zhanglin/时间与痕迹 (3)60cm&#x2a;80cm.jpg", "zl-15-time-traces-3.webp"),
    ("zhanglin/时间与痕迹 (5)60cm&#x2a;80cm.jpg", "zl-16-time-traces-5.webp"),
    ("zhanglin/时间与痕迹 (6)60cm&#x2a;80cm.jpg", "zl-17-time-traces-6.webp"),
    ("zhanglin/时间的痕迹系列（11）60cm&#x2a;80cm.jpg", "zl-18-traces-of-time-11.webp"),
    ("zhanglin/888ae39a7f9a39822cbe486e57abde74.jpg", "zl-19-untitled-study-1.webp"),
    ("zhanglin/8fc094f1b1181329030b4639be61434b.jpg", "zl-20-untitled-study-2.webp"),
    ("zhanglin/d457a1da6d6c481edb621b330e8de25b.png", "zl-21-untitled-large.webp"),
]


def save_resized_webp(im: Image.Image, dest: Path, max_side: int, quality: int) -> int:
    copy = im.copy()
    copy.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    if copy.mode not in ("RGB", "RGBA"):
        copy = copy.convert("RGB")
    elif copy.mode == "RGBA":
        bg = Image.new("RGB", copy.size, (10, 10, 12))
        bg.paste(copy, mask=copy.split()[3])
        copy = bg
    copy.save(dest, format="WEBP", quality=quality, method=6)
    return dest.stat().st_size


def process_exhibition(slug: str, mapping: list[tuple[str, str]]) -> None:
    thumb_dir = ASSETS_DIR / slug / "thumb"
    full_dir = ASSETS_DIR / slug / "full"
    thumb_dir.mkdir(parents=True, exist_ok=True)
    full_dir.mkdir(parents=True, exist_ok=True)

    src_total = 0
    thumb_total = 0
    full_total = 0

    for src_rel, out_name in mapping:
        src_path = ROOT / src_rel
        if not src_path.exists():
            raise FileNotFoundError(f"Missing source image: {src_path}")
        src_bytes = src_path.stat().st_size
        src_total += src_bytes

        with Image.open(src_path) as raw:
            im = ImageOps.exif_transpose(raw)
            t_bytes = save_resized_webp(im, thumb_dir / out_name, THUMB_MAX_SIDE, THUMB_QUALITY)
            f_bytes = save_resized_webp(im, full_dir / out_name, FULL_MAX_SIDE, FULL_QUALITY)
            thumb_total += t_bytes
            full_total += f_bytes
            print(
                f"[{slug}] {out_name:32s} | src {src_bytes/1024:7.1f}KB -> "
                f"thumb {t_bytes/1024:5.1f}KB | full {f_bytes/1024:6.1f}KB"
            )

    print(
        f"==> {slug} TOTAL: src {src_total/1024/1024:.2f}MB -> "
        f"thumb {thumb_total/1024/1024:.2f}MB + full {full_total/1024/1024:.2f}MB "
        f"(total {(thumb_total+full_total)/1024/1024:.2f}MB)\n"
    )


if __name__ == "__main__":
    process_exhibition("wangguozhao", WANGGUOZHAO_MAP)
    process_exhibition("zhanglin", ZHANGLIN_MAP)
