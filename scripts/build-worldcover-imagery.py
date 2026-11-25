"""Build regional true-colour fallback tiles from the open ESA WorldCover archive."""

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds, rowcol
from rasterio.windows import from_bounds as window_from_bounds


BUCKET = 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021'
SOURCE = 'https://registry.opendata.aws/esa-worldcover-vito-composites/'
DIST = Path('dist')


def build(source_id, bounds, resolution, overview_only):
    west, south, east, north = bounds
    width = math.ceil((east - west) * 111_320 * math.cos(math.radians((north + south) / 2)) / resolution)
    height = math.ceil((north - south) * 111_132 / resolution)
    transform = from_bounds(*bounds, width, height)
    rgb = np.zeros((height, width, 4), dtype=np.uint8)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='30', GDAL_HTTP_MAX_RETRY='2'):
        for lat in range(math.floor(south), math.ceil(north)):
            for lon in range(math.floor(west), math.ceil(east)):
                tile = f'N{lat:02}E{lon:03}'
                url = f'{BUCKET}/N{lat:02}/ESA_WorldCover_10m_2021_v200_{tile}_S2RGBNIR.tif'
                left, bottom, right, top = max(lon, west), max(lat, south), min(lon + 1, east), min(lat + 1, north)
                y0, x0 = rowcol(transform, left, top, op=round)
                y1, x1 = rowcol(transform, right, bottom, op=round)
                if x0 == x1 or y0 == y1:
                    continue
                with rasterio.open(url) as src:
                    assert src.crs.to_epsg() == 4326, src.crs
                    # Sample the exact snapped pixel footprint to keep neighbouring COGs aligned.
                    snapped_left, snapped_top = transform * (x0, y0)
                    snapped_right, snapped_bottom = transform * (x1, y1)
                    window = window_from_bounds(snapped_left, snapped_bottom, snapped_right, snapped_top, src.transform)
                    band_order = {name.upper(): index for index, name in enumerate(src.descriptions, start=1) if name}
                    bands = tuple(band_order.get(name, default) for name, default in [('B04', 1), ('B03', 2), ('B02', 3)])
                    values = src.read(bands, window=window, out_shape=(3, y1 - y0, x1 - x0), resampling=Resampling.bilinear)
                    valid = np.all(values > 0, axis=0)
                    # Reflectance to a viewable image. No spatial sharpening or upscaling.
                    image = np.power(np.clip(values.astype(np.float32) / 3100, 0, 1), 0.82)
                    rgb[y0:y1, x0:x1, :3] = np.moveaxis(np.round(image * 255).astype(np.uint8), 0, -1)
                    rgb[y0:y1, x0:x1, 3] = valid * 255
                    print(f'{source_id}: {tile}', flush=True)
    valid_fraction = float(np.count_nonzero(rgb[:, :, 3]) / (width * height))
    if valid_fraction < 0.99:
        raise RuntimeError(f'{source_id} has only {valid_fraction:.1%} imagery')
    tiles = []
    for y in range(0, height, 768):
        for x in range(0, width, 768):
            x1, y1 = min(x + 768, width), min(y + 768, height)
            filename = f'{source_id}-{x // 768}-{y // 768}.webp'
            Image.fromarray(rgb[y:y1, x:x1]).save(DIST / filename, quality=92, method=5)
            left, top = transform * (x, y)
            right, bottom = transform * (x1, y1)
            tiles.append(dict(filename=filename, west=left, north=top, east=right, south=bottom))
    return dict(id=source_id, crs='EPSG:4326', date='2021', resolutionM=resolution,
                overviewOnly=overview_only, coverage=valid_fraction, source=SOURCE, tiles=tiles)


if __name__ == '__main__':
    sources = [
        build('worldcover-mari-el', (45.594, 55.808, 50.233, 57.364), 95, True),
        build('worldcover-kozmodemyansk', (46.43, 56.26, 46.67, 56.405), 10, False),
    ]
    print(json.dumps(sources))
