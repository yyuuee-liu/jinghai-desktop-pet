#!/usr/bin/env python3
"""Split approved idle sheets into aligned transparent PNG frames."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "src" / "assets"
PREVIEWS = ASSETS / "animation-previews"
OUTPUT = ASSETS / "idle-frames"


@dataclass(frozen=True)
class SpriteSpec:
    character_id: str
    source_art: str
    sheet: str
    columns: int
    rows: int
    row: int


SPECS = (
    SpriteSpec("lan_qingqiu", "lan-qingqiu.png", "lan-qingqiu-idle-approved.png", 6, 1, 0),
    SpriteSpec("lin_cang", "lin-cang.png", "other-characters-idle-approved.png", 5, 3, 0),
    SpriteSpec("karlie_bernadotte", "karlie-bernardotte.png", "other-characters-idle-approved.png", 5, 3, 1),
    SpriteSpec("xu_tuan", "xu-tuan.png", "other-characters-idle-approved.png", 5, 3, 2),
)


def split_cell(sheet: Image.Image, columns: int, rows: int, column: int, row: int) -> Image.Image:
    width, height = sheet.size
    left = round(column * width / columns)
    right = round((column + 1) * width / columns)
    top = round(row * height / rows)
    bottom = round((row + 1) * height / rows)
    return sheet.crop((left, top, right, bottom)).convert("RGB")


def background_color(rgb: np.ndarray) -> np.ndarray:
    border = max(4, min(rgb.shape[:2]) // 30)
    samples = np.concatenate(
        (
            rgb[:border].reshape(-1, 3),
            rgb[-border:].reshape(-1, 3),
            rgb[:, :border].reshape(-1, 3),
            rgb[:, -border:].reshape(-1, 3),
        ),
        axis=0,
    )
    # Keep neutral, medium-bright pixels so a tail or weapon crossing a cell edge
    # cannot pull the sampled background toward the character palette.
    spread = np.ptp(samples, axis=1)
    brightness = samples.mean(axis=1)
    neutral = samples[(spread < 10) & (brightness > 190)]
    return np.median(neutral if len(neutral) else samples, axis=0)


def remove_preview_background(cell: Image.Image) -> Image.Image:
    rgb = np.asarray(cell, dtype=np.float32)
    bg = background_color(rgb)
    distance = np.sqrt(np.sum((rgb - bg) ** 2, axis=2))

    # The approved sheets use a nearly uniform RGB 220–224 backdrop. A soft
    # distance matte keeps white hair and antialiased fur while removing it.
    transparent_at = 4.0
    opaque_at = 24.0
    alpha = np.clip((distance - transparent_at) / (opaque_at - transparent_at), 0, 1)
    alpha = np.power(alpha, 0.82)

    # Fully preserve confidently non-background pixels. This prevents dark hair,
    # fine line art and saturated tail tips from becoming translucent.
    chroma = np.ptp(rgb, axis=2)
    brightness = rgb.mean(axis=2)
    alpha[(chroma > 30) | (brightness < 185)] = 1.0

    alpha_u8 = np.rint(alpha * 255).astype(np.uint8)

    # Contact-sheet poses can cross a grid boundary. Retain the dominant connected
    # character and discard small pieces belonging to adjacent rows or columns.
    labels, count = ndimage.label(alpha_u8 > 40)
    if count:
        sizes = np.bincount(labels.ravel())
        sizes[0] = 0
        primary = labels == int(sizes.argmax())
        primary = ndimage.binary_dilation(primary, iterations=2)
        alpha_u8[~primary] = 0

    rgba = np.dstack((rgb.astype(np.uint8), alpha_u8))
    return Image.fromarray(rgba, "RGBA")


def alpha_bbox(image: Image.Image, threshold: int = 18) -> tuple[int, int, int, int]:
    alpha = np.asarray(image.getchannel("A"))
    points = np.argwhere(alpha > threshold)
    if not len(points):
        raise ValueError("No foreground pixels found")
    top, left = points.min(axis=0)
    bottom, right = points.max(axis=0) + 1
    return int(left), int(top), int(right), int(bottom)


def normalized_source_geometry(source: Image.Image, max_dimension: int = 640):
    source_width, source_height = source.size
    scale = max_dimension / max(source_width, source_height)
    canvas = (round(source_width * scale), round(source_height * scale))
    source_bbox = source.getchannel("A").getbbox()
    if source_bbox is None:
        raise ValueError("Source art has no visible pixels")
    mapped_bbox = tuple(round(value * scale) for value in source_bbox)
    return canvas, mapped_bbox


def align_to_source(frame: Image.Image, source: Image.Image, common_scale: float) -> Image.Image:
    canvas_size, target_box = normalized_source_geometry(source)
    left, top, right, bottom = target_box
    crop = frame.crop(alpha_bbox(frame, threshold=18))
    fitted_size = (max(1, round(crop.width * common_scale)), max(1, round(crop.height * common_scale)))
    crop = crop.resize(fitted_size, Image.Resampling.LANCZOS)

    # Match the original character's horizontal center and bottom baseline. The
    # generated secondary motion remains inside a stable application canvas.
    x = round((left + right - crop.width) / 2)
    y = bottom - crop.height
    canvas = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    canvas.alpha_composite(crop, (x, y))
    return canvas


def group_scale(frames: list[Image.Image], source: Image.Image) -> float:
    _, target_box = normalized_source_geometry(source)
    left, top, right, bottom = target_box
    target_width = right - left
    target_height = bottom - top
    crops = [alpha_bbox(frame, threshold=18) for frame in frames]
    widest = max(right - left for left, top, right, bottom in crops)
    tallest = max(bottom - top for left, top, right, bottom in crops)
    return min(target_width / widest, target_height / tallest)


def make_checkerboard(size: tuple[int, int], cell: int = 16) -> Image.Image:
    image = Image.new("RGB", size, "#e8e9ec")
    draw = ImageDraw.Draw(image)
    for y in range(0, size[1], cell):
        for x in range(0, size[0], cell):
            if (x // cell + y // cell) % 2:
                draw.rectangle((x, y, x + cell - 1, y + cell - 1), fill="#d4d6dc")
    return image


def main() -> None:
    preview_rows: list[list[Image.Image]] = []
    for spec in SPECS:
        source = Image.open(ASSETS / spec.source_art).convert("RGBA")
        sheet = Image.open(PREVIEWS / spec.sheet).convert("RGB")
        destination = OUTPUT / spec.character_id
        destination.mkdir(parents=True, exist_ok=True)

        transparent_cells = []
        for column in range(spec.columns):
            cell = split_cell(sheet, spec.columns, spec.rows, column, spec.row)
            transparent_cells.append(remove_preview_background(cell))

        common_scale = group_scale(transparent_cells, source)
        frames = []
        for column, transparent in enumerate(transparent_cells):
            frame = align_to_source(transparent, source, common_scale)
            frame.save(destination / f"idle-{column}.png", optimize=True)
            frames.append(frame)
        preview_rows.append(frames)

    thumb = (220, 220)
    gap = 12
    columns = max(len(row) for row in preview_rows)
    preview_size = (columns * (thumb[0] + gap) + gap, len(preview_rows) * (thumb[1] + gap) + gap)
    preview = make_checkerboard(preview_size)
    for row_index, frames in enumerate(preview_rows):
        for column_index, frame in enumerate(frames):
            layer = frame.copy()
            layer.thumbnail(thumb, Image.Resampling.LANCZOS)
            x = gap + column_index * (thumb[0] + gap) + (thumb[0] - layer.width) // 2
            y = gap + row_index * (thumb[1] + gap) + (thumb[1] - layer.height) // 2
            preview.paste(layer, (x, y), layer)
    preview.save(OUTPUT / "idle-frames-checkerboard-preview.png", optimize=True)


if __name__ == "__main__":
    main()
