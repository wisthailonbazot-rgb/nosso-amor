"""Prepare one seamless, unstained oak sample from the lot's CC0 Wood Floor scan."""
from pathlib import Path

import numpy as np
from PIL import Image

here = Path(__file__).resolve().parent
source = Image.open(here.parent / 'lotMaterialsAssets' / 'carvalho.webp').convert('L')
# Stay within one plank so a drawer or foot never inherits a floorboard joint.
plank = source.crop((94, 24, 162, 522)).transpose(Image.Transpose.ROTATE_90)
plank = np.asarray(plank, dtype=float)

def wrap_strip(pixels, overlap):
    ramp = .5 - .5 * np.cos(np.pi * np.arange(overlap) / overlap)
    blended = pixels[:, -overlap:] * (1-ramp) + pixels[:, :overlap] * ramp
    return np.concatenate([pixels[:, overlap:-overlap], blended], axis=1)

tile = wrap_strip(wrap_strip(plank, 38).T, 7).T
tile = Image.fromarray(tile.astype('float32')).resize((256, 64), Image.Resampling.LANCZOS)
grain = np.asarray(tile)
grain = np.clip((grain - grain.mean()) / max(grain.std(), 1), -3, 2)
albedo = np.clip(241 + grain * 7.6, 0, 255).round().astype('uint8')
Image.fromarray(albedo).save(here / 'oak-grain.png', optimize=True)
# Submillimetre pore relief. One repeat spans 1.15 m along and .23 m across.
relief = grain * .00042
dx = (np.roll(relief, 1, 1) - np.roll(relief, -1, 1)) / (2*1.15/256)
dy = (np.roll(relief, 1, 0) - np.roll(relief, -1, 0)) / (2*.23/64)
normals = np.stack([dx, dy, np.ones_like(dx)], axis=2)
normals /= np.linalg.norm(normals, axis=2, keepdims=True)
packed = Image.fromarray(np.uint8(np.rint(127.5*(1+normals))))
packed.quantize(colors=128, dither=Image.Dither.NONE).save(here / 'oak-normal.png', optimize=True)
