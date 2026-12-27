#!/usr/bin/env python3
"""AppFactory professional launcher-icon engine (offline, deterministic).

Renders a layered aurora-glass icon with a crisp category glyph, depth/shadow,
soft glow, grain, glass rim and adaptive-icon resources. No image API is used.
"""
import argparse
import math
import os
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


def hex_color(value: str, fallback: str) -> tuple[int, int, int]:
    value = (value or "").strip()
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        value = fallback
    return tuple(int(value[i:i + 2], 16) for i in (1, 3, 5))


def mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def build_background(size: int, primary: tuple[int, int, int], secondary: tuple[int, int, int]) -> Image.Image:
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    nx, ny = x / size, y / size
    deep = mix(mix(primary, (5, 7, 18), 0.72), secondary, 0.12)
    base = np.zeros((size, size, 3), dtype=np.float32)
    # Diagonal rich gradient.
    t = np.clip(nx * 0.55 + ny * 0.62, 0, 1)
    for ch in range(3):
        base[..., ch] = deep[ch] * (1 - t) + mix(primary, secondary, 0.35)[ch] * t
    # Three soft mesh orbs for depth.
    orbs = [
        (0.18, 0.14, 0.62, primary, 0.95),
        (0.88, 0.16, 0.58, secondary, 0.72),
        (0.72, 0.92, 0.70, mix(primary, secondary, 0.5), 0.60),
        (0.08, 0.88, 0.45, primary, 0.42),
    ]
    for cx, cy, radius, color, strength in orbs:
        d = np.sqrt((nx - cx) ** 2 + (ny - cy) ** 2)
        falloff = np.clip(1 - d / radius, 0, 1) ** 2.1
        for ch in range(3):
            base[..., ch] += falloff * color[ch] * strength * 0.55
    # Specular top-left highlight and vignette.
    spec = np.exp(-(((nx - 0.24) ** 2 + (ny - 0.10) ** 2) / 0.11))
    base += spec[..., None] * 42
    vignette = np.clip(1.08 - 0.42 * ((nx - 0.5) ** 2 + (ny - 0.5) ** 2) * 2.2, 0.72, 1.08)
    base *= vignette[..., None]
    arr = np.clip(base, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr, "RGB").convert("RGBA")

    # Subtle large flowing ribbon, grain and glass rim (rendered at 2x then blurred).
    decor = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    dd = ImageDraw.Draw(decor, "RGBA")
    dd.polygon([(0, size * 0.62), (size * 0.55, 0), (size * 0.86, 0), (0, size * 0.98)], fill=(255, 255, 255, 13))
    dd.polygon([(size * 0.34, size), (size, size * 0.30), (size, size * 0.56), (size * 0.64, size)], fill=(255, 255, 255, 9))
    dd.arc((-size * 0.28, size * 0.42, size * 0.52, size * 1.30), 200, 330, fill=(255, 255, 255, 30), width=max(2, size // 180))
    dd.arc((size * 0.62, -size * 0.30, size * 1.36, size * 0.42), 20, 140, fill=(255, 255, 255, 26), width=max(2, size // 200))
    decor = decor.filter(ImageFilter.GaussianBlur(size * 0.004))
    img = Image.alpha_composite(img, decor)

    # Film grain for a premium matte feel.
    rng = np.random.default_rng(1207)
    grain = rng.normal(0, 2.4, (size, size, 1)).repeat(3, axis=2)
    arr = np.clip(np.asarray(img.convert("RGB"), dtype=np.float32) + grain, 0, 255).astype(np.uint8)
    img = Image.fromarray(arr, "RGB").convert("RGBA")

    rim = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim, "RGBA")
    rd.rounded_rectangle((size * 0.035, size * 0.035, size * 0.965, size * 0.965), radius=int(size * 0.21), outline=(255, 255, 255, 46), width=max(2, size // 256))
    rd.rounded_rectangle((size * 0.075, size * 0.075, size * 0.925, size * 0.925), radius=int(size * 0.175), outline=(255, 255, 255, 18), width=max(1, size // 400))
    img = Image.alpha_composite(img, rim)
    return img


def symbol_for(name: str, category: str = "") -> str:
    text = f"{name} {category}".lower()
    rules = [
        ("pin", ["نقشه", "مسیر", "شهر", "سفر", "مکان", "map", "route", "city", "travel", "location", "trip"]),
        ("pill", ["دارو", "سلامت", "پزشک", "درمان", "بیمار", "medicine", "med", "health", "pill", "pharma"]),
        ("leaf", ["غذا", "کالری", "لقمه", "تغذیه", "رژیم", "food", "calorie", "meal", "diet", "recipe"]),
        ("wallet", ["مالی", "پول", "حساب", "هزینه", "خرج", "بودجه", "finance", "wallet", "money", "expense", "budget", "bank"]),
        ("gift", ["قرعه", "هدیه", "جایزه", "دورهمی", "lottery", "raffle", "gift", "wheel", "prize"]),
        ("book", ["یادداشت", "نوت", "سند", "کتاب", "درس", "دفتر", "نگارش", "note", "document", "book", "study", "odt", "diary", "writer"]),
        ("mic", ["ضبط", "صدا", "رکوردر", "پادکست", "recorder", "audio", "voice", "podcast", "mic"]),
        ("clock", ["زمان", "برنامه", "یادآور", "زمان‌بند", "time", "plan", "task", "reminder", "schedule", "todo"]),
        ("chart", ["آمار", "گزارش", "نمودار", "تحلیل", "هزینه", "chart", "report", "analytic", "stat", "tracker"]),
        ("calendar", ["تقویم", "رویداد", "مناسبت", "calendar", "event", "date"]),
        ("chart", ["حجم", "فشرده", "فایل", "zip", "compress", "storage", "cleaner"]),
        ("cart", ["خرید", "فروش", "سفارش", "shop", "store", "cart", "order", "price"]),
        ("home", ["خانه", "مسکن", "اجاره", "خانه‌داری", "home", "house", "rent"]),
        ("gamepad", ["بازی", "سرگرمی", "game", "play", "quiz", "puzzle"]),
        ("heart", ["عشق", "دوستی", "قلب", "خیریه", "heart", "love", "charity", "care"]),
        ("dumbbell", ["ورزش", "تمرین", "بدنسازی", "تناسب", "gym", "fitness", "workout", "sport"]),
        ("camera", ["عکس", "دوربین", "گالری", "photo", "camera", "image", "scanner"]),
        ("shield", ["امنیت", "رمز", "پسورد", "محافظت", "security", "password", "vault", "shield", "privacy"]),
        ("chat", ["پیام", "گفتگو", "چت", "نظرسنجی", "chat", "message", "talk", "survey"]),
        ("qr", ["بارکد", "بارکدخوان", "qr", "barcode", "scan"]),
        ("star", ["امتیاز", "ستاره", "بررسی", "rating", "review", "star", "favorite"]),
        ("bus", ["سفر", "اتوبوس", "حمل", "باربری", "transport", "bus", "delivery", "taxi"]),
        ("ticket", ["بلیت", "رویداد", "رزرو", "ticket", "booking", "reserve", "cinema"]),
        ("calculator", ["ماشین‌حساب", "محاسبه", "حساب", "calculator", "calc", "vat", "tax"]),
        ("tool", ["ابزار", "تعمیر", "سرویس", "tool", "fix", "repair", "wrench"]),
        ("cloud", ["ابر", "همگام", "backup", "پشتیبان", "cloud", "sync"]),
    ]
    for key, words in rules:
        if any(word in text for word in words):
            return key
    # Category fallbacks
    cat_map = {"finance": "wallet", "health": "pill", "education": "book", "food": "leaf", "travel": "pin",
               "productivity": "clock", "game": "gamepad", "lifestyle": "heart", "entertainment": "star",
               "social": "chat", "utility": "tool"}
    for key, value in cat_map.items():
        if key in text:
            return value
    return "monogram"


def font_for(size: int, font_path: str) -> ImageFont.FreeTypeFont:
    for candidate in [font_path, "/tmp/Vazirmatn-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]:
        if candidate and os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


def draw_glyph_mask(size: int, key: str, name: str, font_path: str) -> Image.Image:
    """Returns a white alpha mask of the glyph (drawn inside the adaptive safe zone)."""
    mask = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(mask, "RGBA")
    cx = cy = size / 2
    s = size
    W = (255, 255, 255, 255)
    sw = max(6, int(s * 0.030))  # stroke width
    R = lambda n: int(s * n)

    if key == "pin":
        # Teardrop map pin with hole + inner dot.
        d.ellipse((cx - s * 0.165, cy - s * 0.29, cx + s * 0.165, cy + s * 0.09), fill=W)
        d.polygon([(cx - s * 0.142, cy - s * 0.02), (cx + s * 0.142, cy - s * 0.02), (cx, cy + s * 0.30)], fill=W)
        d.ellipse((cx - s * 0.072, cy - s * 0.205, cx + s * 0.072, cy - s * 0.055), fill=(0, 0, 0, 0))
    elif key == "pill":
        cap = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        cd = ImageDraw.Draw(cap)
        w, h = s * 0.25, s * 0.56
        cd.rounded_rectangle((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), radius=int(w / 2), fill=W)
        cd.rounded_rectangle((cx - w / 2, cy - h / 2, cx + w / 2, cy + h * 0.04), radius=int(w / 2), fill=(0, 0, 0, 0))
        cd.rectangle((cx - w / 2, cy - h * 0.06, cx + w / 2, cy + h * 0.04), fill=(0, 0, 0, 0))
        cd.rounded_rectangle((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), radius=int(w / 2), outline=W, width=sw)
        cap = cap.rotate(-35, resample=Image.BICUBIC, center=(size / 2, size / 2))
        mask.alpha_composite(cap)
        # small plus badge
        ax, ay, arm, th = cx + s * 0.17, cy - s * 0.17, s * 0.085, s * 0.052
        d.rounded_rectangle((ax - arm, ay - th / 2, ax + arm, ay + th / 2), radius=int(th / 2), fill=W)
        d.rounded_rectangle((ax - th / 2, ay - arm, ax + th / 2, ay + arm), radius=int(th / 2), fill=W)
    elif key == "wallet":
        w, h = s * 0.46, s * 0.33
        d.rounded_rectangle((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), radius=int(s * 0.075), fill=W)
        d.rounded_rectangle((cx + w * 0.05, cy - h * 0.15, cx + w * 0.52, cy + h * 0.24), radius=int(s * 0.06), fill=(0, 0, 0, 0))
        d.rounded_rectangle((cx + w * 0.04, cy - h * 0.17, cx + w * 0.50, cy + h * 0.24), radius=int(s * 0.06), outline=W, width=sw)
        d.ellipse((cx + w * 0.30, cy - s * 0.032, cx + w * 0.30 + s * 0.064, cy + s * 0.032), fill=W)
        d.rounded_rectangle((cx - w * 0.38, cy - h * 0.34, cx + w * 0.02, cy - h * 0.26), radius=int(s * 0.022), fill=W)
    elif key == "book":
        w, h = s * 0.38, s * 0.46
        x0, y0 = cx - w / 2, cy - h / 2
        d.rounded_rectangle((x0, y0, x0 + w, y0 + h), radius=int(s * 0.06), fill=W)
        d.rounded_rectangle((x0 + w * 0.06, y0 + h * 0.06, x0 + w * 0.30, y0 + h * 0.94), radius=int(s * 0.02), fill=(0, 0, 0, 0))
        for i in range(3):
            yy = y0 + h * (0.30 + i * 0.19)
            d.rounded_rectangle((x0 + w * 0.40, yy, x0 + w * (0.86 - i * 0.12), yy + h * 0.065), radius=int(s * 0.02), fill=W)
        d.rounded_rectangle((x0 + w * 0.06, y0 - s * 0.02, x0 + w * 0.30, y0 + h * 0.94), radius=int(s * 0.02), fill=(0, 0, 0, 0), outline=W, width=max(3, sw // 2))
    elif key == "gift":
        w, h = s * 0.44, s * 0.30
        x0, y0 = cx - w / 2, cy - h * 0.15
        d.rounded_rectangle((x0, y0 + h * 0.38, x0 + w, y0 + h * 1.42), radius=int(s * 0.06), fill=W)
        d.rounded_rectangle((x0 - s * 0.035, y0, x0 + w + s * 0.035, y0 + h * 0.48), radius=int(s * 0.055), fill=W)
        d.rectangle((cx - s * 0.04, y0 + h * 0.04, cx + s * 0.04, y0 + h * 1.42), fill=(0, 0, 0, 0))
        d.rectangle((x0, y0 + h * 0.42, x0 + w, y0 + h * 0.52), fill=(0, 0, 0, 0))
        for sx in (-1, 1):
            d.ellipse((cx + sx * s * 0.12 - s * 0.105, y0 - s * 0.14, cx + sx * s * 0.12 + s * 0.105, y0 + s * 0.075), outline=W, width=sw)
    elif key == "leaf":
        # Stylized leaf with midrib cutout.
        leaf = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ld = ImageDraw.Draw(leaf)
        ld.ellipse((cx - s * 0.20, cy - s * 0.23, cx + s * 0.19, cy + s * 0.21), fill=W)
        ld.polygon([(cx + s * 0.02, cy - s * 0.20), (cx + s * 0.12, cy - s * 0.34), (cx + s * 0.15, cy - s * 0.12)], fill=W)
        leaf = leaf.rotate(-18, resample=Image.BICUBIC, center=(size / 2, size / 2))
        mask.alpha_composite(leaf)
        d.line((cx - s * 0.12, cy + s * 0.14, cx + s * 0.11, cy - s * 0.15), fill=(0, 0, 0, 0), width=max(4, sw))
        d.line((cx - s * 0.18, cy + s * 0.24, cx - s * 0.08, cy + s * 0.10), fill=W, width=max(4, sw // 2))
    elif key == "mic":
        d.rounded_rectangle((cx - s * 0.10, cy - s * 0.27, cx + s * 0.10, cy + s * 0.09), radius=int(s * 0.10), fill=W)
        d.arc((cx - s * 0.20, cy - s * 0.08, cx + s * 0.20, cy + s * 0.25), 0, 180, fill=W, width=sw)
        d.rounded_rectangle((cx - sw / 2, cy + s * 0.17, cx + sw / 2, cy + s * 0.31), radius=int(sw / 2), fill=W)
        d.rounded_rectangle((cx - s * 0.13, cy + s * 0.30, cx + s * 0.13, cy + s * 0.30 + sw), radius=int(sw / 2), fill=W)
    elif key == "clock":
        d.ellipse((cx - s * 0.23, cy - s * 0.23, cx + s * 0.23, cy + s * 0.23), outline=W, width=sw)
        d.line((cx, cy, cx, cy - s * 0.13), fill=W, width=sw)
        d.line((cx, cy, cx + s * 0.10, cy + s * 0.06), fill=W, width=sw)
        d.ellipse((cx - s * 0.045, cy - s * 0.045, cx + s * 0.045, cy + s * 0.045), fill=W)
    elif key == "chart":
        for i, hh in enumerate((0.16, 0.27, 0.21, 0.34)):
            x0 = cx - s * 0.24 + i * s * 0.125
            d.rounded_rectangle((x0, cy + s * 0.20 - s * hh, x0 + s * 0.085, cy + s * 0.20), radius=int(s * 0.025), fill=W)
        d.line((cx - s * 0.24, cy + s * 0.23, cx + s * 0.25, cy + s * 0.23), fill=W, width=sw)
        d.line((cx - s * 0.20, cy - s * 0.04, cx - s * 0.06, cy - s * 0.12, cx + s * 0.02, cy - s * 0.04, cx + s * 0.20, cy - s * 0.22), fill=W, width=sw // 2, joint="curve")
    elif key == "calendar":
        d.rounded_rectangle((cx - s * 0.22, cy - s * 0.18, cx + s * 0.22, cy + s * 0.22), radius=int(s * 0.055), outline=W, width=sw)
        d.rectangle((cx - s * 0.22, cy - s * 0.18, cx + s * 0.22, cy - s * 0.07), fill=W)
        for rx in (-0.12, 0.12):
            d.rounded_rectangle((cx + s * rx - s * 0.022, cy - s * 0.27, cx + s * rx + s * 0.022, cy - s * 0.12), radius=int(s * 0.02), fill=W)
        for r in range(2):
            for c in range(3):
                xx = cx - s * 0.14 + c * s * 0.13
                yy = cy + s * 0.0 + r * s * 0.12
                d.ellipse((xx, yy, xx + s * 0.05, yy + s * 0.05), fill=W)
    elif key == "cart":
        d.line((cx - s * 0.24, cy - s * 0.20, cx - s * 0.17, cy - s * 0.20, cx - s * 0.10, cy + s * 0.10, cx + s * 0.20, cy + s * 0.10), fill=W, width=sw, joint="curve")
        d.line((cx - s * 0.16, cy - s * 0.08, cx + s * 0.25, cy - s * 0.08, cx + s * 0.19, cy + s * 0.10), fill=W, width=sw, joint="curve")
        for wx in (-0.09, 0.15):
            d.ellipse((cx + s * wx - s * 0.045, cy + s * 0.19, cx + s * wx + s * 0.045, cy + s * 0.28), fill=W)
    elif key == "home":
        d.polygon([(cx, cy - s * 0.26), (cx + s * 0.25, cy - s * 0.02), (cx + s * 0.19, cy - s * 0.02), (cx + s * 0.19, cy + s * 0.22), (cx - s * 0.19, cy + s * 0.22), (cx - s * 0.19, cy - s * 0.02), (cx - s * 0.25, cy - s * 0.02)], fill=W)
        d.rounded_rectangle((cx - s * 0.055, cy + s * 0.08, cx + s * 0.055, cy + s * 0.22), radius=int(s * 0.025), fill=(0, 0, 0, 0))
    elif key == "gamepad":
        d.rounded_rectangle((cx - s * 0.27, cy - s * 0.13, cx + s * 0.27, cy + s * 0.16), radius=int(s * 0.16), fill=W)
        d.line((cx - s * 0.16, cy + s * 0.01, cx - s * 0.06, cy + s * 0.01), fill=(0, 0, 0, 0), width=sw)
        d.line((cx - s * 0.11, cy - s * 0.05, cx - s * 0.11, cy + s * 0.07), fill=(0, 0, 0, 0), width=sw)
        for bx, by in ((0.10, -0.03), (0.17, 0.04), (0.11, 0.10), (0.04, 0.03)):
            d.ellipse((cx + s * bx - s * 0.032, cy + s * by - s * 0.032, cx + s * bx + s * 0.032, cy + s * by + s * 0.032), fill=(0, 0, 0, 0))
    elif key == "heart":
        d.ellipse((cx - s * 0.24, cy - s * 0.20, cx + s * 0.02, cy + s * 0.08), fill=W)
        d.ellipse((cx - s * 0.02, cy - s * 0.20, cx + s * 0.24, cy + s * 0.08), fill=W)
        d.polygon([(cx - s * 0.215, cy + s * 0.0), (cx + s * 0.215, cy + s * 0.0), (cx, cy + s * 0.26)], fill=W)
    elif key == "dumbbell":
        for sx in (-0.20, 0.20):
            d.rounded_rectangle((cx + s * sx - s * 0.065, cy - s * 0.16, cx + s * sx + s * 0.065, cy + s * 0.16), radius=int(s * 0.045), fill=W)
        for sx in (-0.30, 0.30):
            d.rounded_rectangle((cx + s * sx - s * 0.035, cy - s * 0.10, cx + s * sx + s * 0.035, cy + s * 0.10), radius=int(s * 0.035), fill=W)
        d.rounded_rectangle((cx - s * 0.15, cy - s * 0.04, cx + s * 0.15, cy + s * 0.04), radius=int(s * 0.04), fill=W)
    elif key == "camera":
        d.rounded_rectangle((cx - s * 0.25, cy - s * 0.14, cx + s * 0.25, cy + s * 0.21), radius=int(s * 0.065), fill=W)
        d.rounded_rectangle((cx - s * 0.10, cy - s * 0.23, cx + s * 0.09, cy - s * 0.13), radius=int(s * 0.03), fill=W)
        d.ellipse((cx - s * 0.105, cy - s * 0.04, cx + s * 0.105, cy + s * 0.17), fill=(0, 0, 0, 0))
        d.ellipse((cx - s * 0.065, cy + s * 0.0, cx + s * 0.065, cy + s * 0.13), fill=W)
    elif key == "shield":
        d.polygon([(cx, cy - s * 0.27), (cx + s * 0.21, cy - s * 0.17), (cx + s * 0.18, cy + s * 0.08), (cx, cy + s * 0.27), (cx - s * 0.18, cy + s * 0.08), (cx - s * 0.21, cy - s * 0.17)], fill=W)
        d.line((cx - s * 0.085, cy + s * 0.0, cx - s * 0.02, cy + s * 0.065, cx + s * 0.10, cy - s * 0.075), fill=(0, 0, 0, 0), width=sw, joint="curve")
    elif key == "chat":
        d.rounded_rectangle((cx - s * 0.23, cy - s * 0.20, cx + s * 0.23, cy + s * 0.12), radius=int(s * 0.095), fill=W)
        d.polygon([(cx - s * 0.12, cy + s * 0.09), (cx - s * 0.16, cy + s * 0.25), (cx + s * 0.02, cy + s * 0.11)], fill=W)
        for i in range(3):
            d.ellipse((cx - s * 0.12 + i * s * 0.10, cy - s * 0.06, cx - s * 0.06 + i * s * 0.10, cy - s * 0.0), fill=(0, 0, 0, 0))
    elif key == "qr":
        for qx, qy in ((-0.24, -0.24), (0.06, -0.24), (-0.24, 0.06)):
            d.rounded_rectangle((cx + s * qx, cy + s * qy, cx + s * qx + s * 0.18, cy + s * qy + s * 0.18), radius=int(s * 0.03), outline=W, width=sw)
            d.rounded_rectangle((cx + s * qx + s * 0.055, cy + s * qy + s * 0.055, cx + s * qx + s * 0.125, cy + s * qy + s * 0.125), radius=int(s * 0.02), fill=W)
        for qx, qy in ((0.06, 0.06), (0.15, 0.15), (0.24, 0.07), (0.07, 0.24), (0.19, 0.23)):
            d.rounded_rectangle((cx + s * qx, cy + s * qy, cx + s * qx + s * 0.064, cy + s * qy + s * 0.064), radius=int(s * 0.015), fill=W)
    elif key == "star":
        pts = []
        for i in range(10):
            ang = math.radians(-90 + i * 36)
            rad = s * (0.25 if i % 2 == 0 else 0.115)
            pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
        d.polygon(pts, fill=W)
    elif key == "bus":
        d.rounded_rectangle((cx - s * 0.22, cy - s * 0.21, cx + s * 0.22, cy + s * 0.16), radius=int(s * 0.085), fill=W)
        d.rounded_rectangle((cx - s * 0.17, cy - s * 0.15, cx + s * 0.17, cy - s * 0.01), radius=int(s * 0.04), fill=(0, 0, 0, 0))
        for wx in (-0.14, 0.14):
            d.ellipse((cx + s * wx - s * 0.06, cy + s * 0.09, cx + s * wx + s * 0.06, cy + s * 0.21), fill=(0, 0, 0, 0))
            d.ellipse((cx + s * wx - s * 0.035, cy + s * 0.115, cx + s * wx + s * 0.035, cy + s * 0.185), fill=W)
    elif key == "ticket":
        d.rounded_rectangle((cx - s * 0.26, cy - s * 0.14, cx + s * 0.26, cy + s * 0.14), radius=int(s * 0.05), fill=W)
        for i in range(5):
            d.ellipse((cx - s * 0.055, cy - s * 0.14 + i * s * 0.062, cx + s * 0.055, cy - s * 0.14 + i * s * 0.062 + s * 0.036), fill=(0, 0, 0, 0))
        d.rounded_rectangle((cx - s * 0.20, cy - s * 0.065, cx - s * 0.03, cy - s * 0.025), radius=int(s * 0.02), fill=(0, 0, 0, 0))
    elif key == "calculator":
        d.rounded_rectangle((cx - s * 0.17, cy - s * 0.25, cx + s * 0.17, cy + s * 0.25), radius=int(s * 0.055), fill=W)
        d.rounded_rectangle((cx - s * 0.11, cy - s * 0.19, cx + s * 0.11, cy - s * 0.09), radius=int(s * 0.025), fill=(0, 0, 0, 0))
        for r in range(3):
            for c in range(3):
                d.ellipse((cx - s * 0.115 + c * s * 0.095, cy + s * 0.0 + r * s * 0.075, cx - s * 0.075 + c * s * 0.095, cy + s * 0.04 + r * s * 0.075), fill=(0, 0, 0, 0))
    elif key == "tool":
        # wrench
        d.arc((cx - s * 0.22, cy - s * 0.27, cx + s * 0.10, cy + s * 0.05), 220, 40, fill=W, width=sw)
        d.line((cx - s * 0.06, cy - s * 0.06, cx + s * 0.19, cy + s * 0.20), fill=W, width=int(s * 0.075))
        d.ellipse((cx + s * 0.12, cy + s * 0.12, cx + s * 0.25, cy + s * 0.25), fill=W)
    elif key == "cloud":
        d.ellipse((cx - s * 0.23, cy - s * 0.02, cx - s * 0.01, cy + s * 0.18), fill=W)
        d.ellipse((cx - s * 0.10, cy - s * 0.16, cx + s * 0.14, cy + s * 0.14), fill=W)
        d.ellipse((cx + s * 0.03, cy - s * 0.03, cx + s * 0.24, cy + s * 0.17), fill=W)
        d.rounded_rectangle((cx - s * 0.16, cy + s * 0.05, cx + s * 0.18, cy + s * 0.18), radius=int(s * 0.06), fill=W)
    else:
        # Premium monogram fallback: first letters with geometric ring.
        clean = re.sub(r"[\s\-_]+", " ", (name or "").strip())
        word = next((part for part in clean.split(" ") if part), "A")
        letters = word[:2] if re.match(r"[\u0600-\u06FF]", word) else (re.sub(r"[^A-Za-z0-9]", "", word)[:1] or "A").upper()
        font = font_for(int(s * 0.28), font_path)
        bbox = d.textbbox((0, 0), letters, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        d.text((cx - tw / 2 - bbox[0], cy - th / 2 - bbox[1]), letters, font=font, fill=W)
        d.arc((cx - s * 0.30, cy - s * 0.30, cx + s * 0.30, cy + s * 0.30), 205, 335, fill=W, width=max(3, sw // 2))
        d.arc((cx - s * 0.30, cy - s * 0.30, cx + s * 0.30, cy + s * 0.30), 25, 155, fill=W, width=max(3, sw // 2))
    return mask


def render_icon(name: str, primary_hex: str, secondary_hex: str, category: str, font_path: str, size: int = 1024) -> Image.Image:
    primary = hex_color(primary_hex, "#8B5CF6")
    secondary = hex_color(secondary_hex, "#00D9FF")
    SS = 2
    big = size * SS
    bg = build_background(big, primary, secondary)
    glyph_key = symbol_for(name, category)
    mask_big = draw_glyph_mask(big, glyph_key, name, font_path)
    alpha = mask_big.split()[3]

    # Layered glyph: colored extrusion + soft glow + gradient face + top highlight.
    glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    glow.putalpha(alpha.filter(ImageFilter.GaussianBlur(big * 0.028)).point(lambda p: int(p * 0.55)))
    glow_color = Image.new("RGBA", (big, big), (*mix(primary, secondary, 0.5), 255))
    glow_color.putalpha(glow.split()[3])
    bg.alpha_composite(glow_color)

    extrude = Image.new("RGBA", (big, big), (*mix(primary, (4, 6, 16), 0.62), 255))
    extrude.putalpha(alpha.point(lambda p: int(p * 0.85)))
    bg.alpha_composite(extrude, dest=(int(big * 0.008), int(big * 0.018)))
    shadow = Image.new("RGBA", (big, big), (0, 0, 0, 255))
    shadow.putalpha(alpha.filter(ImageFilter.GaussianBlur(big * 0.018)).point(lambda p: int(p * 0.38)))
    bg.alpha_composite(shadow, dest=(int(big * 0.010), int(big * 0.030)))

    # Face gradient (white with hint of secondary at bottom).
    yy = np.linspace(0, 1, big, dtype=np.float32)[:, None]
    face_rgb = np.zeros((big, big, 3), dtype=np.float32)
    top = np.array([255, 255, 255], dtype=np.float32)
    bottom = np.array(mix((255, 255, 255), secondary, 0.22), dtype=np.float32)
    for ch in range(3):
        face_rgb[..., ch] = top[ch] * (1 - yy) + bottom[ch] * yy
    face = Image.fromarray(face_rgb.astype(np.uint8), "RGB").convert("RGBA")
    face.putalpha(alpha)
    bg.alpha_composite(face)

    # Inner top-left specular sheen on glyph faces.
    sheen = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    sheen.paste((255, 255, 255, 62), mask=alpha.crop((0, 0, big, big)))
    bg = Image.alpha_composite(bg, Image.composite(sheen, Image.new("RGBA", (big, big), (0, 0, 0, 0)), alpha.point(lambda p: 0)))

    # Outer subtle framing ring + top glass highlight.
    finish = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    fd = ImageDraw.Draw(finish, "RGBA")
    fd.arc((big * 0.085, big * 0.085, big * 0.915, big * 0.915), 202, 318, fill=(255, 255, 255, 54), width=max(3, big // 190))
    fd.arc((big * 0.085, big * 0.085, big * 0.915, big * 0.915), 22, 138, fill=(255, 255, 255, 20), width=max(2, big // 300))
    bg = Image.alpha_composite(bg, finish)

    # Downsample for crisp anti-aliased edges.
    return bg.resize((size, size), Image.LANCZOS)


def make_icon(name: str, colors: list[str], font_path: str, output: Path, foreground: Path, category: str = "") -> None:
    primary_hex = colors[0] if colors else "#8B5CF6"
    secondary_hex = colors[1] if len(colors) > 1 else "#00D9FF"
    start = hex_color(primary_hex, "#8B5CF6")
    end = hex_color(secondary_hex, "#00D9FF")
    icon_512 = render_icon(name, primary_hex, secondary_hex, category, font_path, 512)
    output.parent.mkdir(parents=True, exist_ok=True)
    icon_512.save(output, "PNG", optimize=True)
    res = output.parent / "app" / "src" / "main" / "res"

    # Full-bleed 1024 for mipmaps; adaptive foreground in 66% safe zone (transparent).
    icon_1024 = render_icon(name, primary_hex, secondary_hex, category, font_path, 1024)
    glyph = draw_glyph_mask(432, symbol_for(name, category), name, font_path)
    # Scale glyph to fit within safe zone and add depth/shadow on transparent foreground.
    fg = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
    alpha = glyph.split()[3]
    shadow = Image.new("RGBA", (432, 432), (5, 6, 16, 255))
    shadow.putalpha(alpha.filter(ImageFilter.GaussianBlur(7)).point(lambda p: int(p * 0.35)))
    fg.alpha_composite(shadow, dest=(2, 5))
    face = Image.new("RGBA", (432, 432), (255, 255, 255, 255))
    face.putalpha(alpha)
    fg.alpha_composite(face)
    foreground.parent.mkdir(parents=True, exist_ok=True)
    fg.save(foreground, "PNG", optimize=True)

    nodpi_dir = res / "drawable-nodpi"
    nodpi_dir.mkdir(parents=True, exist_ok=True)
    icon_512.save(nodpi_dir / "app_logo.png", "PNG", optimize=True)

    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for density, px in densities.items():
        folder = res / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        square = icon_1024.resize((px, px), Image.LANCZOS)
        # Rounded-square legacy icon with transparent corners.
        mask = Image.new("L", (px * 4, px * 4), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, px * 4 - 1, px * 4 - 1), radius=int(px * 4 * 0.22), fill=255)
        mask = mask.resize((px, px), Image.LANCZOS)
        launcher = square.copy()
        launcher.putalpha(mask)
        launcher.save(folder / "ic_launcher.webp", "WEBP", lossless=True, quality=100)
        rmask = Image.new("L", (px * 4, px * 4), 0)
        ImageDraw.Draw(rmask).ellipse((0, 0, px * 4 - 1, px * 4 - 1), fill=255)
        rmask = rmask.resize((px, px), Image.LANCZOS)
        round_icon = square.copy()
        round_icon.putalpha(rmask)
        round_icon.save(folder / "ic_launcher_round.webp", "WEBP", lossless=True, quality=100)

    drawable = res / "drawable"
    drawable.mkdir(parents=True, exist_ok=True)
    (drawable / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n'
        f'    <gradient android:startColor="#{start[0]:02X}{start[1]:02X}{start[2]:02X}" '
        f'android:endColor="#{end[0]:02X}{end[1]:02X}{end[2]:02X}" android:angle="135" />\n'
        '</shape>\n',
        encoding="utf-8",
    )
    fg.save(nodpi_dir / "ic_launcher_foreground.png", "PNG", optimize=True)
    old_vector = drawable / "ic_launcher_foreground.xml"
    if old_vector.exists():
        old_vector.unlink()
    for anydpi in (res / "mipmap-anydpi", res / "mipmap-anydpi-v26"):
        anydpi.mkdir(parents=True, exist_ok=True)
        for name_attr in ("ic_launcher", "ic_launcher_round"):
            (anydpi / f"{name_attr}.xml").write_text(
                '<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '    <background android:drawable="@drawable/ic_launcher_background" />\n'
                '    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n'
                '    <monochrome android:drawable="@drawable/ic_launcher_foreground" />\n'
                '</adaptive-icon>\n',
                encoding="utf-8",
            )

    values = res / "values"
    colors_xml = values / "colors.xml"
    try:
        text = colors_xml.read_text(encoding="utf-8") if colors_xml.exists() else "<resources>\n</resources>\n"
        if "ic_launcher_background" not in text:
            text = text.replace("</resources>", f'    <color name="ic_launcher_background">#{start[0]:02X}{start[1]:02X}{start[2]:02X}</color>\n</resources>')
            colors_xml.write_text(text, encoding="utf-8")
    except OSError:
        pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--name", default="AppFactory App")
    parser.add_argument("--colors", default="#8B5CF6,#00D9FF")
    parser.add_argument("--category", default="")
    parser.add_argument("--font", default="")
    args = parser.parse_args()
    workspace = Path(args.workspace).resolve()
    if not (workspace / "app").is_dir():
        print("invalid workspace", file=sys.stderr)
        return 2
    res = workspace / "app" / "src" / "main" / "res"
    colors = [part.strip() for part in args.colors.split(",") if part.strip()]
    make_icon(args.name, colors, args.font, workspace / "app-icon.png", res / "drawable-nodpi" / "ic_launcher_foreground.png", args.category)
    print(str(workspace / "app-icon.png"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
