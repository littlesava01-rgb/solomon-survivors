# -*- coding: utf-8 -*-
"""Генерация новых врагов: оценки 1, 2, 3 + лечебный лут.

Новые враги — «Единица», «Двойка» и «Тройка»: крупные арабские цифры,
написанные толстым шрифтом. Цвета задаёт игрок: единица чёрная,
двойка красная, тройка синяя. Это прямо читается на арене и сразу
понятно, кто есть кто.

Одновременно генерируется лечебный лут: из врагов иногда выпадает
предмет, восстанавливающий здоровье.

Боссы тоже перерисовываются: по требованию игрока они должны быть
лишь немного крупнее обычных врагов, а не занимать пол-экрана.

Запуск: python scripts/gen_grades.py
"""
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_api import generate  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHEETS = os.path.join(ROOT, "art", "sheets")
os.makedirs(SHEETS, exist_ok=True)

STYLE = """Chunky 32-bit era pixel art game sprite sheet, hand-placed pixels,
strict limited palette, no anti-aliasing, no gradients, bold dark-navy
outline #1E293B, warm cream #FFF7ED, accent orange #F97316, deep shadow
#7C2D12, parchment #FDE68A, muted brown #92400E, teal-green #0F766E,
muted blue #1E3A5F for cold elements.
Birobidzhan / Jewish Autonomous Region ambience: small far-eastern Russian
border town, wooden and low-rise brick architecture, birch and larch trees,
mild blue-grey winter light. Warm, kind, nostalgic, NOT grim.

VIEWPOINT: this is a top-down GAME SPRITE sheet, seen from a three-quarter
top-down angle like an arcade survival game (Vampire Survivors), NOT an
isometric icon and NOT a side view. Objects sit flat as if lying on the
ground. Strong readable silhouette, single flat lighting, contact shadow
directly under the object only.

BACKGROUND: one single flat solid warm cream #FFF7ED fill, no texture, no
gradient, no vignette, no shadow on the background, no frame around the sheet.
"""

SHEET_LAYOUT = """SHEET LAYOUT: a clean 3x2 grid of {n} separate game
sprites, one sprite per cell, equal square cells, a clear empty cream gap
between neighbouring sprites, nothing touches the sheet edge, no frames, no
grid lines, no dividers, no labels, no letters, no words, no watermark,
no UI.

EVERY cell of the grid must hold exactly one of the listed objects, filling
its cell. Do not merge cells into a scene, do not add scenery, do not leave
a cell empty. Only the listed objects, nothing else.

{cell_list}
"""

# (id, описание)
CELLS = [
    ("enemy-unit",
     "a large bold Arabic numeral digit 1 written in solid BLACK ink, "
     "blocky sans-serif scoreboard shape with very thick strokes, drawn as a "
     "physical object standing on the ground, seen from a three-quarter "
     "top-down game angle, alone, no other digits"),
    ("enemy-two",
     "a large bold Arabic numeral digit 2 written in solid RED ink, "
     "blocky sans-serif scoreboard shape with very thick strokes, drawn as a "
     "physical object standing on the ground, seen from a three-quarter "
     "top-down game angle, alone, no other digits"),
    ("enemy-three",
     "a large bold Arabic numeral digit 3 written in solid BLUE ink, "
     "blocky sans-serif scoreboard shape with very thick strokes, drawn as a "
     "physical object standing on the ground, seen from a three-quarter "
     "top-down game angle, alone, no other digits"),
    ("pickup-apple",
     "a single glossy red apple with one green leaf and a short brown "
     "stem, seen from directly above, small round shape"),
    ("pickup-thermos",
     "a small green metal thermos flask with a silver screw cap and a thin "
     "wisp of white steam rising from the top, seen from directly above, "
     "compact shape"),
    ("pickup-jam",
     "a squat glass jar of dark red berry jam with a red-and-white checkered "
     "cloth lid tied on top, seen from directly above, small round shape"),
]

# (id, размер, описание) — боссы теперь лишь немного крупнее врагов.
BOSSES = [
    ("boss-exam", 88,
     "a folded exam paper sheet covered in dense scribbled handwriting "
     "lines, with a large red pen slashing diagonally across it, angular "
     "shape, seen from a three-quarter top-down game angle, heavy "
     "silhouette, filling most of the frame"),
    ("boss-diary", 96,
     "a closed diary notebook with a marbled dark cover, a stretched "
     "rubber band and a big red mark on the cover, bulky shape, seen from a "
     "three-quarter top-down game angle, filling most of the frame"),
    ("boss-diploma", 104,
     "a rolled certificate scroll tied with a red ribbon, unfurling "
     "slightly at one end, ornate shape, seen from a three-quarter top-down "
     "game angle, filling most of the frame"),
]


def build_sheet_prompt(items):
    cell_list = "\n".join(f"Cell {i}: {desc}" for i, (_id, desc) in enumerate(items, 1))
    return STYLE + "\n" + SHEET_LAYOUT.format(n=len(items), cell_list=cell_list)


def run_sheet(path):
    if os.path.exists(path) and os.path.getsize(path) > 20000:
        return f"skip {os.path.basename(path):28s} уже есть"
    t0 = time.time()
    try:
        generate(build_sheet_prompt(CELLS), size="1536x1024", out=path)
    except Exception as exc:  # noqa: BLE001
        return f"FAIL {os.path.basename(path):28s} {str(exc)[:80]}"
    return f"ok   {os.path.basename(path):28s} 6 объектов {round(time.time() - t0, 1)}s"


def run_boss(spec):
    boss_id, _size, desc = spec
    path = os.path.join(SHEETS, f"solo-bosses-{boss_id}.png")
    # Файл всегда перегенерируется: боссы стали меньше, и старый
    # 160-224 px спрайт не годится."
    t0 = time.time()
    prompt = STYLE + "\n" + (
        "ONE SINGLE OBJECT: " + desc +
        " The object must fill most of the frame.\n"
        "BACKGROUND: one single flat solid warm cream #FFF7ED fill, no "
        "texture, no gradient, no vignette, no shadow on the background, "
        "no frame."
    )
    try:
        generate(prompt, size="1024x1024", out=path)
    except Exception as exc:  # noqa: BLE001
        return f"FAIL {os.path.basename(path):34s} {str(exc)[:80]}"
    return f"ok   {os.path.basename(path):34s} {round(time.time() - t0, 1)}s"


if __name__ == "__main__":
    jobs = [("sheet", (os.path.join(SHEETS, "grades-1.png"),))] + \
           [("boss", (b,)) for b in BOSSES]

    def dispatch(job):
        if job[0] == "sheet":
            return run_sheet(job[1][0])
        return run_boss(job[1][0])

    with ThreadPoolExecutor(max_workers=2) as pool:
        for line in pool.map(dispatch, jobs):
            print(line, flush=True)
